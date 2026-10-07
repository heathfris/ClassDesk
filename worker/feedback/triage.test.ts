import { afterEach, describe, expect, it, vi } from "vitest";
import { testDatabase } from "./test-db";
import { enqueueFeedback, handleFeedbackTasks, processFeedbackQueue, queueFeedbackStatement } from "./triage";
import type { FeedbackTask } from "./triage";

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

function queueSetup() {
  const fixture = setup();
  const tasks: FeedbackTask[] = [];
  const send = vi.fn(async (task: FeedbackTask) => { tasks.push(task); });
  Object.assign(fixture.env, { FEEDBACK_QUEUE: { send, sendBatch: vi.fn(async (messages: Array<{ body: FeedbackTask }>) => { tasks.push(...messages.map(({ body }) => body)); }) } });
  const consume = async (bodies: unknown[], date = now) => {
    const messages = bodies.map((body, index) => ({ id: String(index), body, attempts: 1, timestamp: date, ack: vi.fn(), retry: vi.fn() }));
    await handleFeedbackTasks({ messages, queue: "synthetic-queue", metadata: { metrics: { backlogCount: messages.length, backlogBytes: 0 } }, ackAll: vi.fn(), retryAll: vi.fn() }, fixture.env, date);
    return messages;
  };
  return { ...fixture, tasks, send, consume };
}

