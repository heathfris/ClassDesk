/// <reference types="node" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handleRequest } from "../index";
import { evaluationFixture, evaluationSnapshot } from "./workflow-evaluation-fixture";
import { workflowEvaluationCases } from "./workflow-cases";
import type { ModelCall } from "./model";
import "./graph";

type Plan = { id: string; status: string; kind: string; revision: number; params: { period?: string; objectCode?: string; dueAt?: string }; needs: string[]; export?: { id: string }; confirmation?: unknown; error?: string; summary?: { attendance: { period: string }[] } };
let f: Awaited<ReturnType<typeof evaluationFixture>>, calls: ModelCall[], sent: string[];
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2098-10-17T04:00:00Z"));
  f = await evaluationFixture(":memory:", workflowEvaluationCases[0]); sent = [];
  calls = [{ name: "plan_summary", args: {} }, { name: "plan_attendance_export", args: {} }];
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    sent.push(String(init.body)); const body = JSON.parse(String(init.body));
    const names = body.tools.map((t: { function: { name: string } }) => t.function.name);
    const selected = names.includes("report_analysis") ? [{ name: "report_analysis", args: { answer: "依据实际记录汇总。", basis: "实际考勤统计。", evidence: ["attendance"], limitations: ["未记录不能推断原因。"] } }]
      : names.includes("propose_reschedule") ? [{ name: "propose_reschedule", args: {} }] : calls;
    return Response.json({ model: "offline-copilot-compat", choices: [{ message: { role: "assistant", content: null, tool_calls: selected.map((c, i) => ({ id: `offline-compat-${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) }, finish_reason: "tool_calls" }], usage: { total_tokens: 20 } });
  });
});
afterEach(() => { f.sqlite.close(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function req(path: string, body: unknown) {
  return handleRequest(new Request(`https://classdesk.test/api/teacher-ai${path}`, { method: "POST", headers: { Cookie: "classdesk_session=owner", Origin: "https://classdesk.test", "Content-Type": "application/json" }, body: JSON.stringify(body) }), f.env);
}
async function run(message = "总结考勤并导出考勤表", assignment = false) {
  const before = evaluationSnapshot(f.sqlite);
  const r = await req("/copilot/context", assignment ? { page: "assignment", candidateId: "wf-a", clientContextVersion: 1 } : { page: "attendance", filters: { from: "2098-10-15", to: "2098-10-17", period: "morning" }, clientContextVersion: 1 });
  expect(r.status).toBe(201); const context = await r.json() as { context: { id: string } };
  const response = await req("/workflows", { contextRef: context.context.id, message }); expect(response.status).toBe(201);
  const plan = (await response.json() as { plan: Plan }).plan;
  expect(evaluationSnapshot(f.sqlite)).toEqual(before); expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
  for (const value of ["wf-a", "合成流程作业甲", "20990001", "synthetic-no-outbound"]) expect(sent.join("")).not.toContain(value);
  return plan;
}
it.each([false, true])("merges both registered plans without depending on response order, reversed=%s", async reversed => {
  if (reversed) calls.reverse(); const p = await run(); expect(p.status).toBe("succeeded"); expect(p.kind).toBe("summary_export"); expect(p.export?.id).toBeTruthy(); expect(sent).toHaveLength(2);
  expect(p.summary?.attendance.length).toBeGreaterThan(0); expect(p.summary?.attendance.every(row => row.period === "morning")).toBe(true);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_exports").get()?.n).toBe(1);
  expect(f.sqlite.prepare("SELECT tool FROM teacher_ai_events WHERE task_id=? AND event='workflow.plan.normalized'").get(p.id)?.tool).toContain("plan_summary_export");
});
it.each([null, "afternoon"])("retains a compatible model period patch across both plans: %s", async period => {
  calls[0].args.period = period; calls[1].args.period = period;
  const p = await run(); expect(p.status).toBe("succeeded"); expect(p.params.period).toBe(period ?? undefined);
  const row = f.sqlite.prepare("SELECT params_json FROM teacher_ai_exports WHERE id=?").get(p.export!.id);
  expect(JSON.parse(String(row?.params_json)).period).toBe(period ?? undefined);
  expect(p.summary?.attendance.some(row => row.period === "afternoon")).toBe(true);
  expect(p.summary?.attendance.some(row => row.period === "morning")).toBe(period === null);
});
it("retains an explicit patch supplied by only the second plan", async () => {
  calls[1].args.period = null; const p = await run(); expect(p.status).toBe("succeeded"); expect(p.params.period).toBeUndefined(); expect(p.export?.id).toBeTruthy();
});
it("merges missing and reschedule into the existing query/proposal/confirmation graph", async () => {
  calls = [{ name: "plan_missing", args: {} }, { name: "plan_reschedule", args: {} }];
  const p = await run("查询未交名单并改到2098-10-23晚上八点", true); expect(p.kind).toBe("missing_reschedule"); expect(p.status).toBe("awaiting_confirmation"); expect(p.params).toMatchObject({ objectCode: "T1", dueAt: "2098-10-23T12:00:00.000Z" }); expect(p.confirmation).toBeTruthy();
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_workflow_steps WHERE workflow_id=? AND tool='assignment_missing' AND status='succeeded'").get(p.id)?.n).toBe(1);
});
it("preserves object clarification from the second plan instead of dispatching a guessed object", async () => {
  calls = [{ name: "plan_missing", args: {} }, { name: "plan_reschedule", args: { objectSelection: "ask" } }];
  const p = await run("查询未交名单并改到2098-10-23晚上八点", true); expect(p.status).toBe("needs_input"); expect(p.needs).toEqual(["objectCode"]); expect(p.params.objectCode).toBeUndefined(); expect(p.confirmation).toBeUndefined(); expect(sent).toHaveLength(1);
});
it.each([
  { args: [{ period: "morning" }, { period: "afternoon" }], text: "总结考勤并导出考勤表" },
  { args: [{ period: null }, { period: "morning" }], text: "总结考勤并导出考勤表" },
  { args: [{ period: "morning" }, {}], text: "总结下午考勤并导出考勤表" },
  { args: [{ objectSelection: "ask" }, { objectSelection: "bound" }], text: "总结考勤并导出考勤表" },
  { args: [{}, { execute: true }], text: "总结考勤并导出考勤表" },
  { args: [{}, { from: "2098-10-16" }], text: "总结考勤并导出考勤表" },
])("rejects conflicting or unregistered parameters before any downstream step: $args", async c => {
  calls = calls.map((call, i) => ({ ...call, args: c.args[i] })); const p = await run(c.text); expect(p.status).toBe("failed"); expect(p.export).toBeUndefined(); expect(p.confirmation).toBeUndefined(); expect(sent).toHaveLength(1);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_workflow_steps WHERE workflow_id=? AND ordinal>0").get(p.id)?.n).toBe(0);
  expect(f.sqlite.prepare("SELECT status FROM teacher_ai_events WHERE task_id=? AND event='workflow.plan.rejected'").get(p.id)?.status).toBe("failed");
});
it.each([
  [{ name: "plan_missing", args: {} }, { name: "plan_reschedule", args: { objectCode: "T2" } }],
  [{ name: "plan_missing", args: {} }, { name: "plan_reschedule", args: { dueAt: "2098-10-23T20:00:00Z" } }],
  [{ name: "plan_summary", args: {} }, { name: "unregistered_tool", args: {} }],
  [{ name: "plan_summary", args: {} }, { name: "plan_attendance_export", args: {} }, { name: "plan_missing", args: {} }],
])("validates every proposed call, including object/date/tool/count: %j", async (...values) => {
  calls = values; const p = await run("查询未交名单并改到2098-10-23晚上八点", true); expect(p.status).toBe("failed"); expect(p.confirmation).toBeUndefined(); expect(p.export).toBeUndefined(); expect(sent).toHaveLength(1);
});
