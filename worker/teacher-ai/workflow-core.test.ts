/// <reference types="node" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handleRequest } from "../index";
import { fixture } from "./fixture";
import "./graph";
let f: Awaited<ReturnType<typeof fixture>>, mode: string, sent: string[];
beforeEach(async () => {
  f = await fixture(); f.env.GLM_API_KEY = "synthetic-only"; mode = "plan_summary_export"; sent = [];
  f.sqlite.exec(`INSERT INTO assignments(id,title,assigned_on,kind,due_at,status,export_sequence,published_at,created_by_account_id,updated_by_account_id) VALUES ('workflow-assignment','合成工作流作业','2098-10-16','作业','2098-10-20T12:00:00.000Z','published',1,'2098-10-16T00:00:00.000Z','owner','owner');
    INSERT INTO assignment_targets(assignment_id,student_id,is_expected,student_name_snapshot,group_number_snapshot) SELECT 'workflow-assignment',students.id,1,accounts.display_name,students.group_number FROM students JOIN accounts ON accounts.id=students.account_id;
    INSERT INTO submissions(id,assignment_id,student_id,object_key,original_filename,file_extension,file_size,etag,submitted_at,expires_at) VALUES ('workflow-file','workflow-assignment','student-1','synthetic/key','synthetic.zip','zip',10,'etag','2098-10-17T00:00:00.000Z','2098-10-22T00:00:00.000Z');
    INSERT INTO attendance_sessions(id,attendance_date,period,created_at,updated_at) VALUES ('workflow-session','2098-10-16','morning','now','now');
    INSERT INTO attendance_records(session_id,student_id,status,marked_at) VALUES ('workflow-session','student-1','present','now');`);
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    sent.push(String(init.body)); const body = JSON.parse(String(init.body)), names = body.tools.map((t: any) => t.function.name);
    // New protocol fixture: write planning has no query range fields.
    let name = mode, args: unknown = /reschedule$|missing$/.test(mode) ? {} : { from: "2098-10-15", to: "2098-10-17" };
    if (names.includes("report_analysis")) { name = "report_analysis"; const data = JSON.parse(body.messages.find((m: any) => m.role === "user").content).data; args = { answer: `${data.from}至${data.to}，快照应交${data.metrics.expected}，真实提交${data.metrics.submitted}。`, basis: data.definitions.expected, evidence: ["assignments", "attendance"], limitations: ["缺少记录不推断原因"] }; }
    else if (names.includes("propose_reschedule")) { name = "propose_reschedule"; args = {}; }
    return Response.json({ model: "glm-4.5-air", choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "workflow", type: "function", function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: "tool_calls" }], usage: { total_tokens: 12 } });
  });
});
afterEach(() => { f.sqlite.close(); vi.unstubAllGlobals(); });
const req = (path: string, body?: unknown, token = "owner") => handleRequest(new Request(`https://classdesk.test/api/teacher-ai/workflows${path}`, { method: body === undefined ? "GET" : "POST", headers: { Cookie: `classdesk_session=${token}`, Origin: "https://classdesk.test", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), f.env);
async function create(message: string) { const response = await req("", { message }), data = await response.json() as any; expect(response.status, JSON.stringify(data)).toBe(201); return data.plan; }
it("A reads real facts, analyzes them and prepares an owner-click download without business writes", async () => {
  const before = f.sqlite.prepare("SELECT * FROM assignments").all();
  const plan = await create("总结2098-10-15到2098-10-17考勤和作业完成情况，并导出考勤表");
  expect(plan.status).toBe("succeeded"); expect(plan.summary).toMatchObject({ metrics: { expected: 3, submitted: 1 } }); expect(plan.summary.summary).toContain("应交3");
  expect(plan.export.status).toBe("prepared"); expect(plan.modelCalls).toBe(2); expect(plan.steps.length).toBeLessThanOrEqual(6);
  expect(f.sqlite.prepare("SELECT * FROM assignments").all()).toEqual(before); expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
  for (const privateValue of ["合成工作流作业", "20990001", "workflow-assignment", "synthetic/key"]) expect(sent.join("")).not.toContain(privateValue);
});
it("B queries a snapshot before preparing a reschedule and commits once under concurrent confirmation", async () => {
  mode = "plan_missing_reschedule"; const plan = await create("查询合成工作流作业未交名单，把截止时间改到2098-10-23 20:00");
  expect(plan.status).toBe("awaiting_confirmation"); expect(plan.missing).toMatchObject({ expected: 3, submitted: 1 }); expect(plan.missing.rows).toHaveLength(2);
  expect(plan.confirmation.impact).toContain("2098-10-20"); expect(plan.confirmation.impact).toContain("2098-10-23"); expect(plan.confirmation.impact).toContain("过期");
  expect(f.sqlite.prepare("SELECT due_at FROM assignments").get()?.due_at).toBe("2098-10-20T12:00:00.000Z");
  const body = { revision: plan.revision, token: plan.confirmation.token, digest: plan.confirmation.digest };
  const replies = await Promise.all([req(`/${plan.id}/confirm`, body), req(`/${plan.id}/confirm`, body)]); expect(replies.some(r => r.ok)).toBe(true);
  expect((await req(`/${plan.id}/confirm`, body)).status).toBe(200);
  expect(f.sqlite.prepare("SELECT due_at FROM assignments").get()?.due_at).toBe("2098-10-23T12:00:00.000Z");
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits WHERE task_id=?").get(plan.id)?.n).toBe(1);
  expect(f.sqlite.prepare("SELECT count(*) n FROM audit_events WHERE json_extract(metadata_json,'$.teacherAiTask')=?").get(plan.id)?.n).toBe(1);
});
it("a changed due date invalidates the previous confirmation and uses the same shared budget", async () => {
  mode = "plan_missing_reschedule"; const first = await create("查询合成工作流作业未交名单，把截止时间改到2098-10-23 20:00");
  const response = await req(`/${first.id}/continue`, { revision: first.revision, params: { dueAt: "2098-10-24T20:00:00+08:00" } }); expect(response.status).toBe(200);
  expect((await req(`/${first.id}/confirm`, { revision: first.revision, token: first.confirmation.token, digest: first.confirmation.digest })).status).toBe(409);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
  const next = (await response.json() as any).plan; expect(next.id).toBe(first.id); expect(next.modelCalls).toBeGreaterThanOrEqual(first.modelCalls);
});
it("denies a non-whitelisted owner before planning and records the denial", async () => {
  expect((await req("", { message: "总结本周考勤并导出考勤表" }, "other-owner")).status).toBe(403); expect(sent).toHaveLength(0);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_events WHERE event='request.denied'").get()?.n).toBe(1);
});