describe("event-driven feedback tasks", () => {
  it.each([["bug", "bug"], ["improvement", "enhancement"], ["other", null]] as const)("labels a confirmed %s issue by its kind", async (kind, label) => {
    const { env, sqlite, requests, consume } = queueSetup();
    await enqueue(env);
    sqlite.prepare("UPDATE feedback_triage SET status='ready',draft=? WHERE id='feedback-1'")
      .run(JSON.stringify({ ...draft, kind, decision: "candidate" }));
    await consume([{ id: "feedback-1", step: "process" }]);
    const posted = requests.find(r => r.method === "POST" && r.url.includes("github"));
    expect(JSON.parse(posted!.body).labels).toEqual(["feedback", ...(label ? [label] : [])]);
  });
  it("retries an explicitly rejected GitHub create after service recovery without rescreening", async () => {
    const { env, sqlite, requests, consume } = queueSetup();
    await enqueue(env);
    await consume([{ id: "feedback-1", step: "process" }]);
    const normalFetch = globalThis.fetch;
    const rejected = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes("github") && init?.method === "POST") return Response.json({ error: "rate limit" }, { status: 429 });
      return normalFetch(input, init);
    });
    vi.stubGlobal("fetch", rejected);
    const [message] = await consume([{ id: "feedback-1", step: "process" }]);
    expect(sqlite.prepare("SELECT status,last_error,issue_attempts FROM feedback_triage WHERE id='feedback-1'").get())
      .toMatchObject({ status: "ready", last_error: "github_create_429", issue_attempts: 1 });
    expect(message.retry).toHaveBeenCalledWith({ delaySeconds: 60 });
    vi.stubGlobal("fetch", normalFetch);
    await consume([{ id: "feedback-1", step: "process" }], new Date(now.valueOf() + 60000));
    expect(sqlite.prepare("SELECT status,ai_attempts,issue_attempts FROM feedback_triage WHERE id='feedback-1'").get())
      .toMatchObject({ status: "issued", ai_attempts: 1, issue_attempts: 2 });
    expect(requests.filter(r => r.url.includes("bigmodel"))).toHaveLength(1);
  });
  it("stops definitively rejected creates after three attempts and preserves the draft", async () => {
    const { env, sqlite, consume } = queueSetup();
    await enqueue(env);
    await consume([{ id: "feedback-1", step: "process" }]);
    const normalFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes("github") && init?.method === "POST" ? Response.json({}, { status: 403 }) : normalFetch(input, init)));
    for (const delay of [0, 60000, 180000]) await consume([{ id: "feedback-1", step: "process" }], new Date(now.valueOf() + delay));
    expect(sqlite.prepare("SELECT status,issue_attempts,last_error,draft FROM feedback_triage WHERE id='feedback-1'").get())
      .toMatchObject({ status: "failed", issue_attempts: 3, last_error: "github_create_403", draft: expect.any(String) });
  });
  it("splits screening, creation and notification and drains two jobs without an hourly trigger", async () => {
    const { env, sqlite, requests, mails, tasks, consume } = queueSetup();
    await enqueue(env, "feedback-1"); await enqueue(env, "feedback-2");
    await enqueueFeedback(env, "feedback-1"); await enqueueFeedback(env, "feedback-2");
    const first = tasks.shift()!;
    await consume([first]);
    expect(sqlite.prepare("SELECT status FROM feedback_triage WHERE id='feedback-1'").get()).toMatchObject({ status: "ready" });
    expect(requests.filter(r => r.method === "POST" && r.url.includes("github"))).toHaveLength(0);
    expect(mails).toHaveLength(0);
    for (let limit = 0; tasks.length && limit < 12; limit++) await consume([tasks.shift()!]);
    expect(tasks).toHaveLength(0);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM feedback_triage WHERE status='issued' AND mail_sent_at IS NOT NULL").get()?.count).toBe(2);
    expect(requests.filter(r => r.url.includes("bigmodel"))).toHaveLength(2);
    expect(requests.filter(r => r.method === "POST" && r.url.includes("github"))).toHaveLength(2);
    expect(mails).toHaveLength(2);
    await consume([first, first, { id: "feedback-1", step: "notify", status: "issued" }]);
    expect(requests.filter(r => r.method === "POST" && r.url.includes("github"))).toHaveLength(2);
    expect(mails).toHaveLength(2);
  });
  it("retries only the failed notification while sending another result in the same batch", async () => {
    const { env, sqlite, requests, consume } = queueSetup();
    await enqueue(env, "feedback-1"); await enqueue(env, "feedback-2");
    sqlite.prepare("UPDATE feedback_triage SET status='issued',draft=?,issue_number=30,issue_url=?").run(JSON.stringify(draft), issue.html_url);
    vi.mocked(env.FEEDBACK_EMAIL!.send).mockImplementation(async (mail) => {
      if ('text' in mail && mail.text?.includes("feedback-1")) throw Object.assign(new Error("private mail details"), { code: "E_INTERNAL_SERVER_ERROR" });
      return { messageId: "synthetic-message" };
    });
    const tasks = [{ id: "feedback-1", step: "notify", status: "issued" }, { id: "feedback-2", step: "notify", status: "issued" }];
    const messages = await consume(tasks);
    expect(messages[0].retry).toHaveBeenCalledWith({ delaySeconds: 60 });
    expect(messages[1].ack).toHaveBeenCalled();
    expect(sqlite.prepare("SELECT mail_sent_at FROM feedback_triage WHERE id='feedback-2'").get()?.mail_sent_at).toBe(now.toISOString());
    vi.mocked(env.FEEDBACK_EMAIL!.send).mockResolvedValue({ messageId: "synthetic-retry" });
    await consume([tasks[0]], new Date(now.valueOf() + 60000));
    expect(sqlite.prepare("SELECT mail_attempts,mail_sent_at FROM feedback_triage WHERE id='feedback-1'").get()).toMatchObject({ mail_attempts: 2, mail_sent_at: new Date(now.valueOf() + 60000).toISOString() });
    expect(requests).toHaveLength(0);
  });
  it("does not send an obsolete candidate notification after confirmation", async () => {
    const { env, sqlite, mails, consume } = queueSetup(); await enqueue(env);
    sqlite.prepare("UPDATE feedback_triage SET status='ready',draft=?").run(JSON.stringify(draft));
    const [message] = await consume([{ id: "feedback-1", step: "notify", status: "candidate" }]);
    expect(message.ack).toHaveBeenCalled(); expect(mails).toHaveLength(0);
    expect(sqlite.prepare("SELECT mail_attempts FROM feedback_triage").get()?.mail_attempts).toBe(0);
  });
  it("queries an ambiguous GitHub result on retry without a second creation request", async () => {
    const { env, sqlite, mails, tasks, consume } = queueSetup(); await enqueue(env);
    sqlite.prepare("UPDATE feedback_triage SET status='ready',draft=?").run(JSON.stringify(draft));
    let posts = 0;
    vi.mocked(fetch).mockImplementation(async (_input, init) => {
      if (init?.method === "POST") { posts++; throw new Error("synthetic lost response"); }
      return Response.json(posts ? [{ ...issue, body: "<!-- classdesk-feedback:feedback-1 -->" }] : []);
    });
    const [message] = await consume([{ id: "feedback-1", step: "process" }]);
    expect(message.retry).toHaveBeenCalledWith({ delaySeconds: 60 });
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "uncertain" });
    await consume([{ id: "feedback-1", step: "process" }], new Date(now.valueOf() + 60000));
    await consume(tasks.splice(0), new Date(now.valueOf() + 60000));
    expect(posts).toBe(1); expect(mails).toHaveLength(1);
    expect(sqlite.prepare("SELECT status,mail_sent_at FROM feedback_triage").get()).toMatchObject({ status: "issued", mail_sent_at: new Date(now.valueOf() + 60000).toISOString() });
  });
  it("stops a persistently failing notification after three attempts and retains its issue", async () => {
    const { env, sqlite, consume } = queueSetup(); await enqueue(env);
    sqlite.prepare("UPDATE feedback_triage SET status='issued',draft=?,issue_number=30,issue_url=?").run(JSON.stringify(draft), issue.html_url);
    vi.mocked(env.FEEDBACK_EMAIL!.send).mockRejectedValue(new Error("synthetic persistent failure"));
    const task = { id: "feedback-1", step: "notify", status: "issued" };
    await consume([task]); await consume([task], new Date(now.valueOf() + 60000));
    const [last] = await consume([task], new Date(now.valueOf() + 180000));
    expect(last.ack).toHaveBeenCalled(); expect(last.retry).not.toHaveBeenCalled();
    expect(env.FEEDBACK_EMAIL!.send).toHaveBeenCalledTimes(3);
    expect(sqlite.prepare("SELECT status,mail_attempts,mail_sent_at FROM feedback_triage").get()).toMatchObject({ status: "issued", mail_attempts: 3, mail_sent_at: null });
  });
  it("preserves a completed screening if next-stage publication fails", async () => {
    const { env, sqlite, requests, send, consume } = queueSetup(); await enqueue(env);
    send.mockRejectedValueOnce(new Error("synthetic publish failure"));
    const [message] = await consume([{ id: "feedback-1", step: "process" }]);
    expect(message.retry).toHaveBeenCalledWith({ delaySeconds: 60 });
    expect(sqlite.prepare("SELECT status,ai_attempts FROM feedback_triage").get()).toMatchObject({ status: "ready", ai_attempts: 1 });
    await consume([{ id: "feedback-1", step: "process" }], new Date(now.valueOf() + 60000));
    expect(requests.filter(r => r.url.includes("bigmodel"))).toHaveLength(1);
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "issued" });
  });
  it("keeps budget-paused jobs durable without immediate spinning", async () => {
    const { env, sqlite, requests, tasks, consume } = queueSetup(); await enqueue(env);
    sqlite.prepare("INSERT INTO app_settings VALUES (?, ?, ?)").run("feedback.ai.usage", JSON.stringify({ day: "2026-10-07", month: "2026-10", count: 20, tokens: 0 }), now.toISOString());
    const [message] = await consume([{ id: "feedback-1", step: "process" }]);
    expect(message.ack).toHaveBeenCalled(); expect(requests).toHaveLength(0);
    await processFeedbackQueue(env, new Date(now.valueOf() + 3600000));
    expect(tasks).toHaveLength(0);
    expect(sqlite.prepare("SELECT status FROM feedback_triage").get()).toMatchObject({ status: "pending" });
  });
  it("acknowledges malformed messages without touching providers", async () => {
    const { requests, consume } = queueSetup();
    const messages = await consume([null, { id: "x", step: "notify" }, { id: "../bad", step: "process" }, "invalid"]);
    for (const message of messages) expect(message.ack).toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });
});

describe("durable feedback processing", () => {
  it("compensates multiple durable jobs by publishing tasks without running providers in Cron", async () => {
    const { env, requests } = setup();
    const publish = vi.fn(async () => {});
    Object.assign(env, { FEEDBACK_QUEUE: { sendBatch: publish } });
    await enqueue(env, "feedback-1"); await enqueue(env, "feedback-2");
    await processFeedbackQueue(env, now);
    expect(requests).toHaveLength(0);
    expect(publish).toHaveBeenCalledWith([
      { body: { id: "feedback-1", step: "process" } },
      { body: { id: "feedback-2", step: "process" } },
    ]);
  });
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
