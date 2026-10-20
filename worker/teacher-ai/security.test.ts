/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRequest } from "../index";
import { fixture } from "./fixture";

type Task = { id: string; status: string; revision: number; confirmation: { token: string; digest: string }; error?: string };
describe("teacher AI confirmation and failure invariants on real SQLite", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(); });
  afterEach(() => { f.sqlite.close(); vi.restoreAllMocks(); });
  async function request(path: string, method = "GET", body?: unknown, actor = "owner", origin = "https://classdesk.test") {
    return handleRequest(new Request(`https://classdesk.test/api/teacher-ai${path}`, { method, headers: { Cookie: `classdesk_session=${actor}`, Origin: origin, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }), f.env);
  }
  const params = { date: "2098-10-16", period: "morning", mode: "manual" };
  async function create(action = "attendance.create", p: unknown = params) { const response = await request("/tasks", "POST", { action, params: p }); expect(response.status).toBe(201); return (await response.json() as { task: Task }).task; }
  const confirmation = (t: Task) => ({ revision: t.revision, token: t.confirmation.token, digest: t.confirmation.digest });
  function count(table = "attendance_sessions") { return Number(f.sqlite.prepare(`SELECT count(*) n FROM ${table}`).get()!.n); }
  it("rejects cross-account reads/edits/confirms/cancels as well as forged origin", async () => {
    const task = await create();
    for (const actor of ["teacher", "account-2", "other-owner", "classdesk-preview"]) {
      for (const [path, method, body] of [[`/tasks/${task.id}`, "GET", undefined], [`/tasks/${task.id}/confirm`, "POST", confirmation(task)], [`/tasks/${task.id}/cancel`, "POST", {}], [`/tasks/${task.id}/prepare`, "POST", { action: "attendance.create", params }]] as const) expect((await request(path, method, body, actor)).status).toBe(403);
    }
    expect((await request(`/tasks/${task.id}/confirm`, "POST", confirmation(task), "owner", "https://attacker.test")).status).toBe(403);
    expect(count()).toBe(0);
  });
  it("rejects tampered token, digest, revision, extra fields, expiry and edited params", async () => {
    const task = await create();
    const original = confirmation(task);
    for (const patch of [{ token: "forged" }, { digest: "forged" }, { revision: 999 }, { params: { ...params, date: "2098-10-17" } }]) expect((await request(`/tasks/${task.id}/confirm`, "POST", { ...original, ...patch })).status).toBe(409);
    f.sqlite.prepare("UPDATE teacher_ai_tasks SET confirmation_expires='2000-01-01' WHERE id=?").run(task.id);
    expect((await request(`/tasks/${task.id}/confirm`, "POST", original)).status).toBe(410);
    const revised = await (await request(`/tasks/${task.id}/prepare`, "POST", { action: "attendance.create", params: { ...params, period: "afternoon" } })).json() as { task: Task };
    expect(revised.task.revision).toBe(task.revision + 1);
    expect((await request(`/tasks/${task.id}/confirm`, "POST", original)).status).toBe(409);
    expect(count()).toBe(0);
    await request(`/tasks/${task.id}/confirm`, "POST", confirmation(revised.task));
    expect(f.sqlite.prepare("SELECT period FROM attendance_sessions").get()!.period).toBe("afternoon");
  });
  it("requires a new confirmation after a target changes and supports cancellation without a business write", async () => {
    const task = await create("student.disable", { studentId: "student-1" });
    f.sqlite.prepare("UPDATE accounts SET display_name='合成改名' WHERE id='account-1'").run();
    expect((await request(`/tasks/${task.id}/confirm`, "POST", confirmation(task))).status).toBe(409);
    await request(`/tasks/${task.id}/cancel`, "POST", {});
    expect((await request(`/tasks/${task.id}/confirm`, "POST", confirmation(task))).status).toBe(409);
    expect(f.sqlite.prepare("SELECT is_active FROM accounts WHERE id='account-1'").get()!.is_active).toBe(1);
    expect(count("teacher_ai_commits")).toBe(0);
  });
  it("restores multi-round missing parameters without writing business records", async () => {
    let task = await create("attendance.create", {});
    expect(task.status).toBe("needs_input");
    for (const p of [{ date: params.date }, { date: params.date, period: params.period }, params]) {
      const response = await request(`/tasks/${task.id}/prepare`, "POST", { action: "attendance.create", params: p });
      expect(response.status).toBe(200); task = (await response.json() as { task: Task }).task;
      expect(count()).toBe(0);
      const restored = (await (await request(`/tasks/${task.id}`)).json() as { task: Task }).task;
      expect(restored.status).toBe(task.status); expect(restored.revision).toBe(task.revision);
    }
    expect(task.status).toBe("awaiting_confirmation");
    await request(`/tasks/${task.id}/confirm`, "POST", confirmation(task));
    expect(count()).toBe(1);
  });
  it("atomically rejects a target changing between validation and the actual business transaction", async () => {
    const task = await create("student.disable", { studentId: "student-1" });
    const batch = f.env.DB.batch.bind(f.env.DB);
    let once = true;
    f.env.DB.batch = async (statements) => {
      if (once && f.sqlite.prepare("SELECT status FROM teacher_ai_tasks WHERE id=?").get(task.id)?.status === "executing") {
        once = false;
        f.sqlite.prepare("UPDATE accounts SET display_name='事务前合成变化' WHERE id='account-1'").run();
      }
      return batch(statements);
    };
    const result = await (await request(`/tasks/${task.id}/confirm`, "POST", confirmation(task))).json() as { task: Task };
    expect(result.task.status).toBe("failed");
    expect(f.sqlite.prepare("SELECT is_active FROM accounts WHERE id='account-1'").get()!.is_active).toBe(1);
    expect(count("teacher_ai_commits")).toBe(0);
    expect(f.sqlite.prepare("SELECT count(*) n FROM audit_events WHERE action='student.disable'").get()!.n).toBe(0);
  });
  it("rechecks authorization in the transaction after a session is revoked", async () => {
    const task = await create();
    const batch = f.env.DB.batch.bind(f.env.DB);
    let once = true;
    f.env.DB.batch = async (statements) => {
      if (once && f.sqlite.prepare("SELECT status FROM teacher_ai_tasks WHERE id=?").get(task.id)?.status === "executing") { once = false; f.sqlite.prepare("UPDATE sessions SET revoked_at='2000-01-01' WHERE id='owner'").run(); }
      return batch(statements);
    };
    await request(`/tasks/${task.id}/confirm`, "POST", confirmation(task));
    expect(count()).toBe(0); expect(count("teacher_ai_commits")).toBe(0);
  });
  it("recovers an interrupted executor as uncertain, then issues a new confirmation before safe retry", async () => {
    const task = await create();
    f.sqlite.prepare("UPDATE teacher_ai_tasks SET status='executing',lease_until='2000-01-01',attempt='abandoned' WHERE id=?").run(task.id);
    const restored = await (await request(`/tasks/${task.id}`)).json() as { task: Task };
    expect(restored.task.status).toBe("uncertain");
    expect((await request(`/tasks/${task.id}/confirm`, "POST", confirmation(task))).status).toBe(409);
    const prepared = await (await request(`/tasks/${task.id}/prepare`, "POST", { action: "attendance.create", params })).json() as { task: Task };
    await request(`/tasks/${task.id}/confirm`, "POST", confirmation(prepared.task));
    expect(count()).toBe(1); expect(count("teacher_ai_commits")).toBe(1);
  });
  it("returns the committed receipt when the business transaction succeeds but its response is lost", async () => {
    const task = await create();
    const batch = f.env.DB.batch.bind(f.env.DB);
    f.env.DB.batch = async <T>(statements: D1PreparedStatement[]) => {
      const results = await batch<T>(statements);
      if (f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()!.n === 1) throw new Error("synthetic connection lost after commit");
      return results;
    };
    const result = await (await request(`/tasks/${task.id}/confirm`, "POST", confirmation(task))).json() as { task: Task };
    expect(result.task.status).toBe("succeeded");
    await request(`/tasks/${task.id}/confirm`, "POST", confirmation(task));
    expect(count()).toBe(1); expect(count("teacher_ai_commits")).toBe(1);
  });
  it("enforces active execution bounds without daily quotas, and rejects unknown capabilities", async () => {
    const task = await create();
    f.sqlite.prepare("UPDATE teacher_ai_tasks SET active_ms=120000 WHERE id=?").run(task.id);
    expect((await request(`/tasks/${task.id}/confirm`, "POST", confirmation(task))).status).toBe(409);
    const next = await create("student.disable", {});
    expect(next.status).toBe("needs_input");
    const invalid = await create("student.delete", { studentId: "student-1" });
    expect(invalid.status).toBe("failed");
    expect(count("students")).toBe(3); expect(count("teacher_ai_commits")).toBe(0);
  });
  it("serializes concurrent revisions so only one private form can match the winning confirmation", async () => {
    const task = await create("student.create", {});
    const base = { gender: "unspecified", groupNumber: 1, attendanceOrder: 8, isGroupLeader: false, defaultAssignmentExpected: true, examPreparation: false, inCompletionLedger: false, nonSubmissionReason: null };
    const responses = await Promise.all(["合成甲", "合成乙"].map((name, i) => request(`/tasks/${task.id}/prepare`, "POST", { action: "student.create", params: { ...base, name, studentNumber: `2099990${i}` } })));
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const restored = await (await request(`/tasks/${task.id}`)).json() as { task: Task };
    await request(`/tasks/${task.id}/confirm`, "POST", confirmation(restored.task));
    expect(count("students")).toBe(4);
    const row = f.sqlite.prepare("SELECT params_json FROM teacher_ai_tasks WHERE id=?").get(task.id)!;
    expect(String(row.params_json)).not.toContain("合成"); expect(String(row.params_json)).not.toContain("209999");
  });
  it("binds stored tasks to their original owner even if the configured owner changes", async () => {
    const task=await create(); f.env.TEACHER_AI_OWNER_ID='other-owner';
    expect((await request('/capability','GET',undefined,'other-owner')).status).toBe(200);
    expect((await request(`/tasks/${task.id}`,'GET',undefined,'other-owner')).status).toBe(404);
    expect((await request(`/tasks/${task.id}/confirm`,'POST',confirmation(task),'other-owner')).status).toBe(404);
    expect(count()).toBe(0);
  });
});
