import type { CurrentAccount } from "../auth/current-user";
import { HttpError, readJsonObject } from "../http";
import { authorize, nowISO } from "./security";
import { dailyAvailable, eventStatement, recordEvent, scopeFor, setScope } from "./daily-audit";
import { parsed, policies, turnInput } from "./daily-policy";
import { dailyResolutionParams } from "./daily-policy";
import { cancelStep, executeTurn, resolveStep, stepsJson } from "./daily-execution";
import { handleDailyExport } from "./daily-exports";
import { z } from "zod";
import { dateOnly } from "./business";

export type Conversation = { id: string; owner_id: string; session_id: string; revision: number; context_json: string; references_json: string; created_at: string; updated_at: string };
export async function ownedConversation(env: Env, request: Request, id: string) {
  const owner = await authorize(request, env);
  const row = await env.DB.prepare("SELECT * FROM teacher_ai_conversations WHERE id=? AND owner_id=?").bind(id, owner.id).first<Conversation>();
  if (!row) throw new HttpError(404, "会话不存在");
  if (row.session_id !== scopeFor(request).sessionId) throw new HttpError(403, "会话绑定的登录已改变，请新建会话");
  setScope(request, { conversationId: row.id }); return row;
}
export function conversationJson(row: Conversation) { return { id: row.id, revision: row.revision, context: JSON.parse(row.context_json), updatedAt: row.updated_at }; }
export async function handleDailyRoute(request: Request, env: Env, owner: CurrentAccount): Promise<Response | null> {
  const url = new URL(request.url), path = url.pathname.slice("/api/teacher-ai/daily".length);
  if (!url.pathname.startsWith("/api/teacher-ai/daily")) return null;
  if (!await dailyAvailable(env.DB)) throw new HttpError(503, "日常办事需要先应用0020本地迁移");
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store", "X-Request-ID": scopeFor(request).requestId } });
  if (path === "/tools" && request.method === "GET") return reply({ tools: policies });
  if (path === "/conversations" && request.method === "POST") {
    const body = await readJsonObject(request); if (Object.keys(body).length) throw new HttpError(400, "新会话不能继承其他会话或声明权限");
    const id = crypto.randomUUID(), now = nowISO();
    setScope(request, { conversationId: id });
    await env.DB.batch([
      env.DB.prepare("INSERT INTO teacher_ai_conversations(id,owner_id,session_id,created_at,updated_at) VALUES (?,?,?,?,?)").bind(id, owner.id, scopeFor(request).sessionId!, now, now),
      eventStatement(env, request, { event: "conversation.created", revision: 0 }),
    ]);
    return reply({ conversation: conversationJson((await ownedConversation(env, request, id))) }, 201);
  }
  if (path === "/conversations" && request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT * FROM teacher_ai_conversations WHERE owner_id=? AND session_id=? ORDER BY updated_at DESC,id DESC LIMIT 50").bind(owner.id, scopeFor(request).sessionId!).all<Conversation>();
    return reply({ conversations: results.map(conversationJson) });
  }
  const match = path.match(/^\/conversations\/([^/]+)(?:\/(turns))?$/);
  if (match) {
    const row = await ownedConversation(env, request, match[1]);
    if (!match[2] && request.method === "GET") {
      await recordEvent(env, request, { event: "conversation.restored", revision: row.revision, resumeFrom: "conversation.get" });
      return reply({ conversation: conversationJson(row), steps: await stepsJson(env, request, row) });
    }
    if (match[2] === "turns" && request.method === "POST") {
      const input = parsed(turnInput, await readJsonObject(request));
      await executeTurn(env, request, row, input.message, input.revision);
      const next = await ownedConversation(env, request, row.id);
      return reply({ conversation: conversationJson(next), steps: await stepsJson(env, request, next) });
    }
  }
  const stepMatch = path.match(/^\/conversations\/([^/]+)\/steps\/([^/]+)\/(resolve|cancel)$/);
  if (stepMatch && request.method === "POST") {
    const row = await ownedConversation(env, request, stepMatch[1]);
    if (stepMatch[3] === "resolve") {
      const input = parsed(z.object({ revision: z.number().int().nonnegative(), params: dailyResolutionParams }).strict(), await readJsonObject(request));
      await resolveStep(env, request, row, stepMatch[2], input.revision, input.params);
    } else { parsed(z.object({}).strict(), await readJsonObject(request)); await cancelStep(env, request, row, stepMatch[2]); }
    const next = await ownedConversation(env, request, row.id);
    return reply({ conversation: conversationJson(next), steps: await stepsJson(env, request, next) });
  }
  const exportMatch = path.match(/^\/exports\/([^/]+)\/(authorize|stage)$/);
  if (exportMatch && request.method === "POST") return reply(await handleDailyExport(env, request, exportMatch[1], exportMatch[2]));
  if (path === "/events" && request.method === "GET") {
    const task = url.searchParams.get("task");
    if (task && !await env.DB.prepare("SELECT id FROM teacher_ai_tasks WHERE id=? AND owner_id=?").bind(task, owner.id).first()) throw new HttpError(404, "任务不存在");
    const conversation = url.searchParams.get("conversation");
    if (conversation) await ownedConversation(env, request, conversation);
    const limit = Number(url.searchParams.get("limit") || 20);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new HttpError(400, "分页条数无效");
    const where = ["actor_id=?"], args: (string | number)[] = [owner.id];
    for (const [key, column] of [["task", "task_id"], ["conversation", "conversation_id"], ["tool", "tool"], ["status", "status"]]) {
      const value = url.searchParams.get(key); if (value) { where.push(`${column}=?`); args.push(value); }
    }
    for (const [key, operator] of [["from", ">="], ["to", "<="]]) {
      const value = url.searchParams.get(key); if (value) {
        const day = dateOnly(value);
        where.push(`occurred_at${operator}?`); args.push(new Date(`${day}T${key === "from" ? "00:00:00.000" : "23:59:59.999"}+08:00`).toISOString());
      }
    }
    const cursor = url.searchParams.get("cursor");
    if (cursor) {
      let value: { time: string; id: string };
      try { value = JSON.parse(atob(cursor)); if (typeof value.time !== "string" || typeof value.id !== "string") throw Error(); } catch { throw new HttpError(400, "分页游标无效"); }
      where.push("(occurred_at<? OR (occurred_at=? AND id<?))"); args.push(value.time, value.time, value.id);
    }
    const { results } = await env.DB.prepare(`SELECT * FROM teacher_ai_events WHERE ${where.join(" AND ")} ORDER BY occurred_at DESC,id DESC LIMIT ?`).bind(...args, limit + 1).all<Record<string, unknown>>();
    const shown = results.slice(0, limit), last = shown.at(-1);
    return reply({ events: shown.map((event) => ({ ...event, actorId: event.actor_id, params: JSON.parse(String(event.params_json)), changes: JSON.parse(String(event.changes_json)) })), nextCursor: results.length > limit && last ? btoa(JSON.stringify({ time: last.occurred_at, id: last.id })) : null });
  }
  throw new HttpError(404, "日常办事地址无效");
}
