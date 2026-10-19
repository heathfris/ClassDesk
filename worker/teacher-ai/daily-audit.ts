import { getCurrentAccount, type CurrentAccount } from "../auth/current-user";
import { HttpError } from "../http";
import { nowISO, sessionHash } from "./security";
import { policyVersion } from "./daily-policy";

type Scope = { requestId: string; actorId?: string; sessionId?: string; conversationId?: string; taskId?: string; stepId?: string; attemptId?: string };
export type Event = { event: string; status?: string; tool?: string; verdict?: "allowed" | "denied"; params?: Record<string, unknown>; targetRef?: string; changes?: Record<string, unknown>; revision?: number; receiptId?: string; businessAuditId?: string; model?: string; elapsedMs?: number; tokens?: number; errorCode?: string; resumeFrom?: string };
const scopes = new WeakMap<Request, Scope>(); // Per-request correlation only, never authorization or durable state.
export const scopeFor = (request: Request): Scope => {
  let scope = scopes.get(request);
  if (!scope) { scope = { requestId: crypto.randomUUID() }; scopes.set(request, scope); }
  return scope;
};
export const setScope = (request: Request, patch: Partial<Scope>) => Object.assign(scopeFor(request), patch);
export async function dailyAvailable(db: D1Database) {
  return Boolean(await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='teacher_ai_events'").first());
}
export async function bindAudit(env: Env, request: Request, account: CurrentAccount) {
  const session = await env.DB.prepare("SELECT id FROM sessions WHERE token_hash=?").bind(await sessionHash(request)).first<{ id: string }>();
  setScope(request, { actorId: account.id, sessionId: session?.id });
}
export function publicParams(input: Record<string, unknown> = {}) {
  return Object.fromEntries(Object.entries(input).filter(([key, value]) => {
    if (["from", "to", "date", "assignedOn"].includes(key)) return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
    if (["dueAt", "opensAt", "closesAt"].includes(key)) return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|\+08:00)$/.test(value);
    if (key === "period") return value === "morning" || value === "afternoon";
    if (key === "mode") return ["manual", "code", "geolocation"].includes(String(value));
    if (key === "kind") return ["作业", "练习", "测试"].includes(String(value));
    if (key === "objectCode") return typeof value === "string" && /^[ST]\d+$/.test(value);
    if (["count", "groupNumber", "attendanceOrder"].includes(key)) return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100000;
    return typeof value === "boolean" && ["isActive", "isGroupLeader", "defaultAssignmentExpected", "inCompletionLedger", "examPreparation"].includes(key);
  }));
}
export function eventStatement(env: Env, request: Request, event: Event, when?: { sql: string; args: (string | number)[] }) {
  const s = scopeFor(request); const time = nowISO();
  const changes = { fields: Array.isArray(event.changes?.fields) ? event.changes.fields.filter((key) => typeof key === "string" && /^[A-Za-z]{1,40}$/.test(key)) : [], before: publicParams(event.changes?.before as Record<string, unknown>), after: publicParams(event.changes?.after as Record<string, unknown>) };
  return env.DB.prepare(`INSERT INTO teacher_ai_events(id,occurred_at,request_id,actor_id,session_id,conversation_id,task_id,step_id,attempt_id,event,status,tool,policy_version,verdict,params_json,target_ref,changes_json,confirmation_revision,confirmed_at,receipt_id,business_audit_id,model_name,elapsed_ms,tokens,error_code,resume_from)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(?,(SELECT id FROM audit_events WHERE json_extract(metadata_json,'$.teacherAiTask')=? ORDER BY rowid DESC LIMIT 1)),?,?,?,?,?${when ? ` WHERE ${when.sql}` : ""}`).bind(crypto.randomUUID(), time, s.requestId, s.actorId ?? null, s.sessionId ?? null, s.conversationId ?? null, s.taskId ?? null, s.stepId ?? null, s.attemptId ?? null,
      event.event, event.status ?? "succeeded", event.tool ?? null, policyVersion, event.verdict ?? "allowed", JSON.stringify(publicParams(event.params)), event.targetRef ?? null, JSON.stringify(changes), event.revision ?? null, event.event === "confirmation.accepted" ? time : null, event.receiptId ?? null, event.businessAuditId ?? null, s.taskId ?? null,
      event.model && /^[A-Za-z0-9_.-]{1,80}$/.test(event.model) ? event.model : null, event.elapsedMs ?? 0, event.tokens ?? 0, event.errorCode ?? null, event.resumeFrom ?? null, ...(when?.args ?? []));
}
export async function recordEvent(env: Env, request: Request, event: Event) {
  if (await dailyAvailable(env.DB)) await eventStatement(env, request, event).run();
}
export async function rejectedEvent(env: Env, request: Request, error: unknown) {
  try {
    if (!await dailyAvailable(env.DB)) return;
    if (!scopeFor(request).actorId) {
      const account = await getCurrentAccount(env.DB, new Request(request.url, { headers: request.headers }));
      if (account) await bindAudit(env, request, account);
    }
    await recordEvent(env, request, { event: "request.denied", verdict: "denied", status: "failed", errorCode: error instanceof HttpError ? `http_${error.status}` : "internal_error" });
  } catch { /* Denial still returns no data if the audit database is unavailable. */ }
}
export async function recordEntryDenial(env: Env, request: Request) {
  await rejectedEvent(env, request, new HttpError(403, "入口已拒绝"));
}
