import { afterEach, describe, expect, it, vi } from "vitest";

import { handleAttendanceRoute } from "./routes";

type Statement = { sql: string; args: unknown[] };

afterEach(() => vi.unstubAllGlobals());

function database(
  role: "owner" | "teacher" | "student" | null,
  students: Array<Record<string, unknown>> = [],
  sessionExists = true,
  records: Array<Record<string, unknown>> = [],
  sessionOverride: Record<string, unknown> = {},
  hasManualAttendanceEdits = false,
) {
  const statements: Statement[] = [];
  const account = role ? {
    id: `${role}-account`, role, identifier: `${role}@classdesk.test`,
    display_name: role === "teacher" ? "老师" : "班长", session_id: "session-1",
    group_number: null, is_group_leader: 0, last_seen_at: new Date().toISOString(),
  } : null;
  const session = sessionExists ? {
    id: "attendance-session-1", attendance_date: "2026-09-18", period: "morning",
    completed_at: null as string | null, completed_by: null, status: "open", mode: "manual",
    checkin_closes_at: null as string | null,
    ...sessionOverride,
  } : null;
  const db = {
    prepare(sql: string) {
      const statement = {
        sql,
        args: [] as unknown[],
        bind(...args: unknown[]) { statement.args = args; return statement; },
        first() {
          if (sql.includes("FROM sessions")) return Promise.resolve(account);
          if (sql.includes("FROM attendance_sessions")) return Promise.resolve(session);
          if (sql.includes("FROM audit_events")) return Promise.resolve(hasManualAttendanceEdits ? { id: "manual-edit" } : null);
          if (sql.includes("FROM students") && sql.includes("accounts.id")) return Promise.resolve(students[0] ?? null);
          if (sql.includes("FROM attendance_records")) return Promise.resolve(records[0] ?? null);
          return Promise.resolve(null);
        },
        all() {
          if (sql.includes("SELECT id, checkin_closes_at FROM attendance_sessions")) {
            return Promise.resolve({ results: session?.mode === "geolocation" && session.status === "open"
              && typeof session.checkin_closes_at === "string" && session.checkin_closes_at <= String(statement.args[0]) ? [session] : [] });
          }
          if (sql.includes("FROM attendance_sessions")) return Promise.resolve({ results: session ? [session] : [] });
          if (sql.includes("FROM students")) return Promise.resolve({ results: sql.includes("accounts.is_active = 1") ? students.filter((student) => student.is_active === 1) : students });
          if (sql.includes("FROM attendance_records")) return Promise.resolve({ results: records });
          return Promise.resolve({ results: [] });
        },
        run() { return Promise.resolve({ success: true }); },
      };
      statements.push(statement);
      return statement;
    },
    batch(batchStatements: Array<unknown>) {
      for (const value of batchStatements) {
        const statement = value as Statement;
        if (statement.sql.includes("UPDATE attendance_sessions") && statement.sql.includes("completed_by = NULL") && session) {
          session.status = "completed";
          session.completed_at = statement.args[0] as string;
        }
        if (statement.sql.includes("INSERT INTO attendance_records") && (statement.sql.includes("'geolocation'") || statement.args[5] === "geolocation")) {
          records[0] = {
            student_id: statement.args[1], status: "present", marked_at: statement.args[3],
            checkin_source: "geolocation", location_accuracy_bucket: statement.args[4],
          };
        }
      }
      return Promise.resolve([]);
    },
  } as unknown as D1Database;
  return { db, statements };
}

const studentRows = [
  {
    id: "student-1", display_name: "学生甲", student_number: "20230001", group_number: 1,
    exam_preparation: 0, attendance_order: 1, is_active: 1,
  },
  {
    id: "student-2", display_name: "学生乙", student_number: "20230002", group_number: 6,
    exam_preparation: 1, attendance_order: 2, is_active: 1,
  },
];

