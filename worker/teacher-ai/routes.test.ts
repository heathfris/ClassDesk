/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleRequest } from "../index";
import { fixture } from "./fixture";

describe("teacher AI authenticated SQLite routes", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(); });
  afterEach(() => f.sqlite.close());
  function request(path = "/capability", method = "GET", body?: unknown, account = "owner") {
    return handleRequest(new Request(`https://classdesk.test/api/teacher-ai${path}`, {
      method, headers: { Cookie: `classdesk_session=${account}`, Origin: "https://classdesk.test", "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }), f.env);
  }
  it("admits only the exact configured active owner, and fails closed without configuration", async () => {
    expect((await request()).status).toBe(200);
    for (const actor of ["other-owner", "teacher", "account-1", "account-2", "classdesk-preview"]) expect((await request("/capability", "GET", undefined, actor)).status).toBe(403);
    delete f.env.TEACHER_AI_OWNER_ID;
    expect((await request()).status).toBe(403);
  });
  it("has no business changes before confirmation and creates attendance exactly once", async () => {
    const response = await request("/tasks", "POST", { action: "attendance.create", params: { date: "2098-10-16", period: "morning", mode: "manual" } });
    expect(response.status).toBe(201);
    const { task } = await response.json() as { task: { id: string; revision: number; confirmation: { token: string; digest: string } } };
    expect(f.sqlite.prepare("SELECT count(*) n FROM attendance_sessions").get()?.n).toBe(0);
    const body = { revision: task.revision, token: task.confirmation.token, digest: task.confirmation.digest };
    const results = await Promise.all(Array.from({ length: 5 }, () => request(`/tasks/${task.id}/confirm`, "POST", body)));
    expect(results.every((r) => [200, 409].includes(r.status))).toBe(true);
    expect(f.sqlite.prepare("SELECT count(*) n FROM attendance_sessions").get()?.n).toBe(1);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_audit WHERE event='committed'").get()?.n).toBe(1);
    expect((await request(`/tasks/${task.id}/confirm`, "POST", body)).status).toBe(200);
    expect((await request(`/tasks/${task.id}/cancel`, "POST", {})).status).toBe(409);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_audit WHERE event='cancelled'").get()?.n).toBe(0);
  });
});
