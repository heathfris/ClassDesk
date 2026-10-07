import { afterEach, describe, expect, it, vi } from "vitest";
import { testDatabase } from "./test-db";
import { reviewToken } from "./domain";
import { handleFeedbackReviewRoute } from "./review";

const fixtures: ReturnType<typeof testDatabase>[] = [];
afterEach(() => { for (const fixture of fixtures.splice(0)) fixture.close(); });

async function setup(expiration = new Date(Date.now() + 86400000).toISOString()) {
  const fixture = testDatabase(); fixtures.push(fixture);
  const env = { DB: fixture.db, FEEDBACK_REVIEW_SECRET: "a".repeat(32) } as Env;
  fixture.sqlite.prepare(`INSERT INTO feedback_triage (id, description, page, status, draft, review_expires_at, created_at, updated_at)
    VALUES ('feedback-1', '合成描述', '任务', 'candidate', ?, ?, ?, ?)`)
    .run(JSON.stringify({ decision: "candidate", kind: "improvement", title: "希望上传完成后显示结果", observed: "目前提示不清楚", steps: [], expected: "显示提交结果", missing: ["页面截图"], reason: "需确认产品取舍", duplicateNumber: null }), expiration, new Date().toISOString(), new Date().toISOString());
  const token = await reviewToken(env.FEEDBACK_REVIEW_SECRET!, "feedback-1", expiration);
  return { ...fixture, env, token, url: `https://classdesk.test/api/feedback/review/feedback-1?token=${token}` };
}

describe("mail review confirmation", () => {
  it("publishes the confirmed job once and does not promise an hourly wait", async () => {
    const { env, sqlite, url, token } = await setup();
    const publish = vi.fn(async () => { expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "ready" }); });
    Object.assign(env, { FEEDBACK_AI_ENABLED: "true", FEEDBACK_QUEUE: { send: publish } });
    const post = () => new Request(url.split("?")[0], { method: "POST", headers: { Origin: "https://classdesk.test", "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token, action: "create" }) });
    const response = await handleFeedbackReviewRoute(post(), env);
    expect(await response?.text()).not.toContain("1 小时");
    expect(publish).toHaveBeenCalledWith({ id: "feedback-1", step: "process" });
    await handleFeedbackReviewRoute(post(), env);
    expect(publish).toHaveBeenCalledTimes(1);
  });
  it("renders the full issue draft on GET without changing its state", async () => {
    const { env, sqlite, url } = await setup();
    const response = await handleFeedbackReviewRoute(new Request(url), env);
    expect(response?.status).toBe(200); expect(await response?.text()).toContain("希望上传完成后显示结果");
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "candidate" });
    // Basic form POSTs under no-referrer send Origin: null and fail same-origin checks.
    expect(response?.headers.get("Referrer-Policy")).toBe("strict-origin");
  });
  it("rejects tampered and expired links without exposing the draft", async () => {
    const current = await setup();
    expect((await handleFeedbackReviewRoute(new Request(current.url.replace(current.token, "bad-token")), current.env))?.status).toBe(403);
    const expired = await setup("2020-01-01T00:00:00.000Z");
    expect((await handleFeedbackReviewRoute(new Request(expired.url), expired.env))?.status).toBe(403);
  });
  it("requires a same-origin POST and never trusts user-supplied issue text", async () => {
    const { env, sqlite, url, token } = await setup();
    const post = (origin?: string) => new Request(url.split("?")[0], { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", ...(origin ? { Origin: origin } : {}) }, body: new URLSearchParams({ token, action: "create", title: "untrusted overwrite" }) });
    expect((await handleFeedbackReviewRoute(post(), env))?.status).toBe(403);
    expect((await handleFeedbackReviewRoute(post("null"), env))?.status).toBe(403);
    expect((await handleFeedbackReviewRoute(post("https://untrusted.example.test"), env))?.status).toBe(403);
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "candidate" });
    expect((await handleFeedbackReviewRoute(post("https://classdesk.test"), env))?.status).toBe(200);
    expect(sqlite.prepare("SELECT status, draft FROM feedback_triage").get()).toMatchObject({ status: "ready" });
    expect(String(sqlite.prepare("SELECT draft FROM feedback_triage").get()?.draft)).not.toContain("untrusted overwrite");
    expect((await handleFeedbackReviewRoute(post("https://classdesk.test"), env))?.status).toBe(200);
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "ready" });
  });
  it("lets the recipient ignore the candidate without creating an issue", async () => {
    const { env, sqlite, url, token } = await setup();
    const request = new Request(url.split("?")[0], { method: "POST", headers: { Origin: "https://classdesk.test", "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token, action: "ignore" }) });
    expect((await handleFeedbackReviewRoute(request, env))?.status).toBe(200);
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "ignored" });
  });
});
