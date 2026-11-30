/// <reference types="node" />
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleRequest } from "./index";
import { hashInitialPassword } from "./auth/password";
import { hashSessionToken } from "./auth/session";
import { previewResponse } from "./preview";

describe("read-only preview account", () => {
  const sqlite = new DatabaseSync(":memory:");
  let env: Env;
  let provisioned = false;
  const origin = "https://classdesk.test";
  const cookie = "classdesk_session=preview-test-session";
  function request(path: string, method = "GET", body?: unknown, session = cookie) {
    return handleRequest(new Request(`${origin}${path}`, {
      method, headers: { Cookie: session, Origin: origin, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env);
  }
  function changes() { return sqlite.prepare("SELECT total_changes() AS count").get()!.count; }

  beforeAll(async () => {
    const dir = new NodeURL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()) {
      sqlite.exec(readFileSync(new NodeURL(file, dir), "utf8"));
    }
    provisioned = !!sqlite.prepare("SELECT id FROM accounts WHERE id = 'classdesk-preview'").get();
    const hash = await hashInitialPassword("0001");
    // Seed the intended identity before implementation so guard failures are independent of provisioning.
    if (!provisioned) sqlite.prepare(`INSERT INTO accounts (id, role, identifier, email, display_name, password_hash)
      VALUES ('classdesk-preview', 'owner', 'classdesk.preview@001', 'classdesk.preview@001', '预览账号', ?)`).run(hash);
    sqlite.prepare(`INSERT INTO accounts (id, role, identifier, email, display_name, password_hash)
      VALUES ('synthetic-owner', 'owner', 'owner@example.test', 'owner@example.test', '合成班长', ?)`).run(hash);
    sqlite.prepare(`INSERT INTO accounts (id, role, identifier, student_number, display_name, password_hash)
      VALUES ('synthetic-student-account', 'student', '2099000123', '2099000123', '张三丰', ?)`).run(hash);
    sqlite.exec(`INSERT INTO students (id, account_id, gender, group_number, attendance_order, in_completion_ledger)
      VALUES ('student-2099000123', 'synthetic-student-account', 'male', 1, 1, 1);
      INSERT INTO assignments (id, assigned_on, kind, due_at, status, export_sequence, published_at, created_by_account_id, updated_by_account_id, title, note)
      VALUES ('synthetic-task', '2020-01-01', '作业', '2020-01-02T09:00:00.000Z', 'published', 1,
        '2020-01-01T09:00:00.000Z', 'synthetic-owner', 'synthetic-owner', '张三丰的作业', '2099000123 张旧名的备注');
      INSERT INTO assignment_targets (assignment_id, student_id, student_name_snapshot, group_number_snapshot)
      VALUES ('synthetic-task', 'student-2099000123', '张旧名', 1);
      INSERT INTO attendance_sessions (id, attendance_date, period, created_at, updated_at, mode, checkin_opens_at, checkin_closes_at)
      VALUES ('synthetic-attendance', '2020-01-01', 'morning', '2020-01-01', '2020-01-01', 'geolocation',
        '2020-01-01T00:00:00.000Z', '2020-01-01T09:00:00.000Z');
      INSERT INTO completion_ledger_blocks (id, ledger_on, source, materialized_at)
      VALUES ('synthetic-block', '2020-01-01', 'import', '2020-01-02');
      INSERT INTO completion_ledger_marks (block_id, kind, student_id, mark)
      VALUES ('synthetic-block', '作业', 'student-2099000123', 'submitted');`);
    for (const [token, account] of [["preview-test-session", "classdesk-preview"], ["owner-test-session", "synthetic-owner"]]) {
      sqlite.prepare("INSERT INTO sessions (id, account_id, token_hash, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)")
        .run(token, account, await hashSessionToken(token), "2099-01-01T00:00:00.000Z", new Date().toISOString());
    }
    const prepare = (sql: string) => {
      let args: Array<string | number | null> = [];
      const statement = {
        bind(...values: typeof args) { args = values; return statement; },
        async first() { return sqlite.prepare(sql).get(...args) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...args), success: true }; },
        async run() { const result = sqlite.prepare(sql).run(...args); return { success: true, meta: { changes: Number(result.changes) } }; },
      };
      return statement;
    };
    const db = { prepare, async batch(statements: Array<ReturnType<typeof prepare>>) {
      sqlite.exec("BEGIN");
      try { const results = []; for (const statement of statements) results.push(await statement.run()); sqlite.exec("COMMIT"); return results; }
      catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    } } as unknown as D1Database;
    env = { DB: db, SUBMISSIONS: {} as R2Bucket } as Env;
  });
  afterAll(() => sqlite.close());

  it("removes attendance code fields from nested preview JSON", async () => {
    const response = await previewResponse(Response.json({ session: { mode: "code", checkInCode: "42", checkin_code: "42" } }), env.DB);
    expect(await response.json()).toEqual({ session: { mode: "code" } });
  });

  it("provisions the reserved preview identity through the migration", () => {
    expect(provisioned).toBe(true);
    expect(sqlite.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
  it("keeps the preview identity inaccessible to older Workers during rollout or rollback", () => {
    expect(sqlite.prepare("SELECT id FROM accounts WHERE identifier = 'classdesk.preview@001' AND is_active = 1").get()).toBeUndefined();
  });
  it("logs in with specified credentials and restores the read-only capability", async () => {
    const response = await request("/api/auth/login", "POST", { identifier: "classdesk.preview@001", password: "0001" }, "");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ account: { role: "owner", readOnly: true } });
    const session = response.headers.get("set-cookie")!.split(";")[0];
    const me = await request("/api/auth/me", "GET", undefined, session);
    expect(await me.json()).toMatchObject({ account: { readOnly: true } });
    expect((await request("/api/auth/logout", "POST", undefined, session)).status).toBe(200);
    expect((await request("/api/auth/me", "GET", undefined, session)).status).toBe(401);
  });
  it("rejects an incorrect password", async () => {
    expect((await request("/api/auth/login", "POST", { identifier: "classdesk.preview@001", password: "wrong" }, "")).status).toBe(401);
  });
  it.each([
    ["POST", "/api/auth/change-password"], ["POST", "/api/students"],
    ["PUT", "/api/students/student-2099000123"], ["POST", "/api/students/student-2099000123/reset-password"],
    ["POST", "/api/students/student-2099000123/disable"], ["POST", "/api/students/student-2099000123/enable"],
    ["POST", "/api/assignments"], ["PUT", "/api/assignments/synthetic-task"], ["DELETE", "/api/assignments/synthetic-task"],
    ["POST", "/api/assignments/synthetic-task/publish"], ["POST", "/api/assignments/synthetic-task/trash"],
    ["POST", "/api/assignments/synthetic-task/restore"], ["POST", "/api/assignments/synthetic-task/submission-uploads"],
    ["POST", "/api/submission-uploads/upload/complete"], ["POST", "/api/attendance/sessions"],
    ["PUT", "/api/attendance/synthetic-attendance"], ["DELETE", "/api/attendance/synthetic-attendance"],
    ["POST", "/api/attendance/synthetic-attendance/check-in"], ["POST", "/api/attendance/template-policy"],
    ["POST", "/api/feedback"], ["PUT", "/api/completion-ledger/settings"], ["POST", "/api/completion-ledger/export"],
    ["GET", "/api/attendance/export"], ["POST", "/api/attendance/export"],
    ["POST", "/api/assignments/synthetic-task/export-manifest"], ["GET", "/api/submissions/file/download"],
    ["GET", "/api/future-endpoint"], ["PATCH", "/api/assignments/synthetic-task"],
  ])("blocks %s %s before business writes or file access", async (method, path) => {
    const before = changes();
    const response = await request(path, method, method === "GET" ? undefined : {});
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("只读") });
    expect(changes()).toBe(before);
  });
  it.each([
    "/api/students", "/api/assignment-options", "/api/assignment-submissions", "/api/assignments",
    "/api/assignments/synthetic-task", "/api/attendance?date=2020-01-01&period=morning", "/api/completion-ledger",
  ])("masks %s without triggering GET side effects", async (path) => {
    const before = changes();
    const response = await request(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    const text = await response.text();
    for (const sensitive of ["张三丰", "张旧名", "2099000123"]) expect(text).not.toContain(sensitive);
    expect(changes()).toBe(before);
  });
  it("preserves mask length and ledger relationships without exposing internal student IDs", async () => {
    const roster = await (await request("/api/students")).json() as { students: Array<{ name: string; studentNumber: string }> };
    expect(roster.students[0]).toMatchObject({ name: "张**", studentNumber: "2099******" });
    expect(roster.students[0]).toMatchObject({ id: "preview-student-1" });
    const ledger = await (await request("/api/completion-ledger")).json() as {
      columns: Array<{ name: string; studentId: string }>;
      blocks: Array<{ marks: { 作业: Record<string, string> } }>;
    };
    expect(ledger.columns[0].name).toBe("张**");
    expect(ledger.blocks[0].marks.作业[ledger.columns[0].studentId]).toBe("submitted");
  });
  it("keeps staff names and custom header text out of the entire preview ledger response", async () => {
    const settings = {
      template: "{className} {timeRange} 教员：{teacher} 班主任：{headTeacher} 辅导员：模板甲",
      values: { className: "示例乙班", timeRange: "示例丙时段", teacher: "教员丁", headTeacher: "导师戊" },
    };
    sqlite.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('completion_ledger.header', ?, CURRENT_TIMESTAMP)")
      .run(JSON.stringify(settings));
    const before = changes();
    const preview = await request("/api/completion-ledger");
    expect(preview.status).toBe(200);
    const text = await preview.text();
    for (const privateText of ["模板甲", ...Object.values(settings.values)]) expect(text).not.toContain(privateText);
    expect(JSON.parse(text)).toMatchObject({
      header: expect.stringMatching(/教员：已隐藏\s+班主任：已隐藏/u),
      settings: { values: { teacher: "已隐藏", headTeacher: "已隐藏" } },
    });
    expect(changes()).toBe(before);

    const owner = await request("/api/completion-ledger", "GET", undefined, "classdesk_session=owner-test-session");
    expect(owner.status).toBe(200);
    expect(await owner.json()).toMatchObject({
      header: "示例乙班 示例丙时段 教员：教员丁 班主任：导师戊 辅导员：模板甲",
      settings,
      filename: "示例乙班-学术指标作业完成率.xlsx",
    });
  });
  it("keeps full student information available to the normal owner", async () => {
    const response = await request("/api/students", "GET", undefined, "classdesk_session=owner-test-session");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ students: [{ name: "张三丰", studentNumber: "2099000123" }] });
  });
  it("does not turn a forged or absent session into preview access", async () => {
    for (const session of ["", "classdesk_session=forged-preview"]) expect((await request("/api/students", "GET", undefined, session)).status).toBe(401);
  });
  it("fails closed without exposing database errors when authentication is unavailable", async () => {
    const brokenEnv = { ...env, DB: { prepare() { throw new Error("synthetic private database detail"); } } as unknown as D1Database };
    const response = await handleRequest(new Request(`${origin}/api/students`, { headers: { Cookie: cookie } }), brokenEnv);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private database detail");
  });
});
