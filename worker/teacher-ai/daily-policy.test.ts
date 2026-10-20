/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleRequest } from "../index";
import { fixture } from "./fixture";
import { hashSessionToken } from "../auth/session";

describe("daily assistant authorization and atomic event foundation", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(); });
  afterEach(() => f.sqlite.close());
  const req = (path: string, body?: unknown, token = "owner") => handleRequest(new Request(`https://classdesk.test/api/teacher-ai${path}`, { method: body === undefined ? "GET" : "POST", headers: { Cookie: `classdesk_session=${token}`, Origin: "https://classdesk.test", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), f.env);
  async function conversation() { const response = await req("/daily/conversations", {}); expect(response.status).toBe(201); return (await response.json() as { conversation: { id: string; revision: number } }).conversation; }
  it("creates a session-bound conversation and publishes static tool policies", async () => {
    const c = await conversation(); expect(c.revision).toBe(0);
    const response = await req("/daily/tools"); expect(response.status).toBe(200);
    const { tools } = await response.json() as { tools: Array<{ name: string; access: string; confirmation: boolean }> };
    expect(tools.find((tool) => tool.name === "attendance_details")).toMatchObject({ access: "read", confirmation: false });
    expect(tools.find((tool) => tool.name === "attendance_excel")).toMatchObject({ access: "export", confirmation: false });
    expect(tools.some((tool) => /sql|shell|message|delete/.test(tool.name))).toBe(false);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_events WHERE conversation_id=? AND event='conversation.created'").get(c.id)?.n).toBe(1);
  });
  it.each(["other-owner", "teacher", "account-1", "account-2", "classdesk-preview"])("rejects and records non-whitelisted identity: %s", async (token) => {
    expect((await req("/daily/conversations", {}, token)).status).toBe(403);
    const events = f.sqlite.prepare("SELECT verdict,policy_version,params_json FROM teacher_ai_events WHERE event='request.denied'").all();
    expect(events).toHaveLength(1); expect(events[0].verdict).toBe("denied"); expect(events[0].policy_version).toBe("daily-v1");
    expect(events[0].params_json).toBe("{}");
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_tasks").get()?.n).toBe(0);
  });
  it("records an expired-session rejection without a task or raw credential", async () => {
    f.sqlite.prepare("UPDATE sessions SET expires_at='2000-01-01' WHERE id='owner'").run();
    expect((await req("/daily/conversations", {})).status).toBe(401);
    const event = f.sqlite.prepare("SELECT * FROM teacher_ai_events WHERE event='request.denied'").get();
    expect(event?.task_id).toBeNull(); expect(event?.actor_id).toBeNull(); expect(JSON.stringify(event)).not.toContain("classdesk_session");
  });
  it("rechecks revocation and denies a different login session for the same owner", async () => {
    const c = await conversation();
    f.sqlite.prepare("INSERT INTO sessions(id,account_id,token_hash,expires_at,last_seen_at) VALUES ('second','owner',?,'2099-01-01',?)").run(await hashSessionToken("second"), new Date().toISOString());
    expect((await req(`/daily/conversations/${c.id}`, undefined, "second")).status).toBe(403);
    f.sqlite.prepare("UPDATE sessions SET revoked_at='2026-01-01' WHERE id='owner'").run();
    expect((await req(`/daily/conversations/${c.id}`)).status).toBe(401);
  });
  it("does not accept a guessed conversation or model-supplied authority", async () => {
    expect((await req("/daily/conversations/unknown")).status).toBe(404);
    const c = await conversation();
    expect((await req(`/daily/conversations/${c.id}/turns`, { message: "查询今天考勤", revision: c.revision, permission: "owner", tool: "arbitrary_sql" })).status).toBe(400);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_tasks").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_events WHERE verdict='denied'").get()?.n).toBeGreaterThan(0);
  });
  it("paginates only this owner timeline and refuses a foreign task filter", async () => {
    await conversation(); await conversation();
    f.sqlite.prepare("INSERT INTO teacher_ai_tasks(id,owner_id,status,created_at,updated_at) VALUES ('foreign','other-owner','failed','now','now')").run();
    expect((await req("/daily/events?task=foreign")).status).toBe(404);
    const first = await (await req("/daily/events?limit=2")).json() as { events: Array<{ id: string; actorId: string }>; nextCursor: string };
    expect(first.events).toHaveLength(2); expect(first.events.every((event) => event.actorId === "owner")).toBe(true);
    const second = await (await req(`/daily/events?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`)).json() as { events: Array<{ id: string }> };
    expect(second.events.every((event) => !first.events.some((before) => before.id === event.id))).toBe(true);
  });
  it("binds new confirmations to their login session and logs the rejection", async () => {
    const response = await req("/tasks", { action: "attendance.create", params: { date: "2098-10-22", period: "morning", mode: "manual" } });
    const { task } = await response.json() as { task: { id: string; revision: number; confirmation: { token: string; digest: string } } };
    f.sqlite.prepare("INSERT INTO sessions(id,account_id,token_hash,expires_at,last_seen_at) VALUES ('second','owner',?,'2099-01-01',?)").run(await hashSessionToken("second"), new Date().toISOString());
    expect((await req(`/tasks/${task.id}/confirm`, { revision: task.revision, token: task.confirmation.token, digest: task.confirmation.digest }, "second")).status).toBe(403);
    expect(f.sqlite.prepare("SELECT count(*) n FROM attendance_sessions").get()?.n).toBe(0);
  });
  it("filters timeline calendar dates in Shanghai and rejects impossible dates", async () => {
    await conversation();
    const insert = f.sqlite.prepare("INSERT INTO teacher_ai_events(id,occurred_at,request_id,actor_id,event,status,policy_version,verdict) VALUES (?,?,?,'owner','synthetic.time','succeeded','daily-v1','allowed')");
    insert.run("edge-before", "2098-10-15T15:59:59.999Z", "one");
    insert.run("edge-start", "2098-10-15T16:00:00.000Z", "two");
    insert.run("edge-end", "2098-10-16T15:59:59.999Z", "three");
    insert.run("edge-after", "2098-10-16T16:00:00.000Z", "four");
    const response = await req("/daily/events?from=2098-10-16&to=2098-10-16");
    expect(response.status).toBe(200);
    expect((await response.json() as any).events.map((e: any) => e.id).sort()).toEqual(["edge-end", "edge-start"]);
    expect((await req("/daily/events?from=2098-02-30")).status).toBe(400);
  });
  it("rolls back business, legacy audit and commit receipt when the new success event fails", async () => {
    const { task } = await (await req("/tasks", { action: "attendance.create", params: { date: "2098-10-22", period: "morning", mode: "manual" } })).json() as { task: { id: string; revision: number; confirmation: { token: string; digest: string } } };
    f.sqlite.exec("CREATE TRIGGER deny_daily_success BEFORE INSERT ON teacher_ai_events WHEN NEW.event='execution.succeeded' BEGIN SELECT RAISE(ABORT,'synthetic event failure'); END;");
    await req(`/tasks/${task.id}/confirm`, { revision: task.revision, token: task.confirmation.token, digest: task.confirmation.digest });
    expect(f.sqlite.prepare("SELECT count(*) n FROM attendance_sessions").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_audit WHERE event='committed'").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT status FROM teacher_ai_tasks WHERE id=?").get(task.id)?.status).toBe("failed");
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_events WHERE event='confirmation.accepted' AND task_id=?").get(task.id)?.n).toBe(1);
  });
});
