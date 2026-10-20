/// <reference types="node" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handleRequest } from "../index";
import { evaluationFixture, evaluationSnapshot } from "./workflow-evaluation-fixture";
import { workflowEvaluationCases } from "./workflow-cases";
import "./graph";
let f: Awaited<ReturnType<typeof evaluationFixture>>, mode: "dual" | "single";
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2098-10-17T04:00:00Z"));
  f = await evaluationFixture(":memory:", workflowEvaluationCases[0]); mode = "dual";
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const analysis = body.tools.some((t: any) => t.function.name === "report_analysis");
    const calls = analysis ? [{ name: "report_analysis", args: { answer: "依据实际记录完成查询。", basis: "实际数据库统计。", evidence: ["attendance"], limitations: ["无记录不能推断原因"] } }]
      : mode === "dual" ? [{ name: "plan_summary", args: {} }, { name: "plan_attendance_export", args: {} }] : [{ name: "plan_missing", args: {} }];
    return Response.json({ model: "glm-4.5-air", choices: [{ message: { role: "assistant", content: null, tool_calls: calls.map((c, i) => ({id: `offline-${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) }})) }, finish_reason: "tool_calls" }], usage: {total_tokens: 20} });
  });
});
afterEach(() => { f.sqlite.close(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function req(path: string, body: unknown) {
  return handleRequest(new Request(`https://classdesk.test/api/teacher-ai${path}`, {method:"POST", headers:{Cookie:"classdesk_session=owner",Origin:"https://classdesk.test","Content-Type":"application/json"},body:JSON.stringify(body)}),f.env);
}
it("legacy planner accepts the previously observed summary-plus-export response", async () => {
  const before = evaluationSnapshot(f.sqlite);
  const r = await req("/workflows", {message:"总结2098-10-15到2098-10-17考勤并导出考勤表"});
  expect(r.status).toBe(201); const {plan} = await r.json() as any;
  expect(plan.status, JSON.stringify({status:plan.status,error:plan.error})).toBe("succeeded"); expect(plan.export?.id).toBeTruthy();
  expect(evaluationSnapshot(f.sqlite)).toEqual(before);
});
it("page planner must retain compatibility with the same summary-plus-export response", async () => {
  const before = evaluationSnapshot(f.sqlite);
  const context = await req("/copilot/context", {page:"attendance",filters:{from:"2098-10-15",to:"2098-10-17"},clientContextVersion:1});
  expect(context.status).toBe(201); const c = await context.json() as any;
  const r = await req("/workflows", {contextRef:c.context.id,message:"总结考勤并导出考勤表"});
  expect(r.status).toBe(201); const {plan} = await r.json() as any;
  expect(plan.status, JSON.stringify({status:plan.status,error:plan.error})).toBe("succeeded"); expect(plan.export?.id).toBeTruthy();
  expect(evaluationSnapshot(f.sqlite)).toEqual(before);
});
it("explicit assignment B wins over page candidate A without a write", async () => {
  mode = "single"; const before = evaluationSnapshot(f.sqlite);
  const c = await (await req("/copilot/context", {page:"assignment",candidateId:"wf-a",clientContextVersion:1})).json() as any;
  const r = await req("/workflows", {contextRef:c.context.id,message:"查询合成流程作业乙未交名单"});
  expect(r.status).toBe(201); const {plan} = await r.json() as any;
  expect(plan.status).toBe("succeeded"); expect(plan.params.objectCode).toBe("T2"); expect(plan.context.label).toContain("合成流程作业乙");
  expect(evaluationSnapshot(f.sqlite)).toEqual(before);
});
