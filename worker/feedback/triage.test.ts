import { afterEach, describe, expect, it, vi } from "vitest";
import { testDatabase } from "./test-db";
import { processFeedbackQueue, queueFeedbackStatement } from "./triage";

const now = new Date("2026-10-07T01:00:00.000Z");
const draft = { decision: "auto", kind: "bug", title: "手机端上传后一直显示处理中", observed: "上传完成后未显示结果", steps: ["手机端上传压缩包"], expected: "显示上传成功或失败", missing: ["浏览器版本"], reason: "明确故障", duplicateNumber: null };
const issue = { number: 30, html_url: "https://github.com/synthetic/repo/issues/30", title: draft.title, body: "", state: "open" };
const fixtures: ReturnType<typeof testDatabase>[] = [];
afterEach(() => { vi.unstubAllGlobals(); for (const fixture of fixtures.splice(0)) fixture.close(); });

function setup() {
  const fixture = testDatabase(); fixtures.push(fixture);
  const mails: Array<{ subject: string; text: string; html: string }> = [];
  const env = { DB: fixture.db, FEEDBACK_AI_ENABLED: "true", GLM_API_KEY: "synthetic-key", GLM_MODEL: "glm-4.5-air", FEEDBACK_GITHUB_TOKEN: "synthetic-gh", FEEDBACK_GITHUB_REPOSITORY: "synthetic/repo", FEEDBACK_REVIEW_SECRET: "a".repeat(32), FEEDBACK_PUBLIC_ORIGIN: "https://classdesk.test", FEEDBACK_FROM: "feedback@example.test", FEEDBACK_TO: "owner@example.test", FEEDBACK_EMAIL: { send: vi.fn(async (mail) => { mails.push(mail); }) } } as unknown as Env;
  const requests: Array<{ url: string; method: string; body: string }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input); const method = init?.method ?? "GET"; const body = String(init?.body ?? ""); requests.push({ url, method, body });
    if (url.includes("bigmodel.cn")) return Response.json({ choices: [{ message: { content: JSON.stringify(draft) }, finish_reason: "stop" }], usage: { total_tokens: 850 } });
    if (method === "POST") return Response.json(issue, { status: 201 });
    return Response.json([]);
  }));
  return { ...fixture, env, mails, requests };
}

async function enqueue(env: Env, id = "feedback-1", description = "手机端上传压缩包后一直显示处理中") {
  await queueFeedbackStatement(env.DB, id, description, "任务", now.toISOString()).run();
}