describe("attendance routes", () => {
  it("archives an expired check-in before returning the manager view", async () => {
    const fixture = database("owner", [], true, [], { mode: "geolocation", checkin_closes_at: "2026-10-08T00:30:00.000Z" });
    const response = await handleAttendanceRoute(new Request("https://classdesk.test/api/attendance?date=2026-09-18&period=morning", {
      headers: { Cookie: "classdesk_session=owner" },
    }), { DB: fixture.db } as Env);
    expect(response?.status).toBe(200);
    expect((await response?.json() as { session: { status: string } }).session.status).toBe("completed");
    expect(fixture.statements.some(({ args }) => args.includes("attendance.session.auto_complete"))).toBe(true);
  });

  it.each([false, true])("keeps completed sessions closed when saving corrections (changed=%s)", async (changed) => {
    const { db, statements } = database("owner", studentRows, true, [{ student_id: "student-1", status: "present" }], {
      status: "completed", completed_at: "2026-10-08T00:30:00.000Z", completed_by: "owner-account",
    });
    const response = await handleAttendanceRoute(new Request("https://classdesk.test/api/attendance/attendance-session-1", {
      method: "PUT",
      headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=owner", "Content-Type": "application/json" },
      body: JSON.stringify({ completed: false, records: [{ studentId: "student-1", status: changed ? "leave" : "present" }] }),
    }), { DB: db } as Env);
    expect(response?.status).toBe(200);
    expect(statements.some(({ sql }) => sql.includes("UPDATE attendance_sessions"))).toBe(false);
    expect(statements.some(({ sql }) => sql.includes("UPDATE attendance_records"))).toBe(changed);
  });

  it.each([null, "student"] as const)("protects attendance exports and template exemptions for role %s", async (role) => {
    const fixture = database(role);
    const headers = { Cookie: "classdesk_session=test", Origin: "https://classdesk.test", "Content-Type": "application/json" };
    const exportResponse = await handleAttendanceRoute(new Request("https://classdesk.test/api/attendance/export", { headers }), { DB: fixture.db } as Env);
    const policyResponse = await handleAttendanceRoute(new Request("https://classdesk.test/api/attendance/template-policy", { method: "POST", headers, body: JSON.stringify({ studentNumbers: ["20230002"] }) }), { DB: fixture.db } as Env);
    expect(exportResponse?.status).toBe(role ? 403 : 401);
    expect(policyResponse?.status).toBe(role ? 403 : 401);
    expect(fixture.statements.some((statement) => statement.sql.includes("INSERT INTO app_settings"))).toBe(false);
  });

  it("omits disabled students from the current list without deleting history", async () => {
    const fixture = database("owner", [...studentRows, { ...studentRows[0], id: "disabled", display_name: "停用模拟学生", is_active: 0 }]);
    const response = await handleAttendanceRoute(new Request("https://classdesk.test/api/attendance?date=2026-09-18&period=morning", {
      headers: { Cookie: "classdesk_session=test" },
    }), { DB: fixture.db } as Env);
    expect(response?.status).toBe(200);
    const body = await response!.json() as { students: Array<{id:string}> };
    expect(body.students.map((student) => student.id)).not.toContain("disabled");
    expect(fixture.statements.some(({ sql }) => /DELETE|UPDATE/.test(sql))).toBe(false);
  });

  it("does not add disabled students when creating a new session", async () => {
    const fixture = database("owner", [...studentRows, { ...studentRows[0], id: "disabled", is_active: 0 }], false);
    const response = await handleAttendanceRoute(new Request("https://classdesk.test/api/attendance/sessions", {
      method: "POST", headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=test", "Content-Type": "application/json" },
      body: JSON.stringify({ date: "2026-10-06", period: "morning" }),
    }), { DB: fixture.db } as Env);
    expect(response?.status).toBe(201);
    expect(fixture.statements.filter(({sql})=>sql.includes("INSERT INTO attendance_records")).some(({args})=>args.includes("disabled"))).toBe(false);
  });

  it("rejects invalid export date ranges before reading attendance records", async () => {
    const fixture = database("owner");
    for (const params of ["?start=2026-10-06", "?start=2026-10-06&end=2026-10-05", "?start=bad&end=2026-10-05"]) {
      const response = await handleAttendanceRoute(new Request(`https://classdesk.test/api/attendance/export${params}`, { headers: { Cookie: "classdesk_session=test" } }), { DB: fixture.db } as Env);
      expect(response?.status).toBe(400);
    }
    expect(fixture.statements.some((statement) => statement.sql.includes("FROM attendance_records"))).toBe(false);
  });

  it("stores template exclusions without altering student profiles or historical attendance", async () => {
    const fixture = database("teacher");
    const response = await handleAttendanceRoute(new Request("https://classdesk.test/api/attendance/template-policy", {
      method: "POST", headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=test", "Content-Type": "application/json" },
      body: JSON.stringify({ studentNumbers: ["20230002", "20230002"] }),
    }), { DB: fixture.db } as Env);
    expect(response?.status).toBe(200);
    const update = fixture.statements.find((statement) => statement.sql.includes("INSERT INTO app_settings"));
    expect(JSON.parse(update!.args[0] as string).studentNumbers).toEqual(["20230002"]);
    expect(fixture.statements.some((statement) => /UPDATE students|DELETE FROM attendance|UPDATE attendance_records/.test(statement.sql))).toBe(false);
  });
  it.each(["owner", "teacher"] as const)("allows %s to delete one session and audit the deletion", async (role) => {
    const fixture = database(role);
    const batch = vi.spyOn(fixture.db, "batch");
    const response = await handleAttendanceRoute(new Request("https://classdesk.test/api/attendance/attendance-session-1", {
      method: "DELETE", headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=test" },
    }), { DB: fixture.db } as Env);
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ ok: true });
    const deletion = fixture.statements.find((statement) => statement.sql.includes("DELETE FROM attendance_sessions"));
    expect(deletion?.sql).toContain("WHERE id = ?1");
    expect(deletion?.args).toEqual(["attendance-session-1"]);
    const audit = fixture.statements.find((statement) => statement.sql.includes("INSERT INTO audit_events"));
    expect(audit?.args).toContain("attendance.session.delete");
    expect(audit?.args).toContain("attendance-session-1");
    expect(batch).toHaveBeenCalledWith([deletion, audit]);
  });

  it.each([null, "student"] as const)("rejects attendance deletion for role %s", async (role) => {
    const fixture = database(role);
    const response = await handleAttendanceRoute(new Request("https://classdesk.test/api/attendance/attendance-session-1", {
      method: "DELETE", headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=test" },
    }), { DB: fixture.db } as Env);
    expect(response?.status).toBe(role ? 403 : 401);
    expect(fixture.statements.some((statement) => statement.sql.includes("DELETE FROM attendance_sessions"))).toBe(false);
  });

  it("rejects cross-origin deletion and returns 404 for a missing session", async () => {
    const fixture = database("owner", [], false);
    const request = (origin: string) => new Request("https://classdesk.test/api/attendance/missing", {
      method: "DELETE", headers: { Origin: origin, Cookie: "classdesk_session=test" },
    });
    expect((await handleAttendanceRoute(request("https://other.test"), { DB: fixture.db } as Env))?.status).toBe(403);
    expect((await handleAttendanceRoute(request("https://classdesk.test"), { DB: fixture.db } as Env))?.status).toBe(404);
    expect(fixture.statements.some((statement) => statement.sql.includes("DELETE FROM attendance_sessions"))).toBe(false);
  });

  it("returns the public map key and same-origin proxy URL to managers only", async () => {
    const manager = database("owner");
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/map-config", {
        headers: { Cookie: "classdesk_session=owner" },
      }),
      { DB: manager.db, AMAP_JS_API_KEY: "test-public-key", AMAP_JS_API_SECURITY_CODE: "private-code" } as Env,
    );
    expect(response?.status).toBe(200);
    const config = await response?.json();
    expect(config).toEqual({
      key: "test-public-key",
      serviceHost: "https://classdesk.test/_AMapService",
    });
    expect(config).not.toHaveProperty("securityJsCode");

    const student = database("student");
    const forbidden = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/map-config", {
        headers: { Cookie: "classdesk_session=student" },
      }),
      { DB: student.db, AMAP_JS_API_KEY: "test-public-key" } as Env,
    );
    expect(forbidden?.status).toBe(403);
  });

  it("proxies only supported Amap geocoding paths and keeps the security code server-side", async () => {
    const manager = database("teacher");
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response("{\"status\":\"1\"}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/_AMapService/v3/geocode/geo?address=Weifang", {
        headers: { Cookie: "classdesk_session=teacher" },
      }),
      { DB: manager.db, AMAP_JS_API_SECURITY_CODE: "private-code" } as Env,
    );
    expect(response?.status).toBe(200);
    expect(await response?.text()).toContain("\"status\":\"1\"");
    expect(String(fetchMock.mock.calls[0][0])).toContain("https://restapi.amap.com/v3/geocode/geo?");
    expect(String(fetchMock.mock.calls[0][0])).toContain("jscode=private-code");

    const blocked = await handleAttendanceRoute(
      new Request("https://classdesk.test/_AMapService/v3/anything?url=https://example.com", {
        headers: { Cookie: "classdesk_session=teacher" },
      }),
      { DB: manager.db, AMAP_JS_API_SECURITY_CODE: "private-code" } as Env,
    );
    expect(blocked?.status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("requires an owner or teacher", async () => {
    const signedOut = database(null);
    const signedOutResponse = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance?date=2026-09-18&period=morning"),
      { DB: signedOut.db } as Env,
    );
    expect(signedOutResponse?.status).toBe(401);

    const student = database("student");
    const studentResponse = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance?date=2026-09-18&period=morning", { headers: { Cookie: "classdesk_session=student" } }),
      { DB: student.db } as Env,
    );
    expect(studentResponse?.status).toBe(403);
  });

  it("lets a student check in from an open location session without persisting their coordinates", async () => {
    const now = new Date();
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    const opensAt = new Date(now.valueOf() - 60_000).toISOString();
    const closesAt = new Date(now.valueOf() + 600_000).toISOString();
    const { db, statements } = database("student", studentRows, true, [], {
      attendance_date: date, mode: "geolocation", checkin_opens_at: opensAt,
      checkin_closes_at: closesAt, checkin_center_latitude: 36, checkin_center_longitude: 120,
      checkin_radius_m: 75,
    });
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/attendance-session-1/check-in", {
        method: "POST",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=student", "Content-Type": "application/json" },
        body: JSON.stringify({ latitude: 36, longitude: 120, accuracy: 18 }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ checkedIn: true, status: "present", accuracyBucket: "high" });
    const recordWrite = statements.find(({ sql }) => sql.includes("UPDATE attendance_records") || sql.includes("INSERT INTO attendance_records"));
    expect(recordWrite).toBeDefined();
    expect(recordWrite?.sql).not.toContain("latitude");
    expect(recordWrite?.args).not.toContain(36);
    expect(recordWrite?.args).not.toContain(120);
  });

  it("returns the configured center with active tasks for student location sampling", async () => {
    const now = new Date();
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    const { db } = database("student", studentRows, true, [], {
      attendance_date: date, mode: "geolocation", checkin_opens_at: new Date(now.valueOf() - 60_000).toISOString(),
      checkin_closes_at: new Date(now.valueOf() + 600_000).toISOString(),
      checkin_center_latitude: 36, checkin_center_longitude: 120, checkin_radius_m: 75,
    });
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/check-in", { headers: { Cookie: "classdesk_session=student" } }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(200);
    const body = await response?.json() as { tasks: Array<Record<string, unknown>> };
    expect(body.tasks).toHaveLength(1);
    expect(body.tasks[0]).toMatchObject({ centerLatitude: 36, centerLongitude: 120 });
  });

  it("does not let a manager use the student check-in endpoint", async () => {
    const { db } = database("teacher", studentRows, true, [], { mode: "geolocation" });
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/attendance-session-1/check-in", {
        method: "POST",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=teacher", "Content-Type": "application/json" },
        body: JSON.stringify({ latitude: 36, longitude: 120, accuracy: 20 }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(403);
  });

  it("rejects an inaccurate location without writing a check-in record", async () => {
    const now = new Date();
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    const { db, statements } = database("student", studentRows, true, [], {
      attendance_date: date, mode: "geolocation", checkin_opens_at: new Date(now.valueOf() - 60_000).toISOString(),
      checkin_closes_at: new Date(now.valueOf() + 600_000).toISOString(),
      checkin_center_latitude: 36, checkin_center_longitude: 120, checkin_radius_m: 75,
    });
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/attendance-session-1/check-in", {
        method: "POST",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=student", "Content-Type": "application/json" },
        body: JSON.stringify({ latitude: 36, longitude: 120, accuracy: 151 }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(422);
    expect((await response?.json() as { error?: string }).error).toContain("定位精度不足");
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO attendance_records"))).toBe(false);
  });

  it("explains out-of-range distance and accuracy without recording attendance", async () => {
    const now = new Date();
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    const { db, statements } = database("student", studentRows, true, [], {
      attendance_date: date, mode: "geolocation", checkin_opens_at: new Date(now.valueOf() - 60_000).toISOString(),
      checkin_closes_at: new Date(now.valueOf() + 600_000).toISOString(),
      checkin_center_latitude: 36, checkin_center_longitude: 120, checkin_radius_m: 75,
    });
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/attendance-session-1/check-in", {
        method: "POST",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=student", "Content-Type": "application/json" },
        body: JSON.stringify({ latitude: 36, longitude: 120.002, accuracy: 30, centerLongitude: 120.002 }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(422);
    const body = await response?.json() as { error?: string };
    expect(body.error).toContain("距签到中心约 180 米");
    expect(body.error).toContain("报告定位误差约 30 米");
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO attendance_records"))).toBe(false);
  });

  it("returns an existing successful check-in without overwriting it", async () => {
    const { db, statements } = database("student", studentRows, true, [{
      student_id: "student-1", status: "present", marked_at: "2026-09-28T01:00:00.000Z",
      checkin_source: "geolocation", location_accuracy_bucket: "high",
    }], { mode: "geolocation" });
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/attendance-session-1/check-in", {
        method: "POST",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=student", "Content-Type": "application/json" },
        body: JSON.stringify({ latitude: 0, longitude: 0, accuracy: 100 }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ checkedIn: true, alreadyCheckedIn: true });
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO attendance_records"))).toBe(false);
  });

  it("does not create an attendance record for exam-preparation students after the exclusion date", async () => {
    const { db, statements } = database("teacher", studentRows, false);
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/sessions", {
        method: "POST",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=teacher", "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-09-18", period: "morning" }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(201);
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO attendance_sessions"))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO attendance_records"))).toBe(true);
    const recordInserts = statements.filter(({ sql }) => sql.includes("INSERT INTO attendance_records"));
    expect(recordInserts).toHaveLength(1);
    expect(recordInserts[0].args).toContain("student-1");
    expect(recordInserts[0].args).not.toContain("student-2");
  });

  it("publishes a location session with unconfirmed attendance rows", async () => {
    const { db, statements } = database("teacher", studentRows, false);
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/sessions", {
        method: "POST",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=teacher", "Content-Type": "application/json" },
        body: JSON.stringify({
          date: "2026-09-18", period: "morning", mode: "geolocation",
          opensAt: "2026-09-18T00:00:00.000Z", closesAt: "2026-09-18T01:00:00.000Z",
          centerLatitude: 36, centerLongitude: 120, centerLabel: "教学楼签到点",
        }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(201);
    expect(await response?.json()).toMatchObject({ session: { mode: "geolocation", radiusMeters: 75 } });
    const sessionInsert = statements.find(({ sql }) => sql.includes("INSERT INTO attendance_sessions"));
    expect(sessionInsert?.args).toContain(36);
    expect(sessionInsert?.args).toContain(120);
    expect(sessionInsert?.args).toContain("教学楼签到点");
    const recordInsert = statements.find(({ sql }) => sql.includes("INSERT INTO attendance_records"));
    expect(recordInsert?.args).toContain("absent");
    expect(recordInsert?.args).toContain("system");
  });

  it("converts an untouched legacy roll-call session to location check-in", async () => {
    const { db, statements } = database("teacher", studentRows, true);
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/sessions", {
        method: "POST",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=teacher", "Content-Type": "application/json" },
        body: JSON.stringify({
          date: "2026-09-18", period: "morning", mode: "geolocation",
          opensAt: "2026-09-18T00:00:00.000Z", closesAt: "2026-09-18T01:00:00.000Z",
          centerLatitude: 36, centerLongitude: 120,
        }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ session: { mode: "geolocation" } });
    expect(statements.some(({ sql }) => sql.includes("UPDATE attendance_sessions") && sql.includes("mode = 'geolocation'"))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes("UPDATE attendance_records") && sql.includes("status = 'absent'"))).toBe(true);
  });

  it("keeps a manually edited roll-call session unchanged", async () => {
    const { db, statements } = database("teacher", studentRows, true, [], {}, true);
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/sessions", {
        method: "POST",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=teacher", "Content-Type": "application/json" },
        body: JSON.stringify({
          date: "2026-09-18", period: "morning", mode: "geolocation",
          opensAt: "2026-09-18T00:00:00.000Z", closesAt: "2026-09-18T01:00:00.000Z",
          centerLatitude: 36, centerLongitude: 120,
        }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(409);
    expect((await response?.json() as { error?: string }).error).toContain("已有人工点名修改");
    expect(statements.some(({ sql }) => sql.includes("UPDATE attendance_sessions"))).toBe(false);
  });

  it("saves a batch of statuses and completion with an audit event", async () => {
    const { db, statements } = database("owner", studentRows, true, [
      { student_id: "student-1", status: "present" },
    ]);
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/attendance-session-1", {
        method: "PUT",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=owner", "Content-Type": "application/json" },
        body: JSON.stringify({
          completed: true,
          records: [{ studentId: "student-1", status: "leave" }],
        }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(200);
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO audit_events"))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes("UPDATE attendance_sessions"))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes("UPDATE attendance_records"))).toBe(true);
  });

  it("inserts a missing record instead of silently updating zero rows", async () => {
    const { db, statements } = database("owner", studentRows);
    const response = await handleAttendanceRoute(
      new Request("https://classdesk.test/api/attendance/attendance-session-1", {
        method: "PUT",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=owner", "Content-Type": "application/json" },
        body: JSON.stringify({ records: [{ studentId: "student-1", status: "leave" }] }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(200);
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO attendance_records"))).toBe(true);
  });
});
