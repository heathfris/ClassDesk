/// <reference types="node" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handleRequest } from "../index";
import { fixture } from "./fixture";
import "./graph";

let f: Awaited<ReturnType<typeof fixture>>, kind: string;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2098-10-17T04:00:00Z"));
  f = await fixture(); f.env.GLM_API_KEY = "synthetic-only"; kind = "missing_reschedule";
  f.sqlite.exec(`INSERT INTO assignments(id,title,assigned_on,kind,due_at,status,export_sequence,published_at,created_by_account_id,updated_by_account_id) VALUES ('edge-assignment','合成边界作业','2098-10-16','作业','2098-10-20T12:00:00.000Z','published',1,'2098-10-16T00:00:00.000Z','owner','owner');
    INSERT INTO assignment_targets(assignment_id,student_id,is_expected,student_name_snapshot,group_number_snapshot) SELECT 'edge-assignment',students.id,1,accounts.display_name,students.group_number FROM students JOIN accounts ON accounts.id=students.account_id;`);
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)), names: string[] = body.tools.map((t: { function: { name: string } }) => t.function.name);
    let name = `plan_${kind}`, args: Record<string, unknown> = {};
    if (names.includes("report_analysis")) { name = "report_analysis"; args = { answer: "依据实际查询，没有场次不能推断缺勤。", basis: "实际SQL统计，快照与台账分开。", evidence: ["assignments"], limitations: ["缺少考勤场次"] }; }
    else if (names.includes("propose_reschedule")) name = "propose_reschedule";
    return Response.json({ model: "glm-4.5-air", choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "edge", type: "function", function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: "tool_calls" }], usage: { total_tokens: 10 } });
  });
});
afterEach(() => { f.sqlite.close(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function req(path: string, body?: unknown, prefix = "workflows", cookie = "owner") {
  return handleRequest(new Request(`https://classdesk.test/api/teacher-ai/${prefix}${path}`, { method: body ? "POST" : "GET", headers: { Cookie: `classdesk_session=${cookie}`, Origin: "https://classdesk.test", "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }), f.env);
}
async function create() { const r = await req("", { message: "查合成边界作业未交并改到2098-10-24晚上八点" }); expect(r.status).toBe(201); return (await r.json() as { plan: { id: string; revision: number; confirmation: { token: string; digest: string } } }).plan; }
it("relative date corrections replace the old deadline and incomplete corrections ask instead of inheriting", async () => {
  const old = await create();
  const changed = await req(`/${old.id}/continue`, { revision: old.revision, message: "改到明天晚上八点" });
  expect(changed.status).toBe(200);
  const next = (await changed.json() as { plan: { revision: number; params: { dueAt: string }; status: string } }).plan;
  expect(next.params.dueAt).toBe("2098-10-18T12:00:00.000Z"); expect(next.status).toBe("awaiting_confirmation");
  expect((await req(`/${old.id}/confirm`, { revision: old.revision, token: old.confirmation.token, digest: old.confirmation.digest })).status).toBe(409);
  const ambiguous = await req(`/${old.id}/continue`, { revision: next.revision, message: "改到晚上八点" });
  const plan = (await ambiguous.json() as { plan: { status: string; needs: string[]; params: { dueAt?: string }; confirmation?: unknown } }).plan;
  expect(plan.status).toBe("needs_input"); expect(plan.needs).toContain("dueAt"); expect(plan.params.dueAt).toBeUndefined(); expect(plan.confirmation).toBeUndefined();
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
});
it("deleted source detail restores a truthful unavailable result without leaking a stale live roster", async () => {
  // Existing completion service deliberately retains soft-deleted history. Remove
  // the synthetic source itself here to exercise its genuine 404 contract.
  const p = await create(); f.sqlite.exec("DELETE FROM assignment_targets WHERE assignment_id='edge-assignment'; DELETE FROM assignments WHERE id='edge-assignment'");
  const response = await req(`/${p.id}`); expect(response.status).toBe(200);
  expect((await response.json() as { plan: { missing: unknown } }).plan.missing).toMatchObject({ rows: [], expected: 3, submitted: 0, detailUnavailable: true });
  expect((await req(`/${p.id}/confirm`, { revision: p.revision, ...p.confirmation })).status).toBeGreaterThanOrEqual(400);
});
it("legacy task mutations cannot bypass a workflow and another login cannot read its private forms", async () => {
  const p = await create();
  expect((await req(`/${p.id}/confirm`, { revision: p.revision, ...p.confirmation }, "tasks")).status).toBe(409);
  expect((await req(`/${p.id}/prepare`, { action: "assignment.reschedule", params: { assignmentId: "edge-assignment", dueAt: "2098-10-25T12:00:00Z" } }, "tasks")).status).toBe(409);
  f.sqlite.exec("INSERT INTO sessions(id,account_id,token_hash,expires_at,last_seen_at) SELECT 'edge-new-session',account_id,lower(hex(randomblob(32))),expires_at,last_seen_at FROM sessions WHERE id='owner'");
  const { hashSessionToken } = await import("../auth/session");
  f.sqlite.prepare("UPDATE sessions SET token_hash=? WHERE id='edge-new-session'").run(await hashSessionToken("edge-new-session"));
  expect((await req(`/${p.id}`, undefined, "tasks", "edge-new-session")).status).toBe(403);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
});
it("cancellation while export data is being prepared cannot leave a usable download card", async () => {
  kind = "summary_export";
  const base = f.db, sql = new WeakMap<D1PreparedStatement, string>();
  let release!: () => void, reached!: () => void;
  const paused = new Promise<void>(resolve => { reached = resolve; }), resume = new Promise<void>(resolve => { release = resolve; });
  // Scheduling only: statements, auth, queries and the transaction still run on
  // the real SQLite adapter. No business result or transaction is substituted.
  f.env.DB = { prepare(query: string) { const statement = base.prepare(query); sql.set(statement, query); return statement; }, async batch(statements: D1PreparedStatement[]) { if (statements.some(s => sql.get(s)?.startsWith("INSERT INTO teacher_ai_exports"))) { reached(); await resume; } return base.batch(statements); } } as D1Database;
  const creating = req("", { message: "总结本周考勤和作业并导出本周考勤表" });
  await paused;
  const root = f.sqlite.prepare("SELECT t.id,t.revision FROM teacher_ai_tasks t JOIN teacher_ai_workflows w ON w.id=t.id").get()!;
  const cancelled = await req(`/${root.id}/cancel`, { revision: root.revision }); expect(cancelled.status).toBe(200);
  release(); expect((await creating).status).toBe(201);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_exports").get()?.n).toBe(0);
  expect(f.sqlite.prepare("SELECT status FROM teacher_ai_tasks WHERE id=?").get(root.id)?.status).toBe("cancelled");
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
});
