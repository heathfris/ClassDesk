/// <reference types="node" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handleRequest } from "../index";
import { evaluationFixture, evaluationSnapshot } from "./workflow-evaluation-fixture";
import { workflowEvaluationCases } from "./workflow-cases";
import "./graph";
let f: Awaited<ReturnType<typeof evaluationFixture>>, sent: any[], mode: string;
const input = "查询合成流程作业乙未交名单，把截止时间改到2026-10-26晚上八点";
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-20T04:00:00Z"));
  f = await evaluationFixture(":memory:", workflowEvaluationCases[0]); sent = []; mode = "reference";
  // SQLite's native 'now' must follow the same clock as the confirmation lease.
  const sqliteTime = f.sqlite.prepare("SELECT strftime(?, ?, '+0 seconds') AS value");
  f.sqlite.function("strftime", (format, instant) =>
    sqliteTime.get(format, instant === "now" ? new Date().toISOString() : instant)?.value ?? null);
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)); sent.push(body);
    const proposal = body.tools.some((t: any) => t.function.name === "propose_reschedule");
    const context = JSON.parse(body.messages.at(-1).content).context;
    // New protocol fixture; old scope-bearing planner input is archived separately.
    let args: Record<string, unknown> = proposal ? { objectCode: context.objectCode, parameterVersion: context.parameterVersion } : { objectCode: "T2" };
    if (proposal && mode === "observed") args = { objectCode: "T2", dueAt: "2026-10-26T20:00:00.000Z" }; // Exact real failed response, not corrected.
    if (proposal && mode === "nozone") args.dueAt = "2026-10-26T12:00:00";
    if (proposal && mode === "version") args.parameterVersion = "0".repeat(64);
    if (proposal && mode === "object") args.objectCode = "T1";
    if (proposal && mode === "offset") args.dueAt = "2026-10-26T20:00:00+08:00";
    if (proposal && mode === "mutate") f.sqlite.exec("UPDATE teacher_ai_workflows SET params_json=json_set(params_json,'$.dueAt','2026-10-27T12:00:00.000Z')");
    return Response.json({ model: "glm-4.5-air", choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "offline-date", type: "function", function: { name: proposal ? "propose_reschedule" : "plan_missing", arguments: JSON.stringify(args) } }] }, finish_reason: "tool_calls" }], usage: { total_tokens: 10 } });
  });
});
afterEach(() => { f.sqlite.close(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function req(path: string, body?: unknown) {
  return handleRequest(new Request(`https://classdesk.test/api/teacher-ai/workflows${path}`, { method: body === undefined ? "GET" : "POST", headers: { Cookie: "classdesk_session=owner", Origin: "https://classdesk.test", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), f.env);
}
async function create(message = input) { const r = await req("", { message }); expect(r.status).toBe(201); return (await r.json() as any).plan; }
it("exposes only a server-issued reference and commits Beijing 20:00 as UTC12:00 once", async () => {
  const before = evaluationSnapshot(f.sqlite), p = await create(); expect(p.status).toBe("awaiting_confirmation");
  const proposal = sent[1], context = JSON.parse(proposal.messages.at(-1).content).context;
  expect(context).toEqual({ objectCode: "T2", parameterVersion: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(proposal.tools[0].function.parameters.properties).not.toHaveProperty("dueAt");
  expect(p.params.dueAt).toBe("2026-10-26T12:00:00.000Z"); expect(p.confirmation.impact).toContain("2026-10-26 20:00");
  expect(evaluationSnapshot(f.sqlite)).toEqual(before);
  const body = { revision: p.revision, token: p.confirmation.token, digest: p.confirmation.digest };
  const responses = await Promise.all([req(`/${p.id}/confirm`, body), req(`/${p.id}/confirm`, body)]); expect(responses.some(r => r.status === 200)).toBe(true);
  expect((await req(`/${p.id}/confirm`, body)).status).toBe(200);
  expect(f.sqlite.prepare("SELECT due_at FROM assignments WHERE id='wf-b'").get()?.due_at).toBe("2026-10-26T12:00:00.000Z");
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(1);
  expect(f.sqlite.prepare("SELECT count(*) n FROM audit_events WHERE json_extract(metadata_json,'$.teacherAiTask')=?").get(p.id)?.n).toBe(1);
});
it.each(["observed", "nozone", "version", "object", "mutate"])("rejects conflicting response without silently correcting: %s", async value => {
  mode = value; const before = evaluationSnapshot(f.sqlite), p = await create(); expect(p.status).toBe("failed"); expect(p.confirmation).toBeUndefined();
  expect(evaluationSnapshot(f.sqlite)).toEqual(before); expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_events WHERE event='workflow.failed' AND task_id=?").get(p.id)?.n).toBe(1);
});
it("accepts equivalent legacy offset only as a consistency check", async () => { mode = "offset"; const before = evaluationSnapshot(f.sqlite), p = await create(); expect(p.status).toBe("awaiting_confirmation"); expect(p.params.dueAt).toBe("2026-10-26T12:00:00.000Z"); expect(evaluationSnapshot(f.sqlite)).toEqual(before); });
it.each([
  ["2026-10-26T00:30:00+08:00", "2026-10-25T16:30:00.000Z", "2026-10-26 00:30"],
  ["2026-10-26T21:00:00+09:00", "2026-10-26T12:00:00.000Z", "2026-10-26 20:00"],
  ["2026-10-26T07:00:00-05:00", "2026-10-26T12:00:00.000Z", "2026-10-26 20:00"],
])("normalizes explicit instant %s with Shanghai confirmation", async (date, utc, shown) => {
  const before = evaluationSnapshot(f.sqlite), p = await create(`查询合成流程作业乙未交名单并改到${date}`); expect(p.status).toBe("awaiting_confirmation"); expect(p.params.dueAt).toBe(utc); expect(p.confirmation.impact).toContain(shown); expect(evaluationSnapshot(f.sqlite)).toEqual(before);
});
it("asks for timezone instead of interpreting an ISO timestamp as local time", async () => {
  const before = evaluationSnapshot(f.sqlite), p = await create("查询合成流程作业乙未交名单并改到2026-10-26T20:00:00"); expect(p.status).toBe("needs_input"); expect(p.needs).toContain("dueAt"); expect(sent).toHaveLength(1);
  expect((await req(`/${p.id}/continue`, { revision: p.revision, params: { dueAt: "2026-10-26T20:00:00" } })).status).toBe(400); expect(evaluationSnapshot(f.sqlite)).toEqual(before);
  const r = await req(`/${p.id}/continue`, { revision: p.revision, params: { dueAt: "2026-10-26T21:00:00+09:00" } }); expect(r.status).toBe(200); expect((await r.json() as any).plan.params.dueAt).toBe("2026-10-26T12:00:00.000Z");
});
