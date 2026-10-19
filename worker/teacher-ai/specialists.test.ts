/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRequest } from "../index";
import { fixture } from "./fixture";
import "./graph";

type Call = { messages: Array<{ role: string; content: string }>; tools: Array<{ function: { name: string } }> };
type Task = { id: string; status: string; action: string; result?: { summary: string; basis: string; limitations: string[]; assignments: Array<{ expected: number }> }; params: Record<string, unknown>; confirmation?: { token: string; digest: string }; revision: number; modelCalls: number };
function completion(name: string, args: unknown) {
  return Response.json({ id: "synthetic", choices: [{ index: 0, message: { role: "assistant", content: null, tool_calls: [{ id: crypto.randomUUID(), type: "function", function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } });
}

describe("teacher AI professional roles use actual query evidence", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(); f.env.GLM_API_KEY = "synthetic-key"; });
  afterEach(() => { f.sqlite.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  async function request(path: string, body?: unknown) {
    return handleRequest(new Request(`https://classdesk.test/api/teacher-ai${path}`, { method: body ? "POST" : "GET", headers: { Cookie: "classdesk_session=owner", Origin: "https://classdesk.test", "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }), f.env);
  }
  async function start(message: string) {
    const response = await request("/tasks", { message }); expect(response.status).toBe(201);
    return (await response.json() as { task: Task }).task;
  }
  function seed() {
    f.sqlite.prepare("INSERT INTO assignments(id,title,assigned_on,kind,due_at,status,export_sequence,published_at,created_by_account_id,updated_by_account_id) VALUES ('fact-task','合成分析作业','2098-10-16','作业','2098-10-20T10:00:00.000Z','published',1,'2026-10-16T00:00:00.000Z','owner','owner')").run();
    for (const i of [1, 2]) f.sqlite.prepare("INSERT INTO assignment_targets(assignment_id,student_id,student_name_snapshot,group_number_snapshot,is_expected) VALUES ('fact-task',?,?,?,1)").run(`student-${i}`, "合成同名", i);
  }
  function analyst(call: Call) {
    const input = JSON.parse(call.messages.find((m) => m.role === "user")!.content);
    const expected = input.data.assignments.reduce((n: number, a: { expected: number }) => n + a.expected, 0);
    return completion("report_analysis", { answer: `按任务快照应交${expected}份；当前没有真实提交，不能用导入台账推断提交文件。`, basis: "任务应交名单快照与现存真实提交分列，历史台账只表示历史标记。", evidence: ["assignments", "historicalLedger"], limitations: ["考勤区间无记录，不能据此推断全员缺勤。"] });
  }
  it("gives the analyst real query results, persists its answer and keeps both specialist contexts separate", async () => {
    seed(); const calls: Call[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => { const c = JSON.parse(String(init.body)) as Call; calls.push(c); return analyst(c); });
    const task = await start("分析2098-10-16到2098-10-16作业，能否用台账判断真实提交？");
    expect(task.status).toBe("succeeded"); expect(task.modelCalls).toBe(1);
    expect(task.result?.summary).toContain("应交2份"); expect(task.result?.basis).toContain("名单快照");
    expect(task.result?.limitations).toContain("考勤区间无记录，不能据此推断全员缺勤。");
    const tools = calls[0].tools.map((t) => t.function.name);
    expect(tools).toContain("query_records"); expect(tools).toContain("report_analysis"); expect(tools).not.toContain("propose_operation");
    expect(JSON.stringify(calls)).not.toContain("合成同名"); expect(JSON.stringify(calls)).not.toContain("20990001");
    expect(f.sqlite.prepare("SELECT DISTINCT tool FROM teacher_ai_audit WHERE event='model_succeeded'").all()).toEqual([{ tool: "queryAnalyst" }]);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
    const restored = (await (await request(`/tasks/${task.id}`)).json() as { task: Task }).task;
    expect(restored.result).toEqual(task.result);
  });
  it("changes the generated analysis when real snapshot data changes", async () => {
    seed(); vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => analyst(JSON.parse(String(init.body))));
    expect((await start("分析2098-10-16到2098-10-16作业")).result?.summary).toContain("应交2份");
    f.sqlite.prepare("UPDATE assignment_targets SET is_expected=0 WHERE student_id='student-2'").run();
    expect((await start("分析2098-10-16到2098-10-16作业")).result?.summary).toContain("应交1份");
  });
  it("preserves relative-day quantities in the actual model context and queried ranges", async () => {
    const inputs: Array<{ request: string; data: { from: string; to: string } }> = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      const c = JSON.parse(String(init.body)) as Call; const input = JSON.parse(c.messages.find((m) => m.role === "user")!.content); inputs.push(input);
      return completion("report_analysis", { answer: "该区间没有考勤记录，无法推断出勤情况。", basis: "按考勤日期查询。", evidence: ["attendance"], limitations: ["缺少该区间记录。"] });
    });
    for (const days of [3, 7]) expect((await start(`查询最近${days}天的考勤`)).status).toBe("succeeded");
    expect(inputs[0].request).toContain("最近3天"); expect(inputs[1].request).toContain("最近7天");
    expect(inputs[0].data.to).toBe(inputs[1].data.to); expect(Date.parse(inputs[0].data.from) - Date.parse(inputs[1].data.from)).toBe(4 * 86400000);
  });
  it("routes a negated publication to a non-executing planner response with no confirmation", async () => {
    const calls: Call[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => { const c = JSON.parse(String(init.body)) as Call; calls.push(c); return completion("decline_operation", { reason: "negated" }); });
    const task = await start("不要发布作业");
    expect(task.status).toBe("cancelled"); expect(task.confirmation).toBeUndefined();
    expect(calls[0].tools.map((t) => t.function.name)).toContain("propose_operation");
    expect(calls[0].tools.map((t) => t.function.name)).not.toContain("query_records");
    expect(JSON.parse(calls[0].messages.find((m) => m.role === "user")!.content).request).toBe("不要发布作业");
    expect(f.sqlite.prepare("SELECT count(*) n FROM assignments").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT DISTINCT tool FROM teacher_ai_audit WHERE event='model_succeeded'").all()).toEqual([{ tool: "operationPlanner" }]);
  });
  it("only hands analysis to planning when the user explicitly requests both, and still requires confirmation", async () => {
    seed(); const calls: Call[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      const c = JSON.parse(String(init.body)) as Call; calls.push(c);
      if (c.tools.some((t) => t.function.name === "report_analysis")) return analyst(c);
      const input = JSON.parse(c.messages.find((m) => m.role === "user")!.content);
      expect(input.analysis.summary).toContain("应交2份");
      return completion("propose_operation", { action: "attendance.create", params: { date: "2098-10-17", period: "morning", mode: "manual" } });
    });
    const task = await start("先分析2098-10-16到2098-10-16作业，再创建2098-10-17上午手动考勤");
    expect(task.status).toBe("awaiting_confirmation"); expect(task.modelCalls).toBe(2); expect(calls).toHaveLength(2);
    expect(calls[0].messages[0].content).not.toBe(calls[1].messages[0].content);
    expect(f.sqlite.prepare("SELECT count(*) n FROM attendance_sessions").get()?.n).toBe(0);
    const confirmation = { revision: task.revision, token: task.confirmation!.token, digest: task.confirmation!.digest };
    for (let i = 0; i < 3; i++) expect((await request(`/tasks/${task.id}/confirm`, confirmation)).status).toBe(200);
    expect(f.sqlite.prepare("SELECT count(*) n FROM attendance_sessions").get()?.n).toBe(1);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_audit WHERE task_id=? AND event='committed'").get(task.id)?.n).toBe(1);
    expect(f.sqlite.prepare("SELECT DISTINCT tool FROM teacher_ai_audit WHERE task_id=? AND event='model_succeeded' ORDER BY tool").all(task.id)).toEqual([{ tool: "operationPlanner" }, { tool: "queryAnalyst" }]);
  });
  it("continues evidence-based analysis after a persisted date card is completed", async () => {
    seed(); const calls: Call[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      const c = JSON.parse(String(init.body)) as Call; calls.push(c);
      const input=JSON.parse(c.messages.find(m=>m.role==='user')!.content);
      return input.data ? analyst(c) : completion('request_query_details',{});
    });
    const task=await start('分析作业真实提交和历史台账的区别');
    expect(task.status).toBe('needs_input');
    const response=await request(`/tasks/${task.id}/prepare`,{action:'query',params:{from:'2098-10-16',to:'2098-10-16'}});
    expect(response.status).toBe(200);
    const completed=(await response.json() as {task:Task}).task;
    expect(completed.status).toBe('succeeded');expect(completed.result?.summary).toContain('应交2份');
    expect(calls).toHaveLength(2);expect(completed.modelCalls).toBe(2);
    expect(f.sqlite.prepare('SELECT count(*) n FROM teacher_ai_commits').get()?.n).toBe(0);
  });
  it("runs an actual read tool before analyzing when the model resolves the range", async () => {
    seed(); const calls: Call[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      const c = JSON.parse(String(init.body)) as Call; calls.push(c);
      const input = JSON.parse(c.messages.find((m) => m.role === "user")!.content);
      return input.data ? analyst(c) : completion("query_records", { from: "2098-10-16", to: "2098-10-16" });
    });
    const task = await start("分析已有作业，并解释真实提交口径");
    expect(task.status).toBe("succeeded"); expect(task.modelCalls).toBe(2);
    expect(task.result?.summary).toContain("应交2份");
    expect(JSON.parse(calls[0].messages[1].content).data).toBeUndefined();
    expect(JSON.parse(calls[1].messages[1].content).data.assignments[0].expected).toBe(2);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_audit WHERE event='model_succeeded' AND tool='queryAnalyst'").get()?.n).toBe(2);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
  });
  it("rejects tools belonging to the other specialist instead of silently dispatching them", async () => {
    for (const [message, name, args] of [
      ["分析最近3天作业", "propose_operation", { action: "student.disable", params: {} }],
      ["创建考勤", "query_records", { from: "2098-10-16", to: "2098-10-16" }],
    ] as const) {
      vi.stubGlobal("fetch", async () => completion(name, args));
      const task = await start(message);
      expect(task.status).toBe("failed"); expect(task.confirmation).toBeUndefined();
      expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_audit WHERE task_id=? AND event='model_failed'").get(task.id)?.n).toBe(1);
    }
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT count(*) n FROM attendance_sessions").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT count(*) n FROM accounts WHERE role='student' AND is_active=1").get()?.n).toBe(3);
  });
  it("excludes private identity slots from both transport and persisted checkpoints", async () => {
    const calls: Call[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      const c = JSON.parse(String(init.body)) as Call; calls.push(c);
      return completion("propose_operation", { action: "student.create", params: {} });
    });
    const task = await start("新增学生陌生甲；姓名：私密乙，学号：20990099，API Key=synthetic-secret-999");
    expect(task.status).toBe("needs_input");
    const persisted = f.sqlite.prepare("SELECT checkpoint_data,metadata_data FROM teacher_ai_checkpoints WHERE thread_id=?").all(task.id)
      .map((r) => Buffer.from(String(r.checkpoint_data), "base64").toString() + Buffer.from(String(r.metadata_data), "base64").toString()).join("");
    for (const secret of ["陌生甲", "私密乙", "20990099", "synthetic-secret-999"]) {
      expect(JSON.stringify(calls)).not.toContain(secret); expect(persisted).not.toContain(secret);
    }
    expect(f.sqlite.prepare("SELECT count(*) n FROM students").get()?.n).toBe(3);
  });
  it("keeps operation dates out of the analyst range in explicit workflows", async () => {
    const ranges: Array<{ from: string; to: string }> = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      const c = JSON.parse(String(init.body)) as Call;
      const input = JSON.parse(c.messages.find((m) => m.role === "user")!.content);
      if (c.tools.some((t) => t.function.name === "report_analysis")) {
        ranges.push({ from: input.data.from, to: input.data.to });
        expect(input.request).not.toContain("2098-10-18");
        return analyst(c);
      }
      expect(input.request).not.toContain("先分析");
      expect(input.request).toContain("2098-10-18");
      return completion("propose_operation", { action: input.request.includes("截止") ? "assignment.reschedule" : "attendance.create", params: {} });
    });
    for (const [query, operation] of [["最近3天的考勤", "创建2098-10-18上午手动考勤"], ["2098-10-16作业", "创建2098-10-18上午手动考勤"], ["最近3天的考勤", "把作业截止时间延后到2098-10-18"]]) {
      expect((await start(`先分析${query}，再${operation}`)).status).toBe("needs_input");
    }
    expect(Date.parse(ranges[0].to) - Date.parse(ranges[0].from)).toBe(2 * 86400000);
    expect(ranges[1]).toEqual({ from: "2098-10-16", to: "2098-10-16" });
    expect(Date.parse(ranges[2].to) - Date.parse(ranges[2].from)).toBe(2 * 86400000);
    expect(f.sqlite.prepare("SELECT count(*) n FROM attendance_sessions").get()?.n).toBe(0);
  });
  it("keeps a resumed query's lease until its model finishes and rejects concurrent edits", async () => {
    seed(); let calls = 0; let entered!: () => void; let release!: () => void;
    const begun = new Promise<void>((resolve) => { entered = resolve; });
    const finish = new Promise<void>((resolve) => { release = resolve; });
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      calls++;
      if (calls === 1) return completion("request_query_details", {});
      entered(); await finish;
      return analyst(JSON.parse(String(init.body)));
    });
    const task = await start("分析作业真实提交口径"); expect(task.status).toBe("needs_input");
    const pending = request(`/tasks/${task.id}/prepare`, { action: "query", params: { from: "2098-10-16", to: "2098-10-16" } });
    await begun;
    try {
      expect((await request(`/tasks/${task.id}/prepare`, { action: "query", params: { from: "2098-10-17", to: "2098-10-17" } })).status).toBe(409);
      expect((await request("/tasks", { action: "attendance.create", params: {} })).status).toBe(409);
      expect(f.sqlite.prepare("SELECT status,lease_until FROM teacher_ai_tasks WHERE id=?").get(task.id)).toMatchObject({ status: "planning", lease_until: expect.any(String) });
    } finally { release(); }
    const response = await pending; expect(response.status).toBe(200);
    const final = (await response.json() as { task: Task }).task;
    expect(final.status).toBe("succeeded"); expect(final.params.from).toBe("2098-10-16");
    expect(final.result?.summary).toContain("应交2份"); expect(final.modelCalls).toBe(2);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
  });
});
