import { afterEach, describe, expect, it, vi } from "vitest";
import { handleFeedbackRoute } from "./routes";
import { testDatabase } from "./test-db";

vi.mock("../auth/current-user", () => ({ getCurrentAccount: vi.fn(async () => ({ id: "synthetic-1", role: "student", identifier: "2099000123", displayName: "学生甲", groupNumber: 1 })) }));
const fixtures: ReturnType<typeof testDatabase>[] = [];
afterEach(() => { for (const fixture of fixtures.splice(0)) fixture.close(); });

function setup(enabled: boolean, mailFails = false) {
  const fixture = testDatabase(); fixtures.push(fixture);
  // Keep only the feedback audit's local columns; no real account data.
  fixture.sqlite.exec("CREATE TABLE audit_events (id TEXT, actor_account_id TEXT, action TEXT, target_type TEXT, target_id TEXT, result TEXT, before_json TEXT, after_json TEXT, metadata_json TEXT);");
  const send = vi.fn(async () => { if (mailFails) throw new Error("mail failed"); });
  const env = { DB: fixture.db, FEEDBACK_AI_ENABLED: enabled ? "true" : "false", FEEDBACK_EMAIL: { send }, FEEDBACK_FROM: "feedback@example.test", FEEDBACK_TO: "owner@example.test" } as unknown as Env;
  const request = new Request("https://classdesk.test/api/feedback", { method: "POST", headers: { Origin: "https://classdesk.test", "Content-Type": "application/json" }, body: JSON.stringify({ id: "00000000-0000-4000-8000-000000000001", description: "学生甲 2099000123 上传zip之后一直等待", page: "任务" }) });
  return { ...fixture, env, request, send };
}

describe("feedback submission and durable queue", () => {
  it("publishes only the feedback id after the durable write even if original mail fails", async () => {
    const { env, sqlite, request } = setup(true, true);
    const publish = vi.fn(async (message) => {
      expect(sqlite.prepare("SELECT status FROM feedback_triage WHERE id = ?").get(message.id)).toMatchObject({ status: "pending" });
    });
    Object.assign(env, { FEEDBACK_QUEUE: { send: publish } });
    expect((await handleFeedbackRoute(request, env))?.status).toBe(502);
    expect(publish).toHaveBeenCalledWith({ id: "00000000-0000-4000-8000-000000000001", step: "process" });
  });
  it("retains committed work for compensation when queue publishing fails", async () => {
    const { env, sqlite, request } = setup(true);
    const publish = vi.fn(async () => { throw new Error("synthetic queue unavailable"); });
    Object.assign(env, { FEEDBACK_QUEUE: { send: publish } });
    expect((await handleFeedbackRoute(request, env))?.status).toBe(200);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "pending" });
  });
  it("preserves the existing email-only flow when AI is disabled", async () => {
    const { env, sqlite, request, send } = setup(false);
    sqlite.exec("DROP TABLE feedback_triage");
    expect((await handleFeedbackRoute(request, env))?.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(sqlite.prepare("SELECT status FROM feedback_records").get()).toMatchObject({ status: "sent" });
  });
  it("queues a sanitized snapshot even when original email fails", async () => {
    const { env, sqlite, request } = setup(true, true);
    expect((await handleFeedbackRoute(request, env))?.status).toBe(502);
    const queued = sqlite.prepare("SELECT description, status FROM feedback_triage").get();
    expect(queued).toMatchObject({ status: "pending" });
    expect(String(queued?.description)).not.toContain("学生甲");
    expect(String(queued?.description)).not.toContain("2099000123");
    expect(sqlite.prepare("SELECT description FROM feedback_records").get()?.description).toContain("学生甲");
  });
  it("rolls back the raw record if durable queue insertion fails", async () => {
    const { env, sqlite, request, send } = setup(true);
    sqlite.exec("DROP TABLE feedback_triage");
    expect((await handleFeedbackRoute(request, env))?.status).toBe(500);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM feedback_records").get()?.count).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });
});
