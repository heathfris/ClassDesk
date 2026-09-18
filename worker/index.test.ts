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
  });
});
