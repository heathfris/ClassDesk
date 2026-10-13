/// <reference types="node" />
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRequest } from "../index";
import { hashSessionToken } from "../auth/session";

const origin = "https://classdesk.test";
const migrationDir = new NodeURL("../../migrations/", import.meta.url);
const migration = new NodeURL("0018_attendance_code.sql", migrationDir);
const now = "2026-10-13T00:15:00.000Z";
const date = "2026-10-13";
const window = { opensAt: "2026-10-13T00:00:00.000Z", closesAt: "2026-10-13T00:30:00.000Z" };

function applyMigrations(sqlite: DatabaseSync, beforeCode = false) {
  for (const file of readdirSync(migrationDir).filter((name) => name.endsWith(".sql")).sort()) {
    if (beforeCode && file >= "0018") continue;
    sqlite.exec(readFileSync(new NodeURL(file, migrationDir), "utf8"));
  }
}

describe("attendance code with real SQLite and authenticated routes", () => {
  let sqlite: DatabaseSync;
  let env: Env;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    sqlite = new DatabaseSync(":memory:");
    applyMigrations(sqlite);
    for (const role of ["owner", "teacher"]) {
      sqlite.prepare("INSERT INTO accounts (id,role,identifier,email,display_name,password_hash) VALUES (?,?,?,?,?,?)")
        .run(role, role, `${role}@example.test`, `${role}@example.test`, "合成管理员", "unused");
    }
    for (let i = 1; i <= 4; i++) {
      sqlite.prepare("INSERT INTO accounts (id,role,identifier,student_number,display_name,password_hash,is_active) VALUES (?,'student',?,?,?,?,?)")
        .run(`account-${i}`, `2099000${i}`, `2099000${i}`, `合成学生${i}`, "unused", i === 4 ? 0 : 1);
      sqlite.prepare("INSERT INTO students (id,account_id,gender,group_number,attendance_order,is_group_leader,exam_preparation) VALUES (?,?,'unspecified',1,?,?,?)")
        .run(`student-${i}`, `account-${i}`, i, i === 2 ? 1 : 0, i === 3 ? 1 : 0);
    }
    for (const account of ["owner", "teacher", "account-1", "account-2", "account-3", "account-4", "classdesk-preview"]) {
      sqlite.prepare("INSERT INTO sessions (id,account_id,token_hash,expires_at,last_seen_at) VALUES (?,?,?,?,?)")
        .run(account, account, await hashSessionToken(account), "2099-01-01T00:00:00.000Z", now);
    }
    const prepare = (sql: string) => {
      let args: Array<string | number | null> = [];
      const statement = {
        bind(...values: typeof args) { args = values; return statement; },
        async first() { return sqlite.prepare(sql).get(...args) ?? null; },
        async all() { return { success: true, results: sqlite.prepare(sql).all(...args) }; },
        execute() { const result = sqlite.prepare(sql).run(...args); return { success: true, meta: { changes: Number(result.changes) } }; },
        async run() { return statement.execute(); },
      };
      return statement;
    };
    const db = { prepare, async batch(statements: Array<ReturnType<typeof prepare>>) {
      sqlite.exec("BEGIN");
      try { const result = statements.map((statement) => statement.execute()); sqlite.exec("COMMIT"); return result; }
      catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    } } as unknown as D1Database;
    env = { DB: db, SUBMISSIONS: {} as R2Bucket } as Env;
  });
  afterEach(() => { sqlite.close(); vi.useRealTimers(); vi.restoreAllMocks(); });

  function request(path: string, method = "GET", body?: unknown, account = "owner") {
    return handleRequest(new Request(`${origin}${path}`, {
      method, headers: { Cookie: account ? `classdesk_session=${account}` : "", Origin: origin, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env);
  }
  async function publish(mode = "code", extra: Record<string, unknown> = {}, account = "owner") {
    const response = await request("/api/attendance/sessions", "POST", { date, period: "morning", mode, ...window, ...extra }, account);
    expect(response.status).toBe(201);
    return (await response.json() as { session: { id: string; checkInCode: string; mode: string } }).session;
  }
  function checkIn(id: string, code: unknown, account = "account-1", extra = {}) {
    return request(`/api/attendance/${id}/check-in`, "POST", { code, ...extra }, account);
  }
  function record() { return sqlite.prepare("SELECT * FROM attendance_records WHERE student_id='student-1'").get(); }

  it.each(["owner", "teacher"])("lets %s generate and persist a two-digit code without a location", async (account) => {
    const session = await publish("code", {}, account);
    expect(session.checkInCode).toMatch(/^[1-9][0-9]$/);
    const response = await request(`/api/attendance?date=${date}&period=morning`, "GET", undefined, account);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(await response.json()).toMatchObject({ session: { mode: "code", checkInCode: session.checkInCode, centerLatitude: null } });
    expect(record()).toMatchObject({ status: "absent", checkin_source: "system" });
  });
  it("keeps the original code and mode on repeated and concurrent publication", async () => {
    const session = await publish();
    const responses = await Promise.all(Array.from({ length: 5 }, () => request("/api/attendance/sessions", "POST", {
      date, period: "morning", mode: "code", ...window,
    })));
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ session: { id: session.id, checkInCode: session.checkInCode } });
    }
    const mismatch = await request("/api/attendance/sessions", "POST", {
      date, period: "morning", mode: "geolocation", ...window, centerLatitude: 36, centerLongitude: 120,
    });
    expect(mismatch.status).toBe(409);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action='attendance.session.create'").get()?.count).toBe(1);
  });
  it("handles simultaneous first publication without regenerating or resetting records", async () => {
    const responses = await Promise.all(Array.from({ length: 6 }, () => request("/api/attendance/sessions", "POST", {
      date, period: "morning", mode: "code", ...window,
    })));
    expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 201]);
    const sessions = await Promise.all(responses.map(async (r) => (await r.json() as { session: { id: string; checkInCode: string } }).session));
    expect(new Set(sessions.map((s) => s.id)).size).toBe(1);
    expect(new Set(sessions.map((s) => s.checkInCode)).size).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action='attendance.session.create'").get()?.count).toBe(1);
  });
  it.each(["10", "99"])("accepts boundary code %s with no coordinates", async (code) => {
    const session = await publish();
    sqlite.prepare("UPDATE attendance_sessions SET checkin_code=? WHERE id=?").run(code, session.id);
    const response = await checkIn(session.id, code);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ checkedIn: true, status: "present", accuracyBucket: null });
    expect(record()).toMatchObject({ status: "present", checkin_source: "code", marked_at: now, location_accuracy_bucket: null });
  });
  it.each(["09", "100", "", "xx", null, 42, "4", " 42"])("rejects malformed code %s without changing attendance", async (code) => {
    const session = await publish();
    const response = await checkIn(session.id, code);
    expect(response.status).toBe(400);
    expect(record()).toMatchObject({ status: "absent", checkin_source: "system", marked_at: now });
  });
  it("rejects a wrong code without leaking the correct code or adding success audit", async () => {
    const session = await publish();
    const wrong = session.checkInCode === "42" ? "43" : "42";
    const response = await checkIn(session.id, wrong);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "考勤码不正确，请重新输入" });
    expect(record()).toMatchObject({ status: "absent", checkin_source: "system" });
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action='attendance.checkin.code'").get()?.count).toBe(0);
  });
  it("enforces five failed attempts and a persisted 60-second lock, isolated by student", async () => {
    const session = await publish();
    const wrong = session.checkInCode === "42" ? "43" : "42";
    for (let i = 0; i < 4; i++) expect((await checkIn(session.id, wrong)).status).toBe(422);
    expect((await checkIn(session.id, wrong)).status).toBe(429);
    expect((await request("/api/attendance/check-in", "GET", undefined, "account-1")).status).toBe(200);
    expect((await checkIn(session.id, session.checkInCode)).status).toBe(429);
    expect((await checkIn(session.id, session.checkInCode, "account-2")).status).toBe(200);
    vi.setSystemTime(new Date(Date.parse(now) + 59_999));
    expect((await checkIn(session.id, session.checkInCode)).status).toBe(429);
    vi.setSystemTime(new Date(Date.parse(now) + 60_000));
    expect((await checkIn(session.id, session.checkInCode)).status).toBe(200);
  });
  it("counts simultaneous wrong attempts atomically", async () => {
    const session = await publish();
    const wrong = session.checkInCode === "42" ? "43" : "42";
    const results = await Promise.all(Array.from({ length: 8 }, () => checkIn(session.id, wrong)));
    expect(results.filter((r) => r.status === 422)).toHaveLength(4);
    expect(results.filter((r) => r.status === 429)).toHaveLength(4);
    expect((await checkIn(session.id, session.checkInCode)).status).toBe(429);
    expect(record()?.status).toBe("absent");
  });
  it("resets the failure window after 60 seconds and keeps sessions independent", async () => {
    const session = await publish();
    const wrong = session.checkInCode === "42" ? "43" : "42";
    for (let i = 0; i < 4; i++) await checkIn(session.id, wrong);
    vi.setSystemTime(new Date(Date.parse(now) + 60_000));
    expect((await checkIn(session.id, wrong)).status).toBe(422);
    const second = await publish("code", { period: "afternoon" });
    expect((await checkIn(second.id, second.checkInCode)).status).toBe(200);
  });
  it("records only one successful check-in and audit under concurrency and retry", async () => {
    const session = await publish();
    const responses = await Promise.all(Array.from({ length: 8 }, () => checkIn(session.id, session.checkInCode)));
    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action='attendance.checkin.code'").get()?.count).toBe(1);
    vi.setSystemTime(new Date(Date.parse(now) + 1000));
    const retry = await checkIn(session.id, "wrong");
    expect(await retry.json()).toMatchObject({ checkedIn: true, alreadyCheckedIn: true, markedAt: now });
    expect(record()?.marked_at).toBe(now);
  });
  it("never overwrites manually corrected status", async () => {
    const session = await publish();
    expect((await request(`/api/attendance/${session.id}`, "PUT", { records: [{ studentId: "student-1", status: "leave" }] })).status).toBe(200);
    expect((await checkIn(session.id, session.checkInCode)).status).toBe(409);
    expect(record()).toMatchObject({ status: "leave", checkin_source: "manual" });
  });
  it("protects a manual correction arriving between validation and the final write", async () => {
    const session = await publish();
    const originalBatch = env.DB.batch.bind(env.DB);
    env.DB.batch = async (statements) => {
      sqlite.prepare("UPDATE attendance_records SET status='leave',checkin_source='manual' WHERE session_id=? AND student_id='student-1'").run(session.id);
      return originalBatch(statements);
    };
    expect((await checkIn(session.id, session.checkInCode)).status).toBe(409);
    expect(record()).toMatchObject({ status: "leave", checkin_source: "manual" });
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action='attendance.checkin.code'").get()?.count).toBe(0);
  });
  it("rechecks a concurrently imposed lock in the final successful write", async () => {
    const session = await publish();
    const originalBatch = env.DB.batch.bind(env.DB);
    env.DB.batch = async (statements) => {
      sqlite.prepare("INSERT INTO attendance_code_attempts VALUES (?,'student-1',5,?,?)").run(session.id, now, "2026-10-13T00:16:00.000Z");
      return originalBatch(statements);
    };
    expect((await checkIn(session.id, session.checkInCode)).status).toBe(429);
    expect(record()?.status).toBe("absent");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action='attendance.checkin.code'").get()?.count).toBe(0);
  });
  it("does not admit a student missing from the published attendance records", async () => {
    const session = await publish();
    sqlite.exec("DELETE FROM attendance_records WHERE student_id='student-1'");
    expect((await checkIn(session.id, session.checkInCode)).status).toBe(403);
    expect(record()).toBeUndefined();
  });
  it.each(["account-3", "account-4", "owner", "classdesk-preview", ""])("rejects ineligible account %s", async (account) => {
    const session = await publish();
    expect([401, 403]).toContain((await checkIn(session.id, session.checkInCode, account)).status);
    expect(record()?.status).toBe("absent");
  });
  it.each(["account-1", "account-2", ""])("denies administrator code access for %s", async (account) => {
    await publish();
    expect([401, 403]).toContain((await request(`/api/attendance?date=${date}&period=morning`, "GET", undefined, account)).status);
  });
  it("omits the code from student tasks, preview responses, exports and audits", async () => {
    const session = await publish();
    for (const account of ["account-1", "account-2"]) {
      const response = await request("/api/attendance/check-in", "GET", undefined, account);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      const body = await response.json() as { tasks: Array<Record<string, unknown>> };
      expect(body.tasks[0]).toMatchObject({ id: session.id, mode: "code", checkedIn: false });
      expect(body.tasks[0]).not.toHaveProperty("checkInCode");
    }
    const preview = await request(`/api/attendance?date=${date}&period=morning`, "GET", undefined, "classdesk-preview");
    expect(preview.status).toBe(200);
    expect((await preview.json() as { session: Record<string, unknown> }).session).not.toHaveProperty("checkInCode");
    expect(await (await request("/api/attendance/export")).json()).not.toHaveProperty("checkInCode");
    const audits = sqlite.prepare("SELECT before_json, after_json, metadata_json FROM audit_events").all();
    expect(JSON.stringify(audits)).not.toContain("checkInCode");
    expect(JSON.stringify(audits)).not.toContain("checkin_code");
  });
  it.each(["before", "after", "completed"])("rejects %s the open window and preserves records", async (state) => {
    const session = await publish();
    if (state === "completed") sqlite.prepare("UPDATE attendance_sessions SET status='completed' WHERE id=?").run(session.id);
    else vi.setSystemTime(state === "before" ? "2026-10-12T23:59:59.000Z" : "2026-10-13T00:30:01.000Z");
    expect((await checkIn(session.id, session.checkInCode)).status).toBe(409);
    expect(record()?.status).toBe("absent");
    if (state === "after") expect(sqlite.prepare("SELECT status,completed_at FROM attendance_sessions WHERE id=?").get(session.id))
      .toMatchObject({ status: "completed", completed_at: window.closesAt });
  });
  it("keeps location validation authoritative even when a client submits a code mode", async () => {
    const session = await publish("geolocation", { centerLatitude: 36, centerLongitude: 120 });
    expect((await checkIn(session.id, "42", "account-1", { mode: "code" })).status).toBe(400);
    expect((await checkIn(session.id, "42", "account-1", { mode: "code", latitude: 36, longitude: 120.01, accuracy: 10 })).status).toBe(422);
    expect(record()?.status).toBe("absent");
  });
});

