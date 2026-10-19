/// <reference types="node" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handleRequest } from "../index";
import { evaluationFixture, evaluationSnapshot } from "./workflow-evaluation-fixture";
import { workflowEvaluationCases } from "./workflow-cases";
import { summaryExportReplay, missingRescheduleReplay } from "./planning-response-samples";
import "./graph";

type Call = { name: string; args: unknown };
type Plan = { id: string; revision: number; status: string; params: { dueAt?: string }; error?: string; modelCalls: number; confirmation?: { token: string; digest: string; impact: string }; export?: { id: string; status: string }; summary?: { metrics: { expected: number; submitted: number } }; steps: { tool: string; status: string }[] };
let f: Awaited<ReturnType<typeof evaluationFixture>>, plans: Call[], sent: string[], analysisFails: boolean, analysisMalformed: boolean, invalidPlanning: boolean;
const a = "总结2098-10-15到2098-10-17考勤和作业完成情况，并导出考勤表";
const b = "查询合成流程作业甲未交名单，把截止时间改到2098-10-23 20:00";
// New protocol synthetic response, independent of the archived response sample.
const referenceMissingReschedule = [{ name: "plan_missing", args: { objectCode: "T1" } }, { name: "plan_reschedule", args: { objectCode: "T1" } }];
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2098-10-17T04:00:00Z"));
  f = await evaluationFixture(":memory:", workflowEvaluationCases[0]); plans = structuredClone(summaryExportReplay); sent = []; analysisFails = false; analysisMalformed = false; invalidPlanning = false;
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    sent.push(String(init.body));
    const body = JSON.parse(String(init.body)) as { tools: { function: { name: string } }[] };
    const names = body.tools.map(t => t.function.name);
    let calls = plans;
    if (names.includes("report_analysis")) {
      if (analysisFails) return Response.json({ error: { message: "synthetic model failure" } }, { status: 503 });
      calls = [{ name: "report_analysis", args: { answer: "依据实际查询与发布快照汇总。", basis: "应交按任务快照，文件与历史台账分开。", evidence: ["assignments", "attendance"], limitations: ["无记录不能推断原因"] } }];
      if (analysisMalformed) calls.push(calls[0]);
    } else if (names.includes("propose_reschedule")) calls = [{ name: "propose_reschedule", args: {} }];
    return Response.json({ model: "glm-4.5-air", choices: [{ message: { role: "assistant", content: null, tool_calls: calls.map((call, i) => ({ id: `replay-${i}`, type: "function", function: { name: call.name, arguments: invalidPlanning && i === 0 && names.includes("plan_summary") ? "{" : JSON.stringify(call.args) } })) }, finish_reason: "tool_calls" }], usage: { total_tokens: 17 } });
  });
});
afterEach(() => { f.sqlite.close(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function req(path: string, body?: unknown) {
  return handleRequest(new Request(`https://classdesk.test/api/teacher-ai/workflows${path}`, { method: body === undefined ? "GET" : "POST", headers: { Cookie: "classdesk_session=owner", Origin: "https://classdesk.test", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), f.env);
}
async function create(message = a) { const r = await req("", { message }); expect(r.status).toBe(201); return (await r.json() as { plan: Plan }).plan; }
const count = (table: string) => Number(f.sqlite.prepare(`SELECT count(*) n FROM ${table}`).get()?.n);
function clean() { for (const value of ["合成流程作业甲", "wf-a", "20990001", "synthetic/wf-a"]) expect(sent.join("")).not.toContain(value); }
it.each([false, true])("replays observed A two-intent shape through auth/graph/SQLite, reverse=%s", async reverse => {
  if (reverse) plans.reverse();
  const before = evaluationSnapshot(f.sqlite), p = await create();
  expect(p.status).toBe("succeeded"); expect(p.summary?.metrics).toMatchObject({ expected: 6, submitted: 2 }); expect(p.export?.status).toBe("prepared");
  expect(p.steps.filter(s => s.status === "succeeded").map(s => s.tool)).toEqual(["plan", "query_records", "analyze", "attendance_excel"]);
  expect(p.modelCalls).toBe(2); expect(count("teacher_ai_commits")).toBe(0); expect(evaluationSnapshot(f.sqlite)).toEqual(before); clean();
  const events = f.sqlite.prepare("SELECT event,tool,error_code FROM teacher_ai_events WHERE task_id=?").all(p.id);
  expect(events).toContainEqual(expect.objectContaining({ event: "model.http.succeeded" }));
  expect(events).toContainEqual(expect.objectContaining({ event: "workflow.plan.normalized", tool: expect.stringContaining("plan_summary_export") }));
});
it("keeps a registered single planning call compatible", async () => {
  plans = [{ name: "plan_summary_export", args: {} }]; const p = await create(); expect(p.status).toBe("succeeded"); expect(p.export?.status).toBe("prepared");
});
it("rejects the preserved old date-bearing B sample under the new planner contract", async () => {
  plans = structuredClone(missingRescheduleReplay); const before = evaluationSnapshot(f.sqlite), p = await create(b);
  expect(p.status).toBe("failed"); expect(p.error).toContain("invalid_arguments"); expect(p.confirmation).toBeUndefined();
  expect(count("teacher_ai_commits")).toBe(0); expect(evaluationSnapshot(f.sqlite)).toEqual(before);
  expect(p.steps).toEqual([expect.objectContaining({ tool: "plan", status: "failed" })]);
});
it("rejects malformed arguments even when another planning call parsed successfully", async () => {
  invalidPlanning = true; const before = evaluationSnapshot(f.sqlite), p = await create();
  expect(p.status).toBe("failed"); expect(count("teacher_ai_exports")).toBe(0); expect(count("teacher_ai_commits")).toBe(0); expect(evaluationSnapshot(f.sqlite)).toEqual(before);
  expect(f.sqlite.prepare("SELECT error_code FROM teacher_ai_events WHERE task_id=? AND event='workflow.plan.rejected'").get(p.id)?.error_code).toBe("invalid_arguments");
});
it.each([false, true])("merges B and commits only after owner confirmation, reverse=%s", async reverse => {
  plans = structuredClone(referenceMissingReschedule); if (reverse) plans.reverse(); const before = evaluationSnapshot(f.sqlite), p = await create(b);
  expect(p.status).toBe("awaiting_confirmation"); expect(p.confirmation?.impact).toContain("2098-10-23"); expect(evaluationSnapshot(f.sqlite)).toEqual(before); expect(count("teacher_ai_commits")).toBe(0);
  const body = { revision: p.revision, token: p.confirmation!.token, digest: p.confirmation!.digest };
  const responses = await Promise.all([req(`/${p.id}/confirm`, body), req(`/${p.id}/confirm`, body)]); expect(responses.some(r => r.status === 200)).toBe(true); expect(responses.every(r => [200, 409].includes(r.status))).toBe(true);
  expect((await req(`/${p.id}/confirm`, body)).status).toBe(200); expect(count("teacher_ai_commits")).toBe(1);
  expect(f.sqlite.prepare("SELECT due_at FROM assignments WHERE id='wf-a'").get()?.due_at).toBe("2098-10-23T12:00:00.000Z");
  expect(f.sqlite.prepare("SELECT count(*) n FROM audit_events WHERE json_extract(metadata_json,'$.teacherAiTask')=?").get(p.id)?.n).toBe(1); clean();
});
it("does not fill a missing owner date from a model proposal", async () => {
  plans = structuredClone(referenceMissingReschedule); const p = await create("查询合成流程作业甲未交名单并改期");
  expect(p.status).toBe("needs_input"); expect(p.params.dueAt).toBeUndefined(); expect(p.confirmation).toBeUndefined(); expect(count("teacher_ai_commits")).toBe(0);
});
it("accepts a date-only continuation for the same B plan without losing its queried scope", async () => {
  plans = structuredClone(referenceMissingReschedule); const p = await create("查询合成流程作业甲未交名单并改期"); expect(p.status).toBe("needs_input");
  plans = [{ name: "plan_reschedule", args: { objectCode: "T1" } }, { name: "plan_missing", args: { objectCode: "T1" } }];
  const r = await req(`/${p.id}/continue`, { revision: p.revision, message: "改到2098-10-24晚上八点" }); expect(r.status).toBe(200);
  const next = (await r.json() as { plan: Plan }).plan; expect(next.status).toBe("awaiting_confirmation"); expect(next.params.dueAt).toBe("2098-10-24T12:00:00.000Z");
  expect(count("teacher_ai_commits")).toBe(0); expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_events WHERE task_id=? AND event='workflow.step.succeeded' AND tool='assignment_missing'").get(p.id)?.n).toBe(1);
});
it("date correction creates a new export and cannot reactivate the old download", async () => {
  const p = await create(); expect(p.status).toBe("succeeded"); const old = p.export!.id;
  plans = [{ name: "plan_summary", args: { from: "2098-10-16", to: "2098-10-17" } }, { name: "plan_attendance_export", args: { from: "2098-10-16", to: "2098-10-17" } }];
  const r = await req(`/${p.id}/continue`, { revision: p.revision, params: { from: "2098-10-16" } }); expect(r.status).toBe(200);
  const next = (await r.json() as { plan: Plan }).plan; expect(next.status).toBe("succeeded"); expect(next.export!.id).not.toBe(old);
  expect(f.sqlite.prepare("SELECT status FROM teacher_ai_exports WHERE id=?").get(old)?.status).toBe("invalidated");
  expect((await handleRequest(new Request(`https://classdesk.test/api/teacher-ai/daily/exports/${old}/authorize`, { method: "POST", headers: { Cookie: "classdesk_session=owner", Origin: "https://classdesk.test", "Content-Type": "application/json" }, body: "{}" }), f.env)).status).toBe(409);
  expect(count("teacher_ai_commits")).toBe(0);
});
const rejected: { name: string; input?: string; calls: Call[] }[] = [
  { name: "malformed single decline arguments remain strict", calls: [{ name: "decline_workflow", args: [] }] },
  { name: "conflicting range", calls: [summaryExportReplay[0], { name: "plan_attendance_export", args: { from: "2098-10-14", to: "2098-10-17" } }] },
  { name: "conflicting target", input: b, calls: [missingRescheduleReplay[0], { name: "plan_reschedule", args: { objectCode: "T2", dueAt: "2098-10-23T12:00:00Z" } }] },
  { name: "conflicting due dates", input: b, calls: [{ name: "plan_missing", args: { objectCode: "T1", dueAt: "2098-10-24T12:00:00Z" } }, missingRescheduleReplay[1]] },
  { name: "model date differs from locally explicit date", input: b, calls: [missingRescheduleReplay[0], { name: "plan_reschedule", args: { objectCode: "T1", dueAt: "2098-10-24T12:00:00Z" } }] },
  { name: "duplicate intent", calls: [summaryExportReplay[0], summaryExportReplay[0]] },
  { name: "unknown tool", calls: [summaryExportReplay[0], { name: "execute_arbitrary_sql", args: {} }] },
  { name: "unauthorized business tool", calls: [summaryExportReplay[0], { name: "student.reset_password", args: {} }] },
  { name: "decline mixed with execute", calls: [summaryExportReplay[0], { name: "decline_workflow", args: {} }] },
  { name: "extra write intent", calls: [summaryExportReplay[0], { name: "plan_reschedule", args: {} }] },
  { name: "third intent", calls: [...summaryExportReplay, { name: "plan_reschedule", args: {} }] },
  { name: "unknown parameter", calls: [summaryExportReplay[0], { name: "plan_attendance_export", args: { sql: "SELECT 1" } }] },
  { name: "unrequested export", input: "总结2098-10-15到2098-10-17考勤情况", calls: summaryExportReplay },
  { name: "non-adjacent negated export", input: "总结2098-10-15到2098-10-17考勤情况，不要再导出考勤表", calls: summaryExportReplay },
  { name: "publishing is not reschedule intent", input: "查询合成流程作业甲未交名单并发布作业", calls: missingRescheduleReplay },
  { name: "deadline and early publication in separate clauses", input: "查询合成流程作业甲未交名单和截止时间，提前发布作业", calls: missingRescheduleReplay },
  { name: "deadline and early publication in one clause", input: "查询合成流程作业甲未交名单和截止时间并提前发布作业", calls: missingRescheduleReplay },
  { name: "extra publication alongside explicit reschedule", input: "查询合成流程作业甲未交名单并改期然后发布作业", calls: missingRescheduleReplay },
  { name: "extra write alongside A", input: "总结2098-10-15到2098-10-17考勤并导出考勤表然后发布作业", calls: summaryExportReplay },
  { name: "negated reschedule", input: "查询合成流程作业甲未交名单，不要改期", calls: missingRescheduleReplay },
];
it.each(rejected)("rejects all proposed intents before execution: $name", async c => {
  plans = structuredClone(c.calls); const before = evaluationSnapshot(f.sqlite), p = await create(c.input ?? a);
  expect(p.status).toBe("failed"); expect(p.confirmation).toBeUndefined(); expect(p.export).toBeUndefined();
  expect(count("teacher_ai_commits")).toBe(0); expect(count("teacher_ai_exports")).toBe(0); expect(evaluationSnapshot(f.sqlite)).toEqual(before);
  expect(f.sqlite.prepare("SELECT event FROM teacher_ai_events WHERE task_id=? AND event='workflow.plan.rejected'").get(p.id)).toBeTruthy();
  expect(p.steps).toEqual([expect.objectContaining({ tool: "plan", status: "failed" })]); clean();
});
it("retains successful query after second model step fails and resumes without redoing it", async () => {
  analysisFails = true; const p = await create(); expect(p.status).toBe("failed"); expect(p.steps).toContainEqual(expect.objectContaining({ tool: "query_records", status: "succeeded" }));
  const queryId = f.sqlite.prepare("SELECT id FROM teacher_ai_workflow_steps WHERE workflow_id=? AND tool='query_records'").get(p.id)?.id;
  analysisFails = false; const r = await req(`/${p.id}/resume`, { revision: p.revision }); expect(r.status).toBe(200);
  const next = (await r.json() as { plan: Plan }).plan; expect(next.status).toBe("succeeded"); expect(next.export?.status).toBe("prepared"); expect(next.modelCalls).toBe(3);
  expect(f.sqlite.prepare("SELECT id FROM teacher_ai_workflow_steps WHERE workflow_id=? AND tool='query_records'").get(p.id)?.id).toBe(queryId);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_events WHERE task_id=? AND event='workflow.step.succeeded' AND tool='query_records'").get(p.id)?.n).toBe(1);
  const calls = sent.length; expect((await req(`/${p.id}/resume`, { revision: next.revision })).status).toBe(200); expect(sent).toHaveLength(calls); expect(count("teacher_ai_commits")).toBe(0);
});
it("does not enable multiple tool responses for the analysis specialist", async () => {
  plans = [{ name: "plan_summary_export", args: {} }]; analysisMalformed = true; const p = await create(); expect(p.status).toBe("failed"); expect(count("teacher_ai_exports")).toBe(0); expect(count("teacher_ai_commits")).toBe(0);
});
it.each(["cancel", "correct"])("invalidates B confirmation after %s", async action => {
  plans = structuredClone(referenceMissingReschedule); const p = await create(b); expect(p.status).toBe("awaiting_confirmation");
  const body = { revision: p.revision, token: p.confirmation!.token, digest: p.confirmation!.digest };
  if (action === "correct") plans = [{ name: "plan_missing_reschedule", args: {} }];
  const r = await req(`/${p.id}/${action === "cancel" ? "cancel" : "continue"}`, action === "cancel" ? { revision: p.revision } : { revision: p.revision, params: { dueAt: "2098-10-24T12:00:00Z" } });
  expect(r.status).toBe(200); expect((await req(`/${p.id}/confirm`, body)).status).toBe(409); expect(count("teacher_ai_commits")).toBe(0);
  expect(f.sqlite.prepare("SELECT due_at FROM assignments WHERE id='wf-a'").get()?.due_at).toBe("2098-10-20T10:00:00.000Z");
});
it.each(["不要改期", "不要提前截止时间"])("a previous B kind cannot override a later negated reschedule: %s", async message => {
  plans = structuredClone(referenceMissingReschedule); const before = evaluationSnapshot(f.sqlite), p = await create(b); expect(p.status).toBe("awaiting_confirmation");
  const r = await req(`/${p.id}/continue`, { revision: p.revision, message }); expect(r.status).toBe(200);
  const next = (await r.json() as { plan: Plan }).plan; expect(next.status).toBe("failed"); expect(next.confirmation).toBeUndefined();
  expect((await req(`/${p.id}/confirm`, { revision: p.revision, token: p.confirmation!.token, digest: p.confirmation!.digest })).status).toBe(409);
  expect(count("teacher_ai_commits")).toBe(0); expect(evaluationSnapshot(f.sqlite)).toEqual(before);
});
