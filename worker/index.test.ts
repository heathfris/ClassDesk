import { describe, expect, it } from "vitest";

import worker, { handleRequest } from "./index";

describe("health endpoint", () => {
  it("identifies the ClassDesk service", async () => {
    const response = await handleRequest(
      new Request("http://localhost/api/health"),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      service: "classdesk",
    });
  });
});

describe("submission worker wiring", () => {
  const bindings = {
    SUBMISSIONS: {} as R2Bucket,
    R2_BUCKET_NAME: "classdesk-submissions" as const,
    R2_ACCOUNT_ID: "account-id",
    R2_ACCESS_KEY_ID: "access-key",
    R2_SECRET_ACCESS_KEY: "secret-key",
  };

  it("dispatches submission API routes", async () => {
    const response = await handleRequest(new Request(
      "https://classdesk.test/api/assignments/assignment-1/submission-uploads",
      { method: "POST" },
    ), { DB: {} as D1Database, ...bindings });
    expect(response.status).toBe(403);
  });

  it("attaches hourly cleanup work to the scheduler lifetime", async () => {
    let cleanup: Promise<unknown> | undefined;
    const statements: string[] = [];
    const db = {
      prepare: (sql: string) => {
        statements.push(sql);
        return { bind() { return this; }, all: () => Promise.resolve({ results: [] }) };
      },
    } as unknown as D1Database;
    const ctx = {
      waitUntil(promise: Promise<unknown>) { cleanup = promise; },
    } as unknown as ExecutionContext;

    worker.scheduled?.({} as ScheduledController, {
      DB: db,
      ...bindings,
    }, ctx);

    expect(cleanup).toBeInstanceOf(Promise);
    await cleanup;
    expect(statements.some((sql) => sql.includes("status = 'published'"))).toBe(true);
  });

  it("continues submission cleanup when assignment cleanup fails", async () => {
    let cleanup: Promise<unknown> | undefined;
    const statements: string[] = [];
    const db = {
      prepare: (sql: string) => {
        statements.push(sql);
        if (sql.includes("status = 'published'")) throw new Error("assignment cleanup failed");
        return { bind() { return this; }, all: () => Promise.resolve({ results: [] }) };
      },
    } as unknown as D1Database;
    const ctx = {
      waitUntil(promise: Promise<unknown>) { cleanup = promise; },
    } as unknown as ExecutionContext;

    worker.scheduled?.({} as ScheduledController, { DB: db, ...bindings }, ctx);

    await expect(cleanup).resolves.toBeUndefined();
    expect(statements.some((sql) => sql.includes("FROM submissions"))).toBe(true);
    expect(statements.some((sql) => sql.includes("SELECT id, checkin_closes_at FROM attendance_sessions"))).toBe(true);
  });

  it("runs the opted-in feedback queue alongside existing scheduled work", async () => {
    const statements: string[] = [];
    const scheduled: Promise<unknown>[] = [];
    const db = { prepare(sql: string) {
      statements.push(sql);
      return { bind() { return this; }, first: async () => null, all: async () => ({ results: [] }), run: async () => ({ success: true }) };
    } } as unknown as D1Database;
    worker.scheduled?.({} as ScheduledController, {
      DB: db, ...bindings, FEEDBACK_AI_ENABLED: "true", GLM_API_KEY: "synthetic-key", GLM_MODEL: "glm-4.5-air",
      FEEDBACK_GITHUB_TOKEN: "synthetic-token", FEEDBACK_GITHUB_REPOSITORY: "synthetic/repo", FEEDBACK_REVIEW_SECRET: "a".repeat(32),
      FEEDBACK_PUBLIC_ORIGIN: "https://classdesk.test", FEEDBACK_FROM: "feedback@example.test", FEEDBACK_TO: "owner@example.test",
      FEEDBACK_EMAIL: { send: async () => ({ messageId: "synthetic-message" }) } as SendEmail,
    }, { waitUntil(promise: Promise<unknown>) { scheduled.push(promise); } } as unknown as ExecutionContext);
    await Promise.all(scheduled);
    expect(statements.some((sql) => sql.includes("FROM feedback_triage"))).toBe(true);
    expect(statements.some((sql) => sql.includes("FROM submissions"))).toBe(true);
  });
});