describe("durable feedback processing", () => {
  it("does nothing with the feature disabled", async () => {
    const { env, requests } = setup(); env.FEEDBACK_AI_ENABLED = "false";
    await processFeedbackQueue(env, now);
    expect(requests).toHaveLength(0);
  });
  it("creates a polished issue and saves its link, never sending roster data", async () => {
    const { env, sqlite, requests, mails } = setup(); await enqueue(env);
    await processFeedbackQueue(env, now);
    expect(sqlite.prepare("SELECT status, issue_number FROM feedback_triage").get()).toMatchObject({ status: "issued", issue_number: 30 });
    const create = requests.find((request) => request.method === "POST" && request.url.includes("api.github.com"));
    expect(create).toBeDefined(); expect(JSON.parse(create!.body).body).toContain("尚未复现核实");
    expect(mails[0].text).toContain(issue.html_url);
    await processFeedbackQueue(env, new Date(now.valueOf() + 3600000));
    expect(requests.filter((request) => request.method === "POST" && request.url.includes("api.github.com"))).toHaveLength(1);
  });
  it("stores an improvement as a candidate and mails the full draft with a signed review link", async () => {
    const { env, sqlite, mails, requests } = setup(); await enqueue(env);
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).includes("bigmodel.cn")) return Response.json({ choices: [{ message: { content: JSON.stringify({ ...draft, kind: "improvement" }) }, finish_reason: "stop" }], usage: { total_tokens: 850 } });
      if (init?.method === "POST") throw new Error("must not create candidate");
      return Response.json([]);
    });
    await processFeedbackQueue(env, now);
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "candidate" });
    expect(mails[0].text).toContain("/api/feedback/review/feedback-1?token=");
    expect(mails[0].text).toContain(draft.title); expect(mails[0].text).toContain(draft.observed);
    expect(requests.some((request) => request.url.includes("api.github.com") && request.method === "POST")).toBe(false);
  });
  it("keeps pending work when the daily or monthly token allowance is exhausted", async () => {
    const { env, sqlite, requests } = setup(); await enqueue(env);
    sqlite.prepare("INSERT INTO app_settings VALUES (?, ?, ?)").run("feedback.ai.usage", JSON.stringify({ day: "2026-10-07", month: "2026-10", count: 20, tokens: 0 }), now.toISOString());
    await processFeedbackQueue(env, now);
    expect(requests).toHaveLength(0); expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "pending" });
    sqlite.exec("DELETE FROM app_settings");
    sqlite.prepare("INSERT INTO app_settings VALUES (?, ?, ?)").run("feedback.ai.usage", JSON.stringify({ day: "2026-10-07", month: "2026-10", count: 0, tokens: 2000000 }), now.toISOString());
    await processFeedbackQueue(env, now);
    expect(requests).toHaveLength(0); expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "pending" });
  });
  it("pauses on provider quota exhaustion and does not spin or lose the feedback", async () => {
    const { env, sqlite, mails } = setup(); await enqueue(env);
    const model = vi.fn(async (input: string | URL | Request) => String(input).includes("bigmodel.cn") ? Response.json({ error: { code: "1113" } }, { status: 429 }) : Response.json([]));
    vi.stubGlobal("fetch", model);
    await processFeedbackQueue(env, now); await processFeedbackQueue(env, new Date(now.valueOf() + 3600000));
    expect(model.mock.calls.filter(([url]) => String(url).includes("bigmodel.cn"))).toHaveLength(1);
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "pending" });
    await processFeedbackQueue(env, new Date(now.valueOf() + 25 * 3600000));
    expect(mails).toHaveLength(1);
  });
  it("stops after three malformed model responses and retains the work for inspection", async () => {
    const { env, sqlite } = setup(); await enqueue(env);
    vi.stubGlobal("fetch", vi.fn(async (input) => String(input).includes("bigmodel.cn") ? Response.json({ choices: [{ message: { content: "not json" }, finish_reason: "stop" }] }) : Response.json([])));
    for (let hour = 0; hour < 4; hour++) await processFeedbackQueue(env, new Date(now.valueOf() + hour * 3600000));
    expect(sqlite.prepare("SELECT status, ai_attempts FROM feedback_triage").get()).toMatchObject({ status: "failed", ai_attempts: 3 });
  });
  it("reconciles an interrupted GitHub create without a second POST", async () => {
    const { env, sqlite, requests } = setup(); await enqueue(env);
    let wasCreated = false; let posts = 0;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).includes("bigmodel.cn")) return Response.json({ choices: [{ message: { content: JSON.stringify(draft) }, finish_reason: "stop" }], usage: { total_tokens: 850 } });
      if (init?.method === "POST") { posts++; wasCreated = true; throw new Error("lost response"); }
      return Response.json(wasCreated ? [{ ...issue, body: "<!-- classdesk-feedback:feedback-1 -->" }] : []);
    });
    await processFeedbackQueue(env, now);
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "uncertain" });
    await processFeedbackQueue(env, new Date(now.valueOf() + 3600000));
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "issued" });
    expect(posts).toBe(1); expect(requests).toHaveLength(0);
  });
  it("does not repeat a GitHub create when its notification email fails", async () => {
    const { env, sqlite, requests } = setup(); await enqueue(env);
    vi.mocked(env.FEEDBACK_EMAIL!.send).mockRejectedValueOnce(new Error("mail unavailable"));
    await processFeedbackQueue(env, now); await processFeedbackQueue(env, new Date(now.valueOf() + 3600000));
    expect(sqlite.prepare("SELECT status, mail_attempts FROM feedback_triage").get()).toMatchObject({ status: "issued", mail_attempts: 2 });
    expect(requests.filter((request) => request.method === "POST" && request.url.includes("api.github.com"))).toHaveLength(1);
  });
  it("queues an independent snapshot that survives the 50-record history pruning", async () => {
    const { env, sqlite } = setup();
    sqlite.prepare("INSERT INTO feedback_records VALUES (?, 'synthetic-1', '合成反馈', '任务', 'failed', NULL, ?)").run("feedback-1", now.toISOString());
    await enqueue(env); sqlite.exec("DELETE FROM feedback_records");
    expect(sqlite.prepare("SELECT description FROM feedback_triage").get()).toMatchObject({ description: "手机端上传压缩包后一直显示处理中" });
  });
  it("reserves budget atomically across concurrent processors and creates a job only once", async () => {
    const { env, sqlite, requests } = setup(); await enqueue(env);
    await Promise.all([processFeedbackQueue(env, now), processFeedbackQueue(env, now)]);
    expect(requests.filter((request) => request.url.includes("bigmodel.cn"))).toHaveLength(1);
    expect(requests.filter((request) => request.url.includes("api.github.com") && request.method === "POST")).toHaveLength(1);
    expect(JSON.parse(String(sqlite.prepare("SELECT value FROM app_settings WHERE key = 'feedback.ai.usage'").get()?.value))).toMatchObject({ count: 1, tokens: 850 });
  });
  it("retains unrelated feedback with the screening reason without creating an issue", async () => {
    const { env, sqlite, mails } = setup(); await enqueue(env);
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).includes("bigmodel.cn")) return Response.json({ choices: [{ message: { content: JSON.stringify({ ...draft, decision: "ignore", kind: "other", reason: "明显测试信息" }) }, finish_reason: "stop" }], usage: { total_tokens: 500 } });
      if (init?.method === "POST") throw new Error("must not create ignored feedback");
      return Response.json([]);
    });
    await processFeedbackQueue(env, now);
    expect(sqlite.prepare("SELECT status, draft FROM feedback_triage").get()).toMatchObject({ status: "ignored", draft: expect.stringContaining("明显测试信息") });
    expect(mails).toHaveLength(0);
  });
  it("links an actual open duplicate and avoids creating another issue", async () => {
    const { env, sqlite, mails } = setup(); await enqueue(env);
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).includes("bigmodel.cn")) return Response.json({ choices: [{ message: { content: JSON.stringify({ ...draft, decision: "duplicate", duplicateNumber: 30 }) }, finish_reason: "stop" }], usage: { total_tokens: 500 } });
      if (init?.method === "POST") throw new Error("must not duplicate");
      return Response.json([issue]);
    });
    await processFeedbackQueue(env, now);
    expect(sqlite.prepare("SELECT status, issue_number FROM feedback_triage").get()).toMatchObject({ status: "duplicate", issue_number: 30 });
    expect(mails[0].text).toContain("已关联现有问题");
  });
  it("recovers a crashed create by querying GitHub without sending a POST", async () => {
    const { env, sqlite, requests } = setup(); await enqueue(env);
    sqlite.prepare("UPDATE feedback_triage SET status = 'creating', draft = ?, lease_until = ?, ai_attempts = 1").run(JSON.stringify(draft), new Date(now.valueOf() - 60000).toISOString());
    await processFeedbackQueue(env, now);
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "uncertain" });
    expect(requests.some((request) => request.method === "POST")).toBe(false);
  });
});
