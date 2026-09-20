import { describe, expect, it } from "vitest";

import { handleStudentRoute } from "./routes";

type Statement = { sql: string; args: unknown[] };

function database(role: "owner" | "teacher" | "student" | null, rows: Array<Record<string, unknown>> = []) {
  const statements: Statement[] = [];
  const account = role ? {
    id: `${role}-account`, role, identifier: `${role}@classdesk.test`,
    display_name: role === "teacher" ? "老师" : "班长", session_id: "session-1",
    group_number: null, is_group_leader: 0,
  } : null;
  const db = {
    prepare(sql: string) {
      const statement = { sql, args: [] as unknown[] };
      statements.push(statement);
      return {
        bind(...args: unknown[]) { statement.args = args; return this; },
        first() {
          if (sql.includes("FROM sessions")) return Promise.resolve(account);
          if (sql.includes("FROM accounts WHERE identifier")) return Promise.resolve(null);
          if (sql.includes("FROM students WHERE attendance_order")) return Promise.resolve(null);
          if (sql.includes("WHERE students.id")) return Promise.resolve({
            id: "student-1", account_id: "student-account", display_name: "学生甲", student_number: "20230001",
            gender: "female", group_number: 1, is_group_leader: 0, default_assignment_expected: 1,
            exam_preparation: 0, non_submission_reason: null, attendance_order: 1,
            in_completion_ledger: 1, ledger_blank_from: null, is_active: 1,
          });
          return Promise.resolve(null);
        },
        all() { return Promise.resolve({ results: rows }); },
        run() { return Promise.resolve({ success: true }); },
      };
    },
    batch() { return Promise.resolve([]); },
  } as unknown as D1Database;
  return { db, statements };
}

const input = {
  name: "学生乙", studentNumber: "20230002", gender: "female", groupNumber: 2,
  isGroupLeader: false, defaultAssignmentExpected: false, examPreparation: false,
  nonSubmissionReason: "long_term_leave", attendanceOrder: 2,
  inCompletionLedger: false, ledgerBlankFrom: null,
};

describe("student management routes", () => {
  it("requires a signed-in teacher or owner", async () => {
    const signedOut = database(null);
    const signedOutResponse = await handleStudentRoute(new Request("https://classdesk.test/api/students"), { DB: signedOut.db } as Env);
    expect(signedOutResponse?.status).toBe(401);

    const student = database("student");
    const studentResponse = await handleStudentRoute(new Request("https://classdesk.test/api/students", { headers: { Cookie: "classdesk_session=student" } }), { DB: student.db } as Env);
    expect(studentResponse?.status).toBe(403);
  });

  it("returns a teacher-visible roster without password data", async () => {
    const { db } = database("teacher", [{
      id: "student-1", name: "学生甲", studentNumber: "20230001", gender: "female", groupNumber: 1,
      isGroupLeader: 0, defaultAssignmentExpected: 1, examPreparation: 0,
      nonSubmissionReason: null, attendanceOrder: 1, isActive: 1,
    }]);
    const response = await handleStudentRoute(new Request("https://classdesk.test/api/students", { headers: { Cookie: "classdesk_session=teacher" } }), { DB: db } as Env);
    expect(response?.status).toBe(200);
    expect(JSON.stringify(await response?.json())).not.toContain("password");
  });

  it("creates a student with an initial password hash and an audit event", async () => {
    const { db, statements } = database("owner");
    const response = await handleStudentRoute(new Request("https://classdesk.test/api/students", {
      method: "POST", headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=owner", "Content-Type": "application/json" }, body: JSON.stringify(input),
    }), { DB: db } as Env);
    expect(response?.status).toBe(201);
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO accounts"))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO students"))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO audit_events"))).toBe(true);
  });

  it("revokes the edited student's sessions when the student number changes", async () => {
    const { db, statements } = database("teacher");
    const response = await handleStudentRoute(new Request("https://classdesk.test/api/students/student-1", {
      method: "PUT", headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=teacher", "Content-Type": "application/json" }, body: JSON.stringify({ ...input, studentNumber: "20230003" }),
    }), { DB: db } as Env);
    expect(response?.status).toBe(200);
    expect(statements.some(({ sql }) => sql.includes("UPDATE accounts SET identifier"))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes("UPDATE sessions SET revoked_at"))).toBe(true);
  });

  it("stores the completion-ledger membership and blank date", async () => {
    const { db, statements } = database("owner");
    const response = await handleStudentRoute(new Request("https://classdesk.test/api/students/student-1", {
      method: "PUT", headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=owner", "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, defaultAssignmentExpected: true, nonSubmissionReason: null, inCompletionLedger: true, ledgerBlankFrom: "2026-09-15" }),
    }), { DB: db } as Env);
    expect(response?.status).toBe(200);
    const update = statements.find(({ sql }) => sql.includes("in_completion_ledger = ?8"));
    expect(update?.args).toContain("2026-09-15");
    expect(update?.args).toContain(1);
  });

  it("rejects a blank date for a student outside the ledger", async () => {
    const { db } = database("owner");
    const response = await handleStudentRoute(new Request("https://classdesk.test/api/students/student-1", {
      method: "PUT", headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=owner", "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, defaultAssignmentExpected: true, nonSubmissionReason: null, inCompletionLedger: false, ledgerBlankFrom: "2026-09-15" }),
    }), { DB: db } as Env);
    expect(response?.status).toBe(400);
  });
});
