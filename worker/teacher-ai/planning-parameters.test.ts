/// <reference types="node" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { handleRequest } from "../index";
import { evaluationFixture, evaluationSnapshot, reopenEvaluationFixture } from "./workflow-evaluation-fixture";
import { workflowEvaluationCases } from "./workflow-cases";
import { copilotParameterFailure as replay } from "./copilot-parameter-failure-replay";
import type { ModelCall } from "./model";
import "./graph";

type Plan = { id: string; revision: number; kind: string; status: string; params: { dueAt?: string; objectCode?: string; period?: string }; needs: string[]; error?: string; missing?: { rows: unknown[] }; export?: { id: string }; confirmation?: { token: string; digest: string; impact: string } };
let f: Awaited<ReturnType<typeof evaluationFixture>>, calls: ModelCall[], sent: any[], exactReplay: boolean, reference: boolean, stale: boolean, directory: string | undefined;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-19T04:00:00Z"));
  f = await evaluationFixture(":memory:", workflowEvaluationCases[0]);
  f.env.TEACHER_AI_COPILOT_SYNTHETIC = "fixture-http-only-v1"; f.env.GLM_API_BASE_URL = "https://synthetic-model.invalid/v1";
  f.sqlite.exec("CREATE TABLE teacher_ai_copilot_fixture(marker TEXT PRIMARY KEY); INSERT INTO teacher_ai_copilot_fixture VALUES ('isolated-synthetic-only')");
  calls = [{ name: "plan_missing", args: {} }]; sent = []; exactReplay = reference = stale = false; directory = undefined;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("https://synthetic-model.invalid/v1/chat/completions");
    const body = JSON.parse(String(init.body)); sent.push(body);
    const context = JSON.parse(body.messages.find((m: any) => m.role === "user").content).context;
    const names = body.tools.map((t: any) => t.function.name);
    const proposal = names.includes("propose_reschedule");
    const selected = proposal ? [{ name: "propose_reschedule", args: { objectCode: context.objectCode, parameterVersion: context.parameterVersion } }]
      : names.includes("report_analysis") ? [{ name: "report_analysis", args: { answer: "实际考勤汇总。", basis: "记录统计。", evidence: ["attendance"], limitations: ["未记录不推断。"] } }]
        : calls.map(c => ({ ...c, args: { ...c.args, ...(reference && /reschedule$/.test(c.name) ? { parameterVersion: context.parameterVersion } : {}) } }));
    if (!proposal && stale) f.sqlite.exec("UPDATE teacher_ai_workflows SET params_json=json_set(params_json,'$.dueAt','2026-10-28T12:00:00.000Z')");
    return Response.json({ model: replay.model, choices: [{ message: { role: "assistant", content: null, tool_calls: selected.map((c, i) => ({ id: `offline-parameter-${i}`, type: "function", function: { name: exactReplay && !proposal ? replay.tool.name : c.name, arguments: exactReplay && !proposal ? replay.tool.arguments : JSON.stringify(c.args) } })) }, finish_reason: "tool_calls" }], usage: { total_tokens: exactReplay ? replay.usage.total_tokens : 20 } });
  });
});
afterEach(() => { f.sqlite.close(); if (directory) rmSync(directory, { recursive: true }); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function req(path: string, body: unknown, cookie = "owner") {
  return handleRequest(new Request(`https://classdesk.test/api/teacher-ai${path}`, { method: "POST", headers: { Cookie: `classdesk_session=${cookie}`, Origin: "https://classdesk.test", "Content-Type": "application/json" }, body: JSON.stringify(body) }), f.env);
}
async function create(message = "查询这份作业未交名单", attendance = false, legacy = false) {
  let contextRef: string | undefined;
  if (!legacy) {
    const r = await req("/copilot/context", attendance ? { page: "attendance", filters: { from: "2098-10-15", to: "2098-10-17", period: "morning" }, clientContextVersion: 1 } : { page: "assignment", candidateId: "wf-b", clientContextVersion: 1 });
    expect(r.status).toBe(201); contextRef = (await r.json() as any).context.id;
  }
  const r = await req("/workflows", { ...(contextRef ? { contextRef } : {}), message }); expect(r.status).toBe(201); return (await r.json() as { plan: Plan }).plan;
}
function unchanged(before: ReturnType<typeof evaluationSnapshot>) {
  expect(evaluationSnapshot(f.sqlite)).toEqual(before);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
}
function rejected(p: Plan) {
  expect(p.status).toBe("failed"); expect(p.confirmation).toBeUndefined(); expect(p.export).toBeUndefined();
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_workflow_steps WHERE workflow_id=? AND generation=(SELECT generation FROM teacher_ai_workflows WHERE id=?) AND ordinal>0").get(p.id, p.id)?.n).toBe(0);
  expect(f.sqlite.prepare("SELECT status FROM teacher_ai_events WHERE task_id=? AND event='workflow.plan.rejected'").get(p.id)?.status).toBe("failed");
}
it.each([false, true])("advertises per-tool strict fields on the actual HTTP boundary, legacy=%s", async legacy => {
  await create(legacy ? "查询合成流程作业乙未交名单" : undefined, false, legacy);
  const fields: Record<string, string[]> = {
    plan_summary: ["from", "to", "period"], plan_attendance_export: ["from", "to", "period"], plan_summary_export: ["from", "to", "period"],
    plan_missing: ["objectCode", ...(legacy ? [] : ["objectSelection"])],
    plan_reschedule: ["objectCode", "parameterVersion", ...(legacy ? [] : ["objectSelection"])],
    plan_missing_reschedule: ["objectCode", "parameterVersion", ...(legacy ? [] : ["objectSelection"])], decline_workflow: [],
  };
  for (const t of sent[0].tools) {
    expect(Object.keys(t.function.parameters.properties).sort(), t.function.name).toEqual(fields[t.function.name].sort());
    expect(t.function.parameters.additionalProperties).toBe(false);
  }
});
it("replays the exact failed argument string and rejects scope pollution without correction", async () => {
  expect(createHash("sha256").update(replay.tool.arguments).digest("hex")).toBe(replay.tool.argumentsSHA256);
  const before = evaluationSnapshot(f.sqlite), p = await create("帮我瞅瞅这份还差谁没交呀"); expect(p.status).toBe("succeeded");
  exactReplay = true;
  const r = await req(`/workflows/${p.id}/continue`, { revision: p.revision, message: replay.message }); expect(r.status).toBe(200);
  const q = (await r.json() as any).plan; rejected(q); expect(q.error).toContain("规划工具参数不符合职责");
  expect(q.params.dueAt).toBe("2026-10-27T12:00:00.000Z"); expect(sent).toHaveLength(2); unchanged(before);
});
it("also rejects the verbatim scope-bearing response on the legacy entry", async () => {
  exactReplay = true; const before = evaluationSnapshot(f.sqlite);
  const p = await create("查询合成流程作业乙未交名单并改到2026-10-27晚上八点", false, true);
  rejected(p); expect(p.error).toContain("invalid_arguments"); unchanged(before); expect(sent).toHaveLength(1);
});
it("accepts the same server-issued reference protocol on the legacy entry", async () => {
  calls = [{ name: "plan_missing_reschedule", args: { objectCode: "T2" } }]; reference = true;
  const before = evaluationSnapshot(f.sqlite), p = await create("查询合成流程作业乙未交名单并改到2026-10-27晚上八点", false, true);
  expect(p.status).toBe("awaiting_confirmation"); expect(p.params.dueAt).toBe(replay.context.dueAt); unchanged(before);
});
it.each(["plan_reschedule", "plan_missing_reschedule"])("accepts a server-issued reference through %s and prepares only a proposal", async name => {
  calls = [{ name, args: { objectCode: "T2" } }]; reference = true;
  const before = evaluationSnapshot(f.sqlite), p = await create("查询未交名单并改到2026-10-27晚上八点");
  expect(p.status).toBe("awaiting_confirmation"); expect(p.params.dueAt).toBe("2026-10-27T12:00:00.000Z");
  expect(p.confirmation?.impact).toContain("2026-10-27 20:00"); expect(p.confirmation?.impact).toContain("过期"); expect(p.confirmation?.impact).toContain("快照");
  const context = JSON.parse(sent[0].messages.find((m: any) => m.role === "user").content).context;
  expect(context.parameterVersion).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.parse(sent[1].messages.find((m: any) => m.role === "user").content).context.parameterVersion).toBe(context.parameterVersion);
  unchanged(before);
});
it("continues the observed colloquial query with a valid current reference and no business writes", async () => {
  const before = evaluationSnapshot(f.sqlite), p = await create("帮我瞅瞅这份还差谁没交呀");
  expect(p.status).toBe("succeeded"); calls = [{ name: "plan_reschedule", args: { objectCode: "T2" } }]; reference = true;
  const r = await req(`/workflows/${p.id}/continue`, { revision: p.revision, message: replay.message }); expect(r.status).toBe(200);
  const q = (await r.json() as { plan: Plan }).plan;
  expect(q.status).toBe("awaiting_confirmation"); expect(q.params.dueAt).toBe(replay.context.dueAt);
  expect(q.confirmation?.impact).toContain("2026-10-27 20:00"); expect(sent).toHaveLength(3); unchanged(before);
  for (const value of ["wf-b", "合成流程作业乙", "20990001", "synthetic/wf-b", "synthetic-no-outbound"]) expect(JSON.stringify(sent)).not.toContain(value);
  if (process.env.TEACHER_AI_PLANNING_METRICS_DIR) writeFileSync(join(process.env.TEACHER_AI_PLANNING_METRICS_DIR, "continuation-requests.json"), JSON.stringify(sent.map(body => ({ utf8Bytes: Buffer.byteLength(JSON.stringify(body)), maxOutputTokens: body.max_tokens, tools: body.tools.map((t: any) => t.function.name) })), null, 2));
});
it("asks for a missing deadline and accepts a later human card without generating model dates", async () => {
  calls = [{ name: "plan_missing_reschedule", args: {} }]; const before = evaluationSnapshot(f.sqlite);
  const p = await create("查询未交名单并改期"); expect(p.status).toBe("needs_input"); expect(p.needs).toEqual(["dueAt"]);
  expect(JSON.parse(sent[0].messages.find((m: any) => m.role === "user").content).context.parameterVersion).toBeUndefined();
  const r = await req(`/workflows/${p.id}/continue`, { revision: p.revision, params: { dueAt: "2026-10-27T20:00:00+08:00" } });
  expect((await r.json() as any).plan.status).toBe("awaiting_confirmation"); unchanged(before);
});
it.each([false, true])("merges legal read/write references in either order, reverse=%s", async reverse => {
  reference = true; calls = [{ name: "plan_missing", args: { objectCode: "T2" } }, { name: "plan_reschedule", args: { objectCode: "T2" } }]; if (reverse) calls.reverse();
  const before = evaluationSnapshot(f.sqlite), p = await create("查询未交名单并改到2026-10-27晚上八点");
  expect(p.kind).toBe("missing_reschedule"); expect(p.status).toBe("awaiting_confirmation"); expect(p.missing?.rows).toHaveLength(2); unchanged(before);
});
it.each([false, true])("retains query ranges, period clearing and bounded double planning, combined=%s", async combined => {
  calls = combined ? [{ name: "plan_summary", args: { from: "2098-10-15", to: "2098-10-17", period: null } }, { name: "plan_attendance_export", args: { period: null } }] : [{ name: "plan_summary_export", args: { from: "2098-10-15", to: "2098-10-17", period: null } }];
  const before = evaluationSnapshot(f.sqlite), p = await create("总结考勤并导出考勤表", true);
  expect(p.kind).toBe("summary_export"); expect(p.status).toBe("succeeded"); expect(p.params.period).toBeUndefined(); expect(p.export).toBeTruthy(); unchanged(before);
});
it.each([
  { name: "plan_reschedule", args: { from: "2026-10-19", to: "2026-10-27" } },
  { name: "plan_missing_reschedule", args: { period: "afternoon" } },
  { name: "plan_missing", args: { dueAt: "2026-10-27T12:00:00.000Z" } },
  { name: "plan_reschedule", args: { dueAt: "2026-10-27T12:00:00.000Z" } },
  { name: "plan_reschedule", args: { parameterVersion: "0".repeat(64) } },
  { name: "plan_missing_reschedule", args: { parameterVersion: "invalid" } },
  { name: "plan_reschedule", args: { objectCode: "T1" } },
  { name: "plan_reschedule", args: { execute: true } },
])("rejects out-of-scope, unknown or conflicting write parameters: %j", async call => {
  calls = [call]; const before = evaluationSnapshot(f.sqlite), p = await create("查询未交名单并改到2026-10-27晚上八点"); rejected(p); unchanged(before); expect(sent).toHaveLength(1);
});
it.each([
  [{ name: "plan_summary", args: { from: "2098-10-16" } }, { name: "plan_attendance_export", args: { from: "2098-10-15" } }],
  [{ name: "plan_summary", args: { objectCode: "T2" } }],
  [{ name: "plan_attendance_export", args: { parameterVersion: "0".repeat(64) } }],
  [{ name: "plan_summary", args: { sql: "SELECT 1" } }],
])("rejects conflicting or irrelevant query fields on every proposal: %j", async (...values) => {
  calls = values; const before = evaluationSnapshot(f.sqlite), p = await create("总结考勤并导出考勤表", true); rejected(p); unchanged(before);
});
it("rejects a stale planning reference before any downstream step", async () => {
  calls = [{ name: "plan_reschedule", args: {} }]; reference = stale = true;
  const before = evaluationSnapshot(f.sqlite), p = await create("改到2026-10-27晚上八点"); rejected(p); unchanged(before); expect(sent).toHaveLength(1);
});
it("preserves owner-only access with zero model calls", async () => {
  const before = evaluationSnapshot(f.sqlite);
  const r = await req("/workflows", { message: "查询未交名单并改到2026-10-27晚上八点" }, "other-owner");
  expect(r.status).toBe(403); expect(sent).toHaveLength(0); unchanged(before);
});
it("reopens a persisted pending domain state without rewriting the legacy cached response or replaying writes", async () => {
  // The transaction guard intentionally uses SQLite's real wall clock. Keep
  // execution fixtures in the future, as the existing execution suite does.
  vi.setSystemTime(new Date("2098-10-17T04:00:00Z"));
  f.sqlite.close(); directory = mkdtempSync(join(tmpdir(), "classdesk-parameter-recovery-")); const filename = join(directory, "fixture.sqlite");
  f = await evaluationFixture(filename, workflowEvaluationCases[0]); f.env.GLM_API_BASE_URL = "https://synthetic-model.invalid/v1"; calls = [{ name: "plan_missing_reschedule", args: {} }];
  const dueAt = "2098-10-23T12:00:00.000Z";
  const before = evaluationSnapshot(f.sqlite), p = await create("查询合成流程作业乙未交名单并改到2098-10-23晚上八点", false, true);
  expect(p.status).toBe("awaiting_confirmation");
  // Explicit old-format persisted-cache fixture, not a rewritten real response.
  const oldCache = JSON.stringify({ kind: "missing_reschedule", params: { objectCode: "T2", dueAt, from: "2098-10-15", to: "2098-10-17" } });
  f.sqlite.prepare("UPDATE teacher_ai_workflow_steps SET result_json=? WHERE workflow_id=? AND tool='plan'").run(oldCache, p.id);
  const env = f.env; f.sqlite.close(); f = reopenEvaluationFixture(filename, env);
  const n = sent.length;
  const restored = await handleRequest(new Request(`https://classdesk.test/api/teacher-ai/workflows/${p.id}`, { headers: { Cookie: "classdesk_session=owner" } }), f.env);
  expect((await restored.json() as { plan: Plan }).plan.status).toBe("awaiting_confirmation"); expect(sent).toHaveLength(n); unchanged(before);
  expect(f.sqlite.prepare("SELECT result_json FROM teacher_ai_workflow_steps WHERE workflow_id=? AND tool='plan'").get(p.id)?.result_json).toBe(oldCache);
  const body = { revision: p.revision, token: p.confirmation!.token, digest: p.confirmation!.digest };
  const results = await Promise.all([req(`/workflows/${p.id}/confirm`, body), req(`/workflows/${p.id}/confirm`, body)]);
  const failures = await Promise.all(results.filter(r => r.status !== 200).map(async r => ({ status: r.status, error: (await r.clone().json() as { error?: string }).error })));
  expect(results.some(r => r.status === 200), JSON.stringify({ failures, task: f.sqlite.prepare("SELECT status,error FROM teacher_ai_tasks WHERE id=?").get(p.id) })).toBe(true); expect(results.every(r => [200, 409].includes(r.status))).toBe(true);
  expect((await req(`/workflows/${p.id}/confirm`, body)).status).toBe(200);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(1);
  expect(f.sqlite.prepare("SELECT due_at FROM assignments WHERE id='wf-b'").get()?.due_at).toBe(dueAt);
  expect(f.sqlite.prepare("SELECT count(*) n FROM audit_events WHERE json_extract(metadata_json,'$.teacherAiTask')=?").get(p.id)?.n).toBe(1); expect(sent).toHaveLength(n);
});
