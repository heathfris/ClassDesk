/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleRequest } from "../index";
import { fixture } from "./fixture";
import { hashSessionToken } from "../auth/session";

describe("daily task isolation and legacy failure tracing", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(); });
  afterEach(() => f.sqlite.close());
  const req = (path: string, body?: unknown, token = "owner") => handleRequest(new Request(`https://classdesk.test/api/teacher-ai${path}`, { method: body === undefined ? "GET" : "POST", headers: { Cookie: `classdesk_session=${token}`, Origin: "https://classdesk.test", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), f.env);
  async function linkedTask() {
    const { conversation } = await (await req("/daily/conversations", {})).json() as any;
    f.sqlite.prepare("INSERT INTO teacher_ai_tasks(id,owner_id,status,action,created_at,updated_at) VALUES ('linked','owner','needs_input','query','now','now')").run();
    f.sqlite.prepare("INSERT INTO teacher_ai_daily_steps(id,conversation_id,task_id,revision,tool,status,created_at,updated_at) VALUES ('step',?,'linked',0,'attendance_details','needs_input','now','now')").run(conversation.id);
    return conversation;
  }
  it("does not expose a new conversation task through a different owner login session", async () => {
    await linkedTask();
    f.sqlite.prepare("INSERT INTO sessions(id,account_id,token_hash,expires_at,last_seen_at) VALUES ('second','owner',?,'2099-01-01',?)").run(await hashSessionToken("second"), new Date().toISOString());
    expect((await req("/tasks/linked", undefined, "second")).status).toBe(403);
  });
  it("cannot convert a daily read step into a legacy write plan", async () => {
    await linkedTask();
    expect((await req("/tasks/linked/prepare", { action: "attendance.create", params: { date: "2098-10-22", period: "morning", mode: "manual" } })).status).toBe(409);
    expect(f.sqlite.prepare("SELECT status,action FROM teacher_ai_tasks WHERE id='linked'").get()).toMatchObject({ status: "needs_input", action: "query" });
    expect(f.sqlite.prepare("SELECT count(*) n FROM attendance_sessions").get()?.n).toBe(0);
  });
  it("records invalid legacy tools and parameter failures in the durable timeline", async () => {
    for (const action of ["arbitrary_sql", "attendance.create"]) {
      const response = await req("/tasks", { action, params: {} });
      const { task } = await response.json() as any; expect(task.status).toBe(action === "attendance.create" ? "needs_input" : "failed");
      if (task.status === "failed") expect(f.sqlite.prepare("SELECT error_code,status FROM teacher_ai_events WHERE task_id=? AND event='task.failed'").get(task.id)).toMatchObject({ status: "failed", error_code: "http_400" });
    }
  });
  it("recovers an expired durable parameter-resume claim without leaving a permanent planning step", async () => {
    const c = await linkedTask();
    f.sqlite.exec("UPDATE teacher_ai_tasks SET status='planning',attempt='interrupted-resume',lease_until='2000-01-01',active_ms=20 WHERE id='linked'; UPDATE teacher_ai_daily_steps SET status='planning' WHERE id='step'");
    const response = await req(`/daily/conversations/${c.id}`); expect(response.status).toBe(200);
    expect(f.sqlite.prepare("SELECT status,lease_until FROM teacher_ai_tasks WHERE id='linked'").get()).toMatchObject({ status: "failed", lease_until: null });
    expect(f.sqlite.prepare("SELECT status FROM teacher_ai_daily_steps WHERE id='step'").get()?.status).toBe("failed");
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
  });
  it("recovers a committed write after post-commit metering fails and links the business receipt", async () => {
    const { task } = await (await req("/tasks", { action: "attendance.create", params: { date: "2098-10-22", period: "morning", mode: "manual" } })).json() as any;
    f.sqlite.exec("CREATE TRIGGER fail_postcommit_meter BEFORE UPDATE OF active_ms ON teacher_ai_tasks WHEN EXISTS(SELECT 1 FROM teacher_ai_commits WHERE task_id=NEW.id) BEGIN SELECT RAISE(ABORT,'synthetic meter failure'); END;");
    const response = await req(`/tasks/${task.id}/confirm`, { revision: task.revision, token: task.confirmation.token, digest: task.confirmation.digest }); expect(response.status).toBe(500);
    const restored = await (await req(`/tasks/${task.id}`)).json() as any; expect(restored.task.status).toBe("succeeded");
    expect(f.sqlite.prepare("SELECT count(*) n FROM attendance_sessions").get()?.n).toBe(1);
    const success = f.sqlite.prepare("SELECT receipt_id,business_audit_id,session_id,confirmation_revision,changes_json FROM teacher_ai_events WHERE event='execution.succeeded' AND task_id=?").get(task.id);
    expect(success).toMatchObject({ receipt_id: task.id, session_id: "owner", confirmation_revision: task.revision }); expect(success?.business_audit_id).toBeTruthy();
    expect(f.sqlite.prepare("SELECT metadata_json FROM audit_events WHERE id=?").get(String(success?.business_audit_id))?.metadata_json).toBe(JSON.stringify({ teacherAiTask: task.id }));
    expect((await req(`/tasks/${task.id}/confirm`, { revision: task.revision, token: task.confirmation.token, digest: task.confirmation.digest })).status).toBe(200);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits WHERE task_id=?").get(task.id)?.n).toBe(1);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_events WHERE event='execution.succeeded' AND task_id=?").get(task.id)?.n).toBe(1);
  });
});
