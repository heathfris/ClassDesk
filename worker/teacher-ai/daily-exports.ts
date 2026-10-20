import { z } from "zod";
import { HttpError, readJsonObject } from "../http";
import { authorize, nowISO } from "./security";
import { eventStatement, scopeFor, setScope } from "./daily-audit";
import { attendanceData, ledgerData } from "./daily-data";
import { parsed, policyFor, type DailyParams } from "./daily-policy";
import { ownedConversation } from "./daily-routes";

type Card = { id: string; conversation_id: string; step_id: string; task_id: string; revision: number; tool: "attendance_excel" | "ledger_excel"; params_json: string; status: string; attempt_id: string | null; expires_at: string };
export async function handleDailyExport(env: Env, request: Request, id: string, action: string) {
  await authorize(request, env);
  const card = await env.DB.prepare("SELECT * FROM teacher_ai_exports WHERE id=?").bind(id).first<Card>();
  if (!card) throw new HttpError(404, "下载卡不存在");
  const row = await ownedConversation(env, request, card.conversation_id);
  setScope(request, { taskId: card.task_id, stepId: card.step_id });
  if (row.revision !== card.revision || card.status === "invalidated") throw new HttpError(409, "范围已变化，旧下载卡失效，请使用最新卡片");
  if (card.expires_at <= nowISO()) throw new HttpError(410, "下载卡已过期，请重新准备");
  if (policyFor(card.tool).access !== "export") throw new HttpError(403, "该工具没有导出权限");
  const params: DailyParams = JSON.parse(card.params_json), body = await readJsonObject(request);
  if (action === "authorize") {
    parsed(z.object({}).strict(), body);
    const attemptId = crypto.randomUUID(); setScope(request, { attemptId });
    const changed = await env.DB.batch([
      env.DB.prepare(`UPDATE teacher_ai_exports SET status='authorized',attempt_id=? WHERE id=? AND revision=? AND status<>'invalidated' AND attempt_id IS ?
        AND expires_at>? AND EXISTS(SELECT 1 FROM teacher_ai_conversations WHERE id=? AND revision=?)
        AND EXISTS(SELECT 1 FROM sessions JOIN accounts ON accounts.id=sessions.account_id WHERE sessions.id=? AND sessions.account_id=? AND sessions.revoked_at IS NULL AND sessions.expires_at>? AND accounts.is_active=1 AND accounts.role='owner')`)
        .bind(attemptId, id, card.revision, card.attempt_id, nowISO(), row.id, card.revision, scopeFor(request).sessionId!, row.owner_id, nowISO()),
      eventStatement(env, request, { event: "export.authorized", status: "authorized", tool: card.tool, params, revision: card.revision }, { sql: "EXISTS(SELECT 1 FROM teacher_ai_exports WHERE id=? AND attempt_id=?)", args: [id, attemptId] }),
    ]);
    if (changed[0].meta.changes !== 1 || changed[1].meta.changes !== 1) throw new HttpError(409, "下载授权已变化，请刷新回查");
    // Personal payload is read only after its authorization event committed.
    const data = card.tool === "attendance_excel" ? await attendanceData(env.DB, params) : await ledgerData(env.DB, params);
    await authorize(request, env);
    const latest = await ownedConversation(env, request, row.id);
    if (latest.revision !== card.revision || card.expires_at <= nowISO()) throw new HttpError(409, "下载期间范围或有效期已变化，请重新准备");
    return { attemptId, tool: card.tool, params, data };
  }
  if (action === "stage") {
    const input = parsed(z.object({ attemptId: z.string().uuid(), status: z.enum(["generated", "download_triggered", "generation_failed"]) }).strict(), body);
    setScope(request, { attemptId: input.attemptId });
    if (input.attemptId !== card.attempt_id) throw new HttpError(409, "下载尝试已改变，请回查");
    if (card.status === input.status) return { status: input.status };
    const expected = input.status === "download_triggered" ? "generated" : "authorized";
    if (card.status !== expected) throw new HttpError(409, "下载阶段不匹配，尚不能报告该结果");
    const changed = await env.DB.batch([
      env.DB.prepare("UPDATE teacher_ai_exports SET status=? WHERE id=? AND status=? AND attempt_id=? AND EXISTS(SELECT 1 FROM teacher_ai_conversations WHERE id=? AND revision=?)").bind(input.status, id, expected, input.attemptId, row.id, card.revision),
      eventStatement(env, request, { event: `export.${input.status}`, status: input.status, tool: card.tool, params, revision: card.revision }, { sql: "changes()=1 AND EXISTS(SELECT 1 FROM teacher_ai_exports WHERE id=? AND status=? AND attempt_id=?)", args: [id, input.status, input.attemptId] }),
    ]);
    if (changed[0].meta.changes !== 1) throw new HttpError(409, "下载状态已改变，请回查");
    return { status: input.status };
  }
  throw new HttpError(404, "下载阶段地址无效");
}
