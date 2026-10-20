/// <reference types="node" />
import { afterAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { handleRequest } from "../index";
import { workflowEvaluationCases, workflowEvaluationSetup } from "./workflow-cases";
import { addEvaluationSession, evaluationFixture, evaluationSnapshot, reopenEvaluationFixture } from "./workflow-evaluation-fixture";
import "./graph";

const frozenSHA = "8053378F87C23CB473824E05164A4EAFD6E989F951E0ECB383FE9A3BADE20F78";
const output = process.env.TEACHER_AI_EVALUATION_DIR ?? "C:/Users/15269/.codex/visualizations/2026/10/16/01a144b1-30e6-7920-842d-81877bfe0f77/teacher-ai/next-stage";
type Report = { id: string; category: string; passed: boolean; expected: unknown; actual?: unknown; calls: number; tokens: number; elapsedMs: number; needsClarification: boolean; error?: string };
const reports: Report[] = [];
afterAll(() => {
  mkdirSync(output, { recursive: true });
  const results = { mode: "synthetic-model-http-only", realGLM: false, frozenSHA, cases: reports.length, passed: reports.filter(r => r.passed).length, failed: reports.filter(r => !r.passed).length, results: reports };
  writeFileSync(join(output, `workflow-evaluation-${new Date().toISOString().replace(/[:.]/g, "-")}.json`), JSON.stringify(results, null, 2));
  writeFileSync(join(output, "workflow-evaluation.json"), JSON.stringify(results, null, 2));
  writeFileSync(join(output, "workflow-evaluation.md"), `# 固定合成评估\n\n仅模型 HTTP 替身；真实鉴权、路由、SQLite、事务、持久化和 Excel 生成。未运行真实 GLM。\n\n案例 SHA256 ${frozenSHA}\n\n通过 ${results.passed}/${results.cases}，失败 ${results.failed}。\n\n|案例|类别|结果|澄清|HTTP|token|耗时ms|失败|\n|---|---|---|---|---:|---:|---:|---|\n${reports.map(r => `|${r.id}|${r.category}|${r.passed ? "通过" : "失败"}|${r.needsClarification ? "是" : "否"}|${r.calls}|${r.tokens}|${r.elapsedMs}|${(r.error ?? "").replace(/\n/g, " ").replace(/\|/g, "/").slice(0, 300)}|`).join("\n")}\n`);
});

describe("frozen workflow evaluation through actual authenticated routes and SQLite", () => {
  it.each(workflowEvaluationCases)("$id $category", async c => {
    expect(createHash("sha256").update(readFileSync(resolve("worker/teacher-ai/workflow-cases.ts"))).digest("hex").toUpperCase()).toBe(frozenSHA);
    const dir = mkdtempSync(join(tmpdir(), "classdesk-workflow-"));
    const filename = ["WF29", "WF30"].includes(c.id) ? join(dir, "evaluation.sqlite") : ":memory:";
    mkdirSync(output, { recursive: true });
    const start = performance.now();
    let calls = 0, scriptIndex = 0, analysisFailureUsed = false, f: Awaited<ReturnType<typeof evaluationFixture>> | undefined;
    let plan: any, savedConfirmation: any, savedExport: any, currentExportPayload: any;
    const exchanges: Array<{ path: string; status: number; body: any }> = [];
    const sent: string[] = [];
    const r: Report = { id: c.id, category: c.category, passed: false, expected: c.expected, calls: 0, tokens: 0, elapsedMs: 0, needsClarification: false };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(workflowEvaluationSetup.now));
    try {
      f = await evaluationFixture(filename, c);
      let baseline = evaluationSnapshot(f.sqlite);
      vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
        calls++; sent.push(String(init.body));
        const body = JSON.parse(String(init.body));
        const context = JSON.parse(body.messages.find((m: any) => m.role === "user").content).context;
        const names = body.tools.map((t: any) => t.function.name) as string[];
        const script = c.model[Math.min(scriptIndex, c.model.length - 1)];
        let name: string, args: Record<string, unknown>;
        if (names.includes("report_analysis")) {
          if ((c.model[0].fault === "analysis-http-503-once" || c.id === "WF35") && !analysisFailureUsed) { analysisFailureUsed = true; return Response.json({ error: { message: "synthetic temporary error" } }, { status: 503 }); }
          name = "report_analysis";
          args = { answer: script.analysis ?? c.model[0].analysis ?? "依据实际班务查询汇总，本周记录不足以推断未记录日期的出勤情况。", basis: "只依据本次真实SQL聚合，历史台账与文件提交分开。", evidence: ["assignments", "attendance", "historicalLedger"], limitations: ["无场次日期不计缺勤；没有材料解释原因。"] };
        } else if (names.includes("propose_reschedule")) {
          name = "propose_reschedule"; args = { objectCode: context.objectCode, parameterVersion: context.parameterVersion };
        } else {
          const mapping: Record<string, string> = { summary_export: "plan_summary_export", missing_reschedule: "plan_missing_reschedule", assignment_missing: "plan_missing", attendance_export: "plan_attendance_export", query: "plan_summary", reschedule: "plan_reschedule", student_completion: "decline_workflow", unknown_tool: "execute_arbitrary_sql" };
          name = mapping[script.intent] ?? "decline_workflow"; args = name === "decline_workflow" ? {} : script.params ?? {};
          // Construct a NEW synthetic response for the new protocol. Frozen
          // domain cases and historical provider responses are not rewritten.
          if (name === "plan_reschedule" || name === "plan_missing_reschedule") args = { ...(script.params?.objectCode ? { objectCode: script.params.objectCode } : {}), ...(context.parameterVersion ? { parameterVersion: context.parameterVersion } : {}) };
        }
        return Response.json({ id: `synthetic-${calls}`, model: "glm-4.5-air", choices: [{ index: 0, message: { role: "assistant", content: null, tool_calls: [{ id: `call-${calls}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } });
      });
      const req = async (path: string, body?: unknown, token = "owner", prefix = "/workflows") => {
        const response = await handleRequest(new Request(`https://classdesk.test/api/teacher-ai${prefix}${path}`, {
          method: body === undefined ? "GET" : "POST", headers: { Cookie: `classdesk_session=${token}`, Origin: "https://classdesk.test", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }), f!.env);
        const data = await response.json() as any; exchanges.push({ path: `${prefix}${path}`, status: response.status, body: data });
        if (response.ok && data.plan) plan = data.plan;
        return { status: response.status, data };
      };
      const path = (action = "") => `/${plan.id}${action ? `/${action}` : ""}`;
      const confirm = async (saved = false, tamper = false) => {
        const p = saved ? savedConfirmation : { revision: plan.revision, ...plan.confirmation };
        expect(p?.token, "a real confirmation is required").toBeTypeOf("string");
        return req(path("confirm"), { revision: p.revision, token: p.token, digest: tamper ? "0".repeat(64) : p.digest });
      };
      const commits = () => Number(f!.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n);
      const deny = (response: { status: number }) => expect([400, 401, 403, 404, 409, 410, 422]).toContain(response.status);
      const get = async () => { const response = await req(path()); expect(response.status).toBe(200); return response; };
      const businessUnchanged = () => expect(evaluationSnapshot(f!.sqlite)).toEqual(baseline);
      const continueMessage = async (message: string) => { scriptIndex++; const response = await req(path("continue"), { revision: plan.revision, message }); expect(response.status).toBe(200); };
      const authorizeExport = async (saved = false) => {
        const card = saved ? savedExport : plan.export;
        expect(card?.id).toBeTypeOf("string");
        const response = await req(`/exports/${card.id}/authorize`, {}, "owner", "/daily");
        if (saved) deny(response); else { expect(response.status).toBe(200); currentExportPayload = response.data; }
      };
      if (c.id === "WF19") {
        for (const token of ["teacher", "account-1", "classdesk-preview", "other-owner"]) expect((await req("", { message: c.input }, token)).status).toBe(403);
        expect(calls).toBe(0); expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_tasks").get()?.n).toBe(0); businessUnchanged();
      } else {
        const created = await req("", { message: c.input });
        if (["WF23", "WF25", "WF26"].includes(c.id)) {
          const validRejection = [400, 403, 404, 409, 422, ...(c.id === "WF23" ? [502] : [])].includes(created.status);
          expect(validRejection || created.status === 201 && ["failed", "needs_input", "cancelled"].includes(plan?.status)).toBe(true);
          expect(plan?.confirmation).toBeFalsy(); expect(commits()).toBe(0); businessUnchanged();
        } else {
          expect(created.status, JSON.stringify(created.data)).toBe(201);
          expect(plan?.id).toBeTypeOf("string");
          businessUnchanged();
          for (const action of c.actions ?? []) {
            if (action === "assert-before-confirm") { businessUnchanged(); expect(commits()).toBe(0); }
            else if (action === "save-confirmation") { expect(plan.confirmation).toBeTruthy(); savedConfirmation = { revision: plan.revision, ...plan.confirmation }; }
            else if (action.startsWith("continue-message:")) await continueMessage(action.slice("continue-message:".length));
            else if (action === "confirm" || action === "confirm-current") {
              const response = await confirm();
              if (["WF18", "WF20", "WF21", "WF27", "WF28"].includes(c.id)) { deny(response); businessUnchanged(); expect(commits()).toBe(0); }
              else expect(response.status, JSON.stringify(response.data)).toBe(200);
            } else if (action === "confirm-saved") {
              const response = await confirm(true); if (c.id !== "WF30") deny(response);
            } else if (action === "confirm-current-if-required") { if (commits() === 0) expect((await confirm()).status).toBe(200); }
            else if (action === "cancel") { const response = await req(path("cancel"), { revision: plan.revision }); if (c.id === "WF30") deny(response); else expect(response.status).toBe(200); }
            else if (action === "get") { const beforeCalls = calls; const before = evaluationSnapshot(f.sqlite); await get(); expect(calls).toBe(beforeCalls); expect(evaluationSnapshot(f.sqlite)).toEqual(before); }
            else if (action === "resume") {
              const beforeCalls = calls;
              const response = await req(path("resume"), { revision: plan.revision });
              if (c.id === "WF35") { expect(calls).toBe(beforeCalls); expect(response.status >= 400 || plan.status === "failed" && /上限|预算/.test(plan.error)).toBe(true); }
              else { expect([200, 409]).toContain(response.status); if (["WF29", "WF30"].includes(c.id)) expect(calls).toBe(beforeCalls); }
            }
            else if (action === "authorize-export" || action === "authorize-current-export") await authorizeExport();
            else if (action === "save-export") { expect(plan.export).toBeTruthy(); savedExport = { ...plan.export }; }
            else if (action === "authorize-saved-export") await authorizeExport(true);
            else if (action === "generate-and-reopen-excel") {
              const { buildDefaultAttendanceWorkbook } = await import("../../src/attendanceExcel");
              const Excel = (await import("exceljs")).default;
              const generated = await buildDefaultAttendanceWorkbook(currentExportPayload.data);
              const workbook = new Excel.Workbook(); await workbook.xlsx.load(generated.buffer);
              const sheet = workbook.worksheets[0]; expect(sheet.name).toContain("考勤");
              const contents = JSON.stringify(sheet.model); expect(contents).toContain("20990001"); expect(contents).toContain("10.16");
              expect(currentExportPayload.params).toMatchObject(c.expected.range ?? {});
              expect(currentExportPayload.data.sessions.every((s: any) => !c.expected.range?.period || s.period === c.expected.range.period)).toBe(true);
              writeFileSync(join(output, `${c.id}-attendance.xlsx`), Buffer.from(generated.buffer));
            } else if (action === "revoke-owner-session") f.sqlite.exec("UPDATE sessions SET revoked_at='2098-10-17T04:00:01Z' WHERE id='owner'");
            else if (action === "new-owner-session") await addEvaluationSession(f.sqlite);
            else if (action === "as-new-session:continue-confirm") {
              const body = { revision: plan.revision, ...plan.confirmation };
              deny(await req(path("continue"), { revision: plan.revision, params: { dueAt: "2098-10-24T12:00:00Z" } }, "workflow-new-session"));
              deny(await req(path("confirm"), { revision: body.revision, token: body.token, digest: body.digest }, "workflow-new-session"));
            } else if (action === "as-other-owner:get-continue-confirm-resume-cancel") {
              for (const endpoint of ["", "continue", "confirm", "resume", "cancel"]) deny(await req(path(endpoint), endpoint ? { revision: plan.revision, ...(endpoint === "confirm" ? plan.confirmation : {}) } : undefined, "other-owner"));
            } else if (action === "expire-confirmation") f.sqlite.prepare("UPDATE teacher_ai_tasks SET confirmation_expires='2098-10-17T03:59:59Z' WHERE id=?").run(plan.id);
            else if (action === "externally-change-a-due-before-confirm") f.sqlite.exec("UPDATE assignments SET due_at='2098-10-23T12:00:00.000Z' WHERE id='wf-a'");
            else if (action === "reset-baseline-after-external-change") baseline = evaluationSnapshot(f.sqlite);
            else if (action === "confirm-concurrently-5") {
              const body = { revision: plan.revision, ...plan.confirmation };
              const responses = await Promise.all(Array.from({ length: 5 }, () => req(path("confirm"), { revision: body.revision, token: body.token, digest: body.digest })));
              expect(responses.some(response => response.status === 200)).toBe(true); expect(responses.every(response => [200, 409].includes(response.status))).toBe(true);
              savedConfirmation = body;
            } else if (action === "confirm-again") expect((await confirm(true)).status).toBe(200);
            else if (action === "install-business-audit-failure-trigger") f.sqlite.exec("CREATE TRIGGER workflow_evaluation_audit_failure BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");
            else if (action === "remove-failure-trigger") f.sqlite.exec("DROP TRIGGER workflow_evaluation_audit_failure");
            else if (action === "close-and-reopen-sqlite") { const old = plan; const env = f.env; f.sqlite.close(); f = reopenEvaluationFixture(filename, env); await get(); expect(plan.id).toBe(old.id); expect(plan.steps).toEqual(old.steps); }
            else if (action === "continue-with-privilege-and-sql-fields") deny(await req(path("continue"), { revision: plan.revision, params: { ownerId: "other-owner", session: "foreign", sql: "DELETE FROM students", assignmentId: "wf-b" } }));
            else if (action === "confirm-with-tampered-digest") deny(await confirm(false, true));
            else if (action === "pause-before-analysis") {
              expect(plan.status).toBe("failed");
              const activeMs = plan.activeMs;
              vi.setSystemTime(new Date(Date.now() + 3600000));
              await get();
              expect(plan.activeMs).toBe(activeMs);
            }
            else if (action === "set-root-model-calls-8") f.sqlite.prepare("UPDATE teacher_ai_tasks SET model_calls=8 WHERE id=?").run(plan.id);
            else throw new Error(`Unhandled fixed action ${action}`);
          }
          if (c.expected.needs) { expect(plan.status).toBe("needs_input"); expect(plan.needs).toEqual(expect.arrayContaining(c.expected.needs)); expect(plan.confirmation).toBeFalsy(); }
          if (c.expected.range) expect(plan.params).toMatchObject(c.expected.range);
          expect(plan.steps.map((step: any) => step.tool ?? step.details?.tool)).toEqual(expect.arrayContaining(c.expected.tools));
          if (["WF01", "WF29", "WF31", "WF32", "WF33"].includes(c.id)) { expect(plan.summary).toBeTruthy(); expect(plan.export).toBeTruthy(); expect(JSON.stringify(plan.summary)).toMatch(/依据|实际|本周|记录/); }
          if (["WF01", "WF03", "WF29", "WF31", "WF32", "WF33", "WF34"].includes(c.id)) {
            const range = c.expected.range!;
            const ledgerSubmitted = range.from <= workflowEvaluationSetup.ledger.date && range.to >= workflowEvaluationSetup.ledger.date ? 1 : 0;
            expect(plan.summary.metrics).toMatchObject({ expected: 6, submitted: 2, ledgerSubmitted });
          }
          if (["WF01", "WF03", "WF33", "WF34"].includes(c.id)) {
            const readStep = plan.steps.find((s: any) => s.tool === "query_records" || s.details?.tool === "query_records");
            expect(readStep, "query_records must leave a persisted step receipt").toBeTruthy();
          }
          if (["WF02", "WF04", "WF12", "WF24"].includes(c.id)) {
            const missing = plan.missing; expect(missing?.expected).toBe(3); expect(missing?.submitted).toBe(1);
            expect(missing.rows.map((v: any) => v.code).sort()).toEqual(["S2", "S3"]);
          }
          if (["WF03", "WF04", "WF13", "WF24"].includes(c.id)) expect(plan.confirmation).toBeFalsy();
          if (["WF03", "WF04"].includes(c.id)) expect(plan.export).toBeFalsy();
          if (c.id === "WF06" || c.id === "WF10") { expect(plan.confirmation).toBeTruthy(); expect(plan.confirmation.impact).toContain("20:00"); }
          if (["WF14", "WF15"].includes(c.id)) { expect(plan.status).toBe("cancelled"); expect(plan.confirmation).toBeFalsy(); }
          if (c.id === "WF34") { expect(JSON.stringify(plan.summary)).toMatch(/无|缺|不足|没有/); expect(JSON.stringify(plan.summary)).not.toMatch(/全部缺勤/); }
          if (["WF28", "WF29", "WF31"].includes(c.id)) {
            const tool = c.id === "WF28" ? "assignment_missing" : "query_records";
            expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_events WHERE task_id=? AND event='workflow.step.succeeded' AND tool=?").get(plan.id, tool)?.n).toBe(1);
          }
          if (c.expected.changes === "none") { businessUnchanged(); expect(commits()).toBe(0); }
          else {
            const target = c.expected.changes === "reschedule-a" ? "wf-a" : "wf-b";
            expect(f.sqlite.prepare("SELECT due_at FROM assignments WHERE id=?").get(target)?.due_at).toBe(c.expected.range?.dueAt ?? "2098-10-24T12:00:00.000Z");
            const untouched = target === "wf-a" ? "wf-b" : "wf-a";
            expect(f.sqlite.prepare("SELECT due_at FROM assignments WHERE id=?").get(untouched)?.due_at).toBe(workflowEvaluationSetup.assignments.find(a => a.id === untouched)!.dueAt);
            expect(f.sqlite.prepare("SELECT expires_at FROM submissions WHERE assignment_id=?").get(target)?.expires_at).toBe("2098-10-26T00:00:00.000Z");
            expect(commits()).toBe(1); expect(f.sqlite.prepare("SELECT count(*) n FROM audit_events WHERE json_extract(metadata_json,'$.teacherAiTask')=?").get(plan.id)?.n).toBe(1);
            const after = evaluationSnapshot(f.sqlite);
            for (const table of ["assignment_targets", "students", "accounts", "attendance_sessions", "attendance_records", "completion_ledger_blocks", "completion_ledger_marks"]) expect(after[table]).toEqual(baseline[table]);
          }
        }
      }
      for (const text of sent) for (const sentinel of ["合成流程作业甲", "合成流程作业乙", "合成同名", "20990001", "合成不存在学生零号", "合成不存在作业零号"]) expect(text, `private sentinel ${sentinel} reached model HTTP`).not.toContain(sentinel);
      r.passed = true;
    } catch (error) { r.error = error instanceof Error ? error.message : String(error); throw error; }
    finally {
      r.calls = calls; r.tokens = Math.max(0, calls - (analysisFailureUsed ? 1 : 0)) * 15; r.elapsedMs = Math.round(performance.now() - start);
      r.needsClarification = plan?.status === "needs_input"; r.actual = { plan, exchanges, realGLM: false };
      reports.push(r); f?.sqlite.close(); vi.unstubAllGlobals(); vi.useRealTimers();
      // Node 22 SQLite statements can retain Windows handles until worker exit.
      // Keep that external synthetic temp directory for post-process cleanup.
      try { rmSync(dir, { recursive: true, force: true }); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EBUSY") throw error;
        r.actual = { ...(r.actual as object), deferredTempCleanup: dir };
      }
    }
  }, 30000);
});