describe("0018 migration preserving existing attendance", () => {
  it("extends both constraints without altering any old columns, foreign keys or indexes", () => {
    expect(existsSync(migration)).toBe(true);
    const sqlite = new DatabaseSync(":memory:");
    try {
      applyMigrations(sqlite, true);
      sqlite.exec(`INSERT INTO accounts (id,role,identifier,email,display_name,password_hash) VALUES ('o','owner','o','o@example.test','合成班长','unused');
        INSERT INTO accounts (id,role,identifier,student_number,display_name,password_hash) VALUES ('a','student','20990001','20990001','合成学生','unused');
        INSERT INTO students (id,account_id,gender,group_number,attendance_order) VALUES ('s','a','unspecified',1,1);`);
      for (const [i, source] of ["manual", "geolocation", "system"].entries()) {
        sqlite.prepare("INSERT INTO attendance_sessions (id,attendance_date,period,status,completed_at,completed_by,created_at,updated_at,mode,checkin_opens_at,checkin_closes_at,checkin_center_latitude,checkin_center_longitude,checkin_center_label) VALUES (?,?, 'morning','completed',?,'o',?, ?, ?, ?, ?,36,120,'合成地点')")
          .run(`old-${i}`, `2026-10-0${i + 1}`, now, now, now, i === 0 ? "manual" : "geolocation", window.opensAt, window.closesAt);
        sqlite.prepare("INSERT INTO attendance_records (session_id,student_id,status,marked_by,marked_at,checkin_source,location_accuracy_bucket) VALUES (?,'s',?,'o',?,?,?)")
          .run(`old-${i}`, ["present", "leave", "absent"][i], now, source, source === "geolocation" ? "high" : null);
      }
      const sessions = sqlite.prepare("SELECT * FROM attendance_sessions ORDER BY id").all();
      const records = sqlite.prepare("SELECT * FROM attendance_records ORDER BY session_id").all();
      const indexSchema = () => sqlite.prepare("SELECT name,sql FROM sqlite_master WHERE type='index' AND tbl_name IN ('attendance_sessions','attendance_records') AND sql IS NOT NULL ORDER BY name").all()
        .map((row) => ({ name: row.name, sql: String(row.sql).replace(/\s+/g, " ") }));
      const schema = indexSchema();
      sqlite.exec("BEGIN");
      sqlite.exec(readFileSync(migration, "utf8"));
      sqlite.exec("COMMIT");
      const oldColumns = (rows: typeof sessions, baseline: typeof sessions) => rows.map((row, i) => Object.fromEntries(Object.keys(baseline[i]).map((key) => [key, row[key]])));
      expect(oldColumns(sqlite.prepare("SELECT * FROM attendance_sessions ORDER BY id").all(), sessions)).toEqual(sessions);
      expect(oldColumns(sqlite.prepare("SELECT * FROM attendance_records ORDER BY session_id").all(), records)).toEqual(records);
      expect(indexSchema()).toEqual(schema);
      expect(sqlite.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(() => sqlite.exec("UPDATE attendance_sessions SET mode='invalid' WHERE id='old-0'")).toThrow();
      expect(() => sqlite.exec("UPDATE attendance_records SET checkin_source='invalid'")).toThrow();
      expect(() => sqlite.exec("INSERT INTO attendance_records (session_id,student_id,status,marked_at) VALUES ('missing','s','present','now')")).toThrow();
      sqlite.exec("DELETE FROM attendance_sessions WHERE id='old-0'");
      expect(sqlite.prepare("SELECT * FROM attendance_records WHERE session_id='old-0'").all()).toEqual([]);
    } finally { sqlite.close(); }
  });
});
