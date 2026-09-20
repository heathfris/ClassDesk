import { describe, expect, it } from "vitest";

import { handleAttendanceRoute } from "./routes";

type Statement = { sql: string; args: unknown[] };

function database(
  role: "owner" | "teacher" | "student" | null,
  students: Array<Record<string, unknown>> = [],
  sessionExists = true,
  records: Array<Record<string, unknown>> = [],
) {
  const statements: Statement[] = [];
  const account = role ? {
    id: `${role}-account`, role, identifier: `${role}@classdesk.test`,
    display_name: role === "teacher" ? "老师" : "班长", session_id: "session-1",
    group_number: null, is_group_leader: 0,
  } : null;
  const session = sessionExists ? {
    id: "attendance-session-1", attendance_date: "2026-09-18", period: "morning",
    completed_at: null, completed_by: null,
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
          return Promise.resolve(null);
        },
        all() {
          if (sql.includes("FROM students")) return Promise.resolve({ results: students });
          if (sql.includes("FROM attendance_records")) return Promise.resolve({ results: records });
          return Promise.resolve({ results: [] });
        },
        run() { return Promise.resolve({ success: true }); },
      };
      statements.push(statement);
      return statement;
    },
    batch(_batchStatements: Array<unknown>) {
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
