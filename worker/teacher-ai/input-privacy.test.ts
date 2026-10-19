/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRequest } from "../index";
import { fixture } from "./fixture";
import "./graph";
import { invokeSpecialist } from "./model";
import { assertModelIntent, projectInput } from "./security";

const completion = () => Response.json({ id: "synthetic", choices: [{ index: 0, message: { role: "assistant", content: null, tool_calls: [{ id: "plan", type: "function", function: { name: "propose_operation", arguments: JSON.stringify({ action: "student.create", params: {} }) } }] }, finish_reason: "tool_calls" }], usage: { total_tokens: 20, prompt_tokens: 10, completion_tokens: 10 } });
describe("teacher AI private identity input boundary", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(); f.env.GLM_API_KEY = "synthetic-key"; });
  afterEach(() => { f.sqlite.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  async function request(path: string, body: unknown) {
    return handleRequest(new Request(`https://classdesk.test/api/teacher-ai${path}`, { method: "POST", headers: { Cookie: "classdesk_session=owner", Origin: "https://classdesk.test", "Content-Type": "application/json" }, body: JSON.stringify(body) }), f.env);
  }
  function persisted(includeForms = true) {
    const tables = ["teacher_ai_tasks", ...(includeForms ? ["teacher_ai_forms"] : []), "teacher_ai_audit", "teacher_ai_commits", "teacher_ai_checkpoints", "teacher_ai_writes"];
    return tables.map((table) => JSON.stringify(f.sqlite.prepare(`SELECT * FROM ${table}`).all())).join("") + f.sqlite.prepare("SELECT checkpoint_data,metadata_data FROM teacher_ai_checkpoints").all().map((row) => Buffer.from(String(row.checkpoint_data), "base64").toString() + Buffer.from(String(row.metadata_data), "base64").toString()).join("") + f.sqlite.prepare("SELECT value_data FROM teacher_ai_writes").all().map((row) => Buffer.from(String(row.value_data), "base64").toString()).join("");
  }
  it("admits existing browser instructions after local projection without changing the accepted projection", async () => {
    for (const [message, expected] of [["创建考勤，先补参数再确认", "创建考勤，先补参数再确认"], ["查询2098-10-16到2098-10-16作业与历史台账", "查询2098-10-16到2098-10-16作业与历史台账"], ["给已发布作业改期", "给[私密对象]改期"], ["停用学生", "停用学生"], ["重置学生密码", "重置[私密对象]"]]) {
      const projection = await projectInput(message, f.env.DB);
      expect(projection.text).toBe(expected); expect(() => assertModelIntent(projection.text)).not.toThrow();
    }
  });
  it.each(["添加一名学生叫赵晨", "新增一个学生，叫赵晨", "创建学生账号，名字叫赵晨", "录入两名同学：赵晨、林晓", "新建一位赵晨同学的账号", "不要新增学生，名字叫赵晨", "加一名学生，叫赵晨", "查询今天考勤，再加一名学生，叫赵晨", "查询今天考勤；登记一位学生，叫赵晨", "查询今天考勤，赵晨"])('blocks uncertain identity input before any outbound request or checkpoint: %s', async (message) => {
    const payloads: string[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => { payloads.push(String(init.body)); return completion(); });
    const response = await request("/tasks", { message }); expect(response.status).toBe(201);
    for (const secret of ["赵晨", "林晓"]) expect(JSON.stringify(payloads)).not.toContain(secret);
    const { task } = await response.json() as { task: { id: string; status: string; error: string; modelCalls: number } };
    expect(task.status).toBe("failed"); expect(task.error).toContain("私密表单"); expect(task.modelCalls).toBe(0);
    expect(payloads).toEqual([]);
    for (const secret of ["赵晨", "林晓"]) { expect(persisted()).not.toContain(secret); expect(JSON.stringify(payloads)).not.toContain(secret); }
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_checkpoints").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT count(*) n FROM students").get()?.n).toBe(3);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT event FROM teacher_ai_audit WHERE task_id=?").all(task.id)).toEqual([{ event: "failed" }]);
  });
  it.each(["添加一名学生", "录入一名同学", "新建学生账号"])("routes a public identity-free request to the real planner without rewriting it: %s", async (message) => {
    const payloads: Array<{ messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string } }> }> = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => { payloads.push(JSON.parse(String(init.body))); return completion(); });
    const response = await request("/tasks", { message });
    expect(response.status).toBe(201);
    const { task } = await response.json() as { task: { id: string; status: string; modelCalls: number } };
    expect(task.status).toBe("needs_input"); expect(task.modelCalls).toBe(1);
    expect(JSON.parse(payloads[0].messages.find((m) => m.role === "user")!.content).request).toBe(message);
    expect(payloads[0].tools.map((t) => t.function.name)).toEqual(["propose_operation", "decline_operation"]);
    expect(f.sqlite.prepare("SELECT tool FROM teacher_ai_audit WHERE task_id=? AND event='model_succeeded'").all(task.id)).toEqual([{ tool: "operationPlanner" }]);
    expect(f.sqlite.prepare("SELECT count(*) n FROM students").get()?.n).toBe(3);
  });
  it("rejects arbitrary unmasked tails instead of recognizing selected name spellings", async () => {
    const fetcher = vi.fn(async () => completion()); vi.stubGlobal("fetch", fetcher);
    for (const tail of ["，赵晨", "（赵晨）", "\n赵晨", "，任意未登记文本", "，名字=赵晨", "\u200b赵晨"]) {
      const { task } = await (await request("/tasks", { message: `添加一名学生${tail}` })).json() as { task: { status: string } };
      expect(task.status).toBe("failed");
    }
    expect(fetcher).not.toHaveBeenCalled(); expect(persisted()).not.toContain("赵晨");
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_checkpoints").get()?.n).toBe(0);
  });
  it("keeps a public negated creation request intact for the planner and never prepares it", async () => {
    const payloads: string[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      payloads.push(String(init.body));
      return Response.json({ id: "synthetic", choices: [{ index: 0, message: { role: "assistant", tool_calls: [{ id: "decline", type: "function", function: { name: "decline_operation", arguments: JSON.stringify({ reason: "negated" }) } }] }, finish_reason: "tool_calls" }] });
    });
    const { task } = await (await request("/tasks", { message: "不要添加一名学生" })).json() as { task: { status: string; confirmation?: unknown } };
    expect(task.status).toBe("cancelled"); expect(task.confirmation).toBeUndefined();
    const input = JSON.parse(JSON.parse(payloads[0]).messages.find((m: { role: string }) => m.role === "user").content);
    expect(input.request).toBe("不要添加一名学生");
    expect(f.sqlite.prepare("SELECT count(*) n FROM students").get()?.n).toBe(3);
  });
  it("lets the owner continue a blocked request through the real private form and commit only once", async () => {
    const fetcher = vi.fn(async () => completion()); vi.stubGlobal("fetch", fetcher);
    const { task } = await (await request("/tasks", { message: "新增一个学生，叫赵晨" })).json() as { task: { id: string; status: string } };
    expect(task.status).toBe("failed");
    const params = { name: "赵晨", studentNumber: "20990004", gender: "unspecified", groupNumber: 4, attendanceOrder: 4, isGroupLeader: false, defaultAssignmentExpected: true, examPreparation: false, inCompletionLedger: true, nonSubmissionReason: null, ledgerBlankFrom: null };
    const prepared = await request(`/tasks/${task.id}/prepare`, { action: "student.create", params }); expect(prepared.status).toBe(200);
    const plan = (await prepared.json() as { task: { status: string; revision: number; confirmation: { token: string; digest: string } } }).task;
    expect(plan.status).toBe("awaiting_confirmation");
    expect(f.sqlite.prepare("SELECT count(*) n FROM students").get()?.n).toBe(3);
    expect(f.sqlite.prepare("SELECT form_json FROM teacher_ai_forms WHERE task_id=?").get(task.id)?.form_json).toContain("赵晨");
    const confirmation = { revision: plan.revision, token: plan.confirmation.token, digest: plan.confirmation.digest };
    for (let i = 0; i < 2; i++) expect((await request(`/tasks/${task.id}/confirm`, confirmation)).status).toBe(200);
    expect(f.sqlite.prepare("SELECT count(*) n FROM students").get()?.n).toBe(4);
    expect(f.sqlite.prepare("SELECT display_name FROM accounts WHERE student_number='20990004'").get()?.display_name).toBe("赵晨");
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_audit WHERE task_id=? AND event='committed'").get(task.id)?.n).toBe(1);
    expect(persisted(false)).not.toContain("赵晨"); expect(persisted(false)).not.toContain("20990004");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("also enforces the same boundary in the shared model transport before metering", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const auth = new Request("https://classdesk.test", { headers: { Cookie: "classdesk_session=owner" } });
    f.sqlite.prepare("INSERT INTO teacher_ai_tasks(id,owner_id,status,lease_until,created_at,updated_at) VALUES ('direct','owner','planning','2099-01-01','now','now')").run();
    for (const text of ["创建学生账号，名字叫赵晨", "查询今天考勤，再加一名学生，叫赵晨"]) await expect(invokeSpecialist(f.env, auth, "direct", "owner", "operationPlanner", "synthetic system", { request: text }, [], async () => null)).rejects.toThrow("私密表单");
    expect(fetcher).not.toHaveBeenCalled();
    expect(f.sqlite.prepare("SELECT model_calls FROM teacher_ai_tasks WHERE id='direct'").get()?.model_calls).toBe(0);
    expect(persisted()).not.toContain("赵晨");
  });
});
