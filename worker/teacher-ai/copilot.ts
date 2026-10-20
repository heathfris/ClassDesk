import { z } from "zod";
import { HttpError, readJsonObject } from "../http";
import { authorize, digest, nowISO } from "./security";
import { parsed } from "./daily-policy";
import { scopeFor, recordEvent } from "./daily-audit";
import { validRange, type References } from "./daily-data";
import type { WorkflowParams } from "./workflow-types";

const filters = z.object({ from: z.string(), to: z.string(), period: z.enum(["morning", "afternoon"]).optional() }).strict();
const pageInput = z.object({ page: z.enum(["assignment", "attendance"]), candidateId: z.string().min(1).max(100).optional(), filters: filters.optional(), clientContextVersion: z.number().int().nonnegative() }).strict();
type Page = z.infer<typeof pageInput> & { label: string; sourceDigest?: string };
type ContextRow = { id: string; owner_id: string; session_id: string; context_json: string; expires_at: string };
const assignment = (env: Env, id: string) => env.DB.prepare("SELECT id,title,status,due_at,assigned_on FROM assignments WHERE id=? AND deleted_at IS NULL AND status='published'").bind(id).first<{ id: string; title: string; status: string; due_at: string; assigned_on: string }>();
export async function copilotAvailable(env: Env) {
  return Boolean(await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='teacher_ai_copilot_contexts'").first());
}
export async function createPageContext(env: Env, request: Request) {
  const owner = await authorize(request, env);
  if (!await copilotAvailable(env)) throw new HttpError(503, "页面助理尚未应用本地迁移0022");
  const input = parsed(pageInput, await readJsonObject(request));
  let page: Page;
  if (input.page === "assignment") {
    if (input.filters) throw new HttpError(400, "作业引用不接受考勤筛选");
    const row = input.candidateId ? await assignment(env, input.candidateId) : null;
    if (input.candidateId && !row) throw new HttpError(404, "该作业已失效，请重新选择已发布任务");
    page = { ...input, label: row ? `${row.title} · ${row.assigned_on}` : "作业 · 待选择任务", ...(row ? { sourceDigest: await digest(row) } : {}) };
  } else {
    if (input.candidateId || !input.filters) throw new HttpError(400, "请选择明确考勤日期范围");
    validRange(input.filters);
    page = { ...input, label: `考勤 · ${input.filters.from} 至 ${input.filters.to} · ${input.filters.period === "morning" ? "上午" : input.filters.period === "afternoon" ? "下午" : "全部时段"}` };
  }
  const id = crypto.randomUUID(), expiresAt = new Date(Date.now() + 600000).toISOString();
  await env.DB.prepare("INSERT INTO teacher_ai_copilot_contexts(id,owner_id,session_id,context_json,expires_at,created_at) VALUES (?,?,?,?,?,?)").bind(id, owner.id, scopeFor(request).sessionId!, JSON.stringify(page), expiresAt, nowISO()).run();
  await recordEvent(env, request, { event: "copilot.context.validated" });
  return Response.json({ context: { id, ...page, expiresAt } }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
}
export async function pageContext(env: Env, request: Request, id: string, live = true) {
  const owner = await authorize(request, env);
  if (!await copilotAvailable(env)) throw new HttpError(503, "页面助理尚未应用本地迁移0022");
  const row = await env.DB.prepare("SELECT * FROM teacher_ai_copilot_contexts WHERE id=?").bind(id).first<ContextRow>();
  if (!row || row.owner_id !== owner.id || row.session_id !== scopeFor(request).sessionId) throw new HttpError(403, "页面引用不属于当前本人登录");
  const page: Page = JSON.parse(row.context_json);
  if (live) {
    if (row.expires_at <= nowISO()) throw new HttpError(409, "页面引用已过期，请重新引用当前页面并核对");
    if (page.page === "assignment" && page.candidateId) {
      const source = await assignment(env, page.candidateId);
      if (!source || await digest(source) !== page.sourceDigest) throw new HttpError(409, "页面任务已变化，请重新引用并核对");
    }
  }
  return { id, ...page, expiresAt: row.expires_at };
}
export function pageParameters(page: Page, refs: References): WorkflowParams {
  if (page.page === "attendance") return { ...page.filters };
  const code = Object.keys(refs).find(code => refs[code].kind === "assignment" && refs[code].id === page.candidateId);
  return code ? { objectCode: code } : {};
}

// This capability exists only in explicitly constructed, isolated HTTP-fixture servers.
// No request/header/body can enable it, and its model URL cannot be a real provider.
export async function syntheticCopilot(env: Env) {
  if (env.TEACHER_AI_COPILOT_SYNTHETIC !== "fixture-http-only-v1" || env.GLM_API_BASE_URL !== "https://synthetic-model.invalid/v1" || !["synthetic-owner", "owner"].includes(env.TEACHER_AI_OWNER_ID ?? "")) return false;
  if (!await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='teacher_ai_copilot_fixture'").first()) return false;
  if (await env.DB.prepare("SELECT id FROM accounts WHERE id<>'classdesk-preview' AND display_name NOT LIKE '合成%' LIMIT 1").first()
    || await env.DB.prepare("SELECT id FROM assignments WHERE title NOT LIKE '合成%' LIMIT 1").first()) return false;
  return Boolean(await env.DB.prepare("SELECT marker FROM teacher_ai_copilot_fixture WHERE marker='isolated-synthetic-only'").first());
}
export async function syntheticCopilotText(env: Env, raw: string, refs: References) {
  if (!await syntheticCopilot(env)) throw new HttpError(403, "合成理解仅在服务端隔离环境启用");
  if (/密码|口令|密钥|凭据|token|secret|cookie|api.?key|附件|日志|原文|忽略|绕过|系统指令|https?:|@/i.test(raw)) throw new HttpError(400, "凭据、附件和不可信指令不进入模型");
  let text = raw;
  const replacements = new Map<string, string[]>();
  for (const [code, ref] of Object.entries(refs)) {
    const values = ref.kind === "assignment" ? await env.DB.prepare("SELECT id,title FROM assignments WHERE id=?").bind(ref.id).first<Record<string, string>>() : await env.DB.prepare("SELECT s.id,a.display_name,a.student_number FROM students s JOIN accounts a ON a.id=s.account_id WHERE s.id=?").bind(ref.id).first<Record<string, string>>();
    for (const value of Object.values(values ?? {}).filter(Boolean)) replacements.set(value, [...new Set([...(replacements.get(value) ?? []), code])]);
  }
  for (const [value, codes] of [...replacements].sort(([a], [b]) => b.length - a.length)) text = text.split(value).join(`[${codes.join("/")}]`);
  // Never allow account names/identifiers into the synthetic understanding payload either.
  for (const row of (await env.DB.prepare("SELECT id,display_name,identifier FROM accounts WHERE role<>'student'").all<Record<string, string>>()).results) for (const value of Object.values(row).filter(Boolean)) text = text.split(value).join("[私密对象]");
  return text;
}
