import { describe, expect, it } from "vitest";

import { handleLedgerRoute, materializeCompletionLedger } from "./routes";
import { defaultLedgerSettings } from "./domain";

type Statement = { sql: string; args: unknown[] };

function database(
  role: "owner" | "teacher" | "student" | null,
  options: {
    students?: Array<Record<string, unknown>>;
    submissions?: Array<Record<string, unknown>>;
    expired?: Array<Record<string, unknown>>;
    blocks?: Array<Record<string, unknown>>;
    marks?: Array<Record<string, unknown>>;
    setting?: string | null;
  } = {},
) {
  const statements: Statement[] = [];
  const account = role ? {
    id: `${role}-account`, role, identifier: `${role}@classdesk.test`,
    display_name: role === "teacher" ? "老师" : "班长", session_id: "session-1",
    group_number: null, is_group_leader: 0,
  } : null;
  const db = {
    prepare(sql: string) {
      const statement = {
        sql,
        args: [] as unknown[],
        bind(...args: unknown[]) { statement.args = args; return statement; },
        first() {
          if (sql.includes("FROM sessions")) return Promise.resolve(account);
          if (sql.includes("FROM app_settings")) {
            return Promise.resolve(options.setting == null ? null : { value: options.setting });
          }
          if (sql.includes("FROM completion_ledger_blocks")) {
            const ledgerOn = statement.args[0];
            const found = (options.blocks ?? []).find((block) => block.ledger_on === ledgerOn);
            return Promise.resolve(found ? { id: found.id, source: found.source } : null);
          }
          return Promise.resolve(null);
        },
        all() {
          if (sql.includes("FROM students")) return Promise.resolve({ results: options.students ?? [] });
          if (sql.includes("DISTINCT submissions.student_id")) return Promise.resolve({ results: options.submissions ?? [] });
          if (sql.includes("DISTINCT assigned_on")) return Promise.resolve({ results: options.expired ?? [] });
          if (sql.includes("FROM completion_ledger_blocks")) return Promise.resolve({
            results: sql.includes("source = 'auto'")
              ? (options.blocks ?? []).filter((block) => block.source === "auto")
              : (options.blocks ?? []),
          });
          if (sql.includes("FROM completion_ledger_marks")) return Promise.resolve({ results: options.marks ?? [] });
          return Promise.resolve({ results: [] });
        },
        run() { return Promise.resolve({ success: true, meta: { changes: 1 } }); },
      };
      statements.push(statement);
      return statement;
    },
    batch(_batchStatements: Array<unknown>) { return Promise.resolve([]); },
  } as unknown as D1Database;
  return { db, statements };
}

const studentRows = [
  { id: "s1", display_name: "学生甲", attendance_order: 1, ledger_blank_from: null },
  { id: "s2", display_name: "学生乙", attendance_order: 2, ledger_blank_from: "2026-09-15" },
];

describe("completion ledger routes", () => {
  it("requires an owner or teacher", async () => {
    const signedOut = database(null);
    const signedOutResponse = await handleLedgerRoute(
      new Request("https://classdesk.test/api/completion-ledger"),
      { DB: signedOut.db } as Env,
    );
    expect(signedOutResponse?.status).toBe(401);

    const student = database("student");
    const studentResponse = await handleLedgerRoute(
      new Request("https://classdesk.test/api/completion-ledger", { headers: { Cookie: "classdesk_session=student" } }),
      { DB: student.db } as Env,
    );
    expect(studentResponse?.status).toBe(403);
  });

  it("returns columns, blocks, marks, and a rendered header", async () => {
    const { db } = database("teacher", {
      students: studentRows,
      expired: [{ assigned_on: "2026-09-15", kind: "练习" }],
      submissions: [{ student_id: "s1", assigned_on: "2026-09-15", kind: "练习" }],
      blocks: [{ id: "block-1", ledger_on: "2026-09-15", source: "auto" }],
      marks: [
        { ledger_on: "2026-09-15", kind: "练习", student_id: "s1", mark: "submitted" },
        { ledger_on: "2026-09-15", kind: "练习", student_id: "s2", mark: "null" },
      ],
      setting: JSON.stringify({
        template: "{className} 班 教员：{teacher} 班主任： {headTeacher}",
        values: { className: "23 数媒春", timeRange: "08：00-18：00", teacher: "张老师", headTeacher: "李老师" },
      }),
    });
    const response = await handleLedgerRoute(
      new Request("https://classdesk.test/api/completion-ledger", { headers: { Cookie: "classdesk_session=teacher" } }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(200);
    const body = await response?.json() as Record<string, unknown>;
    expect(body.header).toBe("23 数媒春 班 教员：张老师 班主任： 李老师");
    expect(body.filename).toBe("23 数媒春-学术指标作业完成率.xlsx");
    expect(body.columns).toEqual([
      { studentId: "s1", name: "学生甲", attendanceOrder: 1 },
      { studentId: "s2", name: "学生乙", attendanceOrder: 2 },
    ]);
    expect(body.blocks).toEqual([{
      ledgerOn: "2026-09-15",
      marks: { 练习: { s1: "submitted", s2: "null" }, 作业: {} },
    }]);
  });

  it("writes the missing block and marks when a task has expired", async () => {
    const { db, statements } = database("owner", {
      students: studentRows,
      expired: [{ assigned_on: "2026-09-15", kind: "练习" }, { assigned_on: "2026-09-15", kind: "作业" }],
      submissions: [{ student_id: "s1", assigned_on: "2026-09-15", kind: "练习" }],
    });
    await materializeCompletionLedger(db, new Date("2026-09-20T00:00:00.000Z"));
    expect(statements.some(({ sql }) => sql.includes("INSERT OR IGNORE INTO completion_ledger_blocks"))).toBe(true);
    const marks = statements.filter(({ sql }) => sql.includes("INSERT INTO completion_ledger_marks"));
    expect(marks.some(({ args }) => args.includes("s1") && args.includes("submitted"))).toBe(true);
    expect(marks.some(({ args }) => args.includes("s2") && args.includes("null"))).toBe(true);
  });

  it("writes nothing while no task has expired", async () => {
    const { db, statements } = database("owner", { students: studentRows, expired: [] });
    await materializeCompletionLedger(db, new Date("2026-09-20T00:00:00.000Z"));
    expect(statements.some(({ sql }) => sql.includes("INSERT OR IGNORE INTO completion_ledger_blocks"))).toBe(false);
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO completion_ledger_marks"))).toBe(false);
  });

  it("never overwrites an imported block", async () => {
    const { db, statements } = database("owner", {
      students: studentRows,
      expired: [{ assigned_on: "2026-09-15", kind: "练习" }],
      blocks: [{ id: "block-import", ledger_on: "2026-09-15", source: "import" }],
    });
    await materializeCompletionLedger(db, new Date("2026-09-20T00:00:00.000Z"));
    expect(statements.some(({ sql }) => sql.includes("DELETE FROM completion_ledger_marks"))).toBe(false);
  });

  it("reuses an existing auto block instead of inserting a duplicate", async () => {
    const { db, statements } = database("owner", {
      students: studentRows,
      expired: [{ assigned_on: "2026-09-15", kind: "练习" }],
      blocks: [{ id: "block-auto", ledger_on: "2026-09-15", source: "auto" }],
    });
    await materializeCompletionLedger(db, new Date("2026-09-20T00:00:00.000Z"));
    expect(statements.some(({ sql }) => sql.includes("INSERT OR IGNORE INTO completion_ledger_blocks"))).toBe(false);
    expect(statements.some(({ sql }) => sql.includes("UPDATE completion_ledger_blocks"))).toBe(true);
  });

  it("retains an auto block that no longer matches an eligible task", async () => {
    const { db, statements } = database("owner", {
      students: studentRows,
      expired: [{ assigned_on: "2026-09-15", kind: "练习" }],
      blocks: [
        { id: "block-auto", ledger_on: "2026-09-15", source: "auto" },
        { id: "block-stale", ledger_on: "2026-09-20", source: "auto" },
      ],
    });
    await materializeCompletionLedger(db, new Date("2026-09-20T00:00:00.000Z"));
    const deletes = statements.filter(({ sql }) => sql.includes("DELETE FROM completion_ledger_blocks"));
    expect(deletes).toHaveLength(0);
    expect(deletes.some(({ args }) => args.includes("block-auto"))).toBe(false);
  });

  it("does not write unchanged historical marks or update their block timestamp", async () => {
    const { db, statements } = database("owner", {
      students: studentRows,
      expired: [{ assigned_on: "2026-09-15", kind: "练习" }],
      submissions: [{ student_id: "s1", assigned_on: "2026-09-15", kind: "练习" }],
      blocks: [{ id: "block-auto", ledger_on: "2026-09-15", source: "auto" }],
      marks: [
        { block_id: "block-auto", kind: "练习", student_id: "s1", mark: "submitted" },
        { block_id: "block-auto", kind: "练习", student_id: "s2", mark: "null" },
      ],
    });
    await materializeCompletionLedger(db, new Date("2026-09-20T00:00:00.000Z"));
    expect(statements.filter(({ sql }) => /^(INSERT|UPDATE|DELETE)/.test(sql))).toHaveLength(0);
  });

  it("writes only a changed mark and retains marks no longer in the roster", async () => {
    const { db, statements } = database("owner", {
      students: studentRows,
      expired: [{ assigned_on: "2026-09-15", kind: "练习" }],
      submissions: [{ student_id: "s1", assigned_on: "2026-09-15", kind: "练习" }],
      blocks: [{ id: "block-auto", ledger_on: "2026-09-15", source: "auto" }],
      marks: [
        { block_id: "block-auto", kind: "练习", student_id: "s1", mark: "null" },
        { block_id: "block-auto", kind: "练习", student_id: "s2", mark: "null" },
        { block_id: "block-auto", kind: "练习", student_id: "past-student", mark: "submitted" },
      ],
    });
    await materializeCompletionLedger(db, new Date("2026-09-20T00:00:00.000Z"));
    const writes = statements.filter(({ sql }) => /^(INSERT|UPDATE|DELETE)/.test(sql));
    expect(writes).toHaveLength(2);
    expect(writes.some(({ sql }) => sql.startsWith("DELETE"))).toBe(false);
    expect(writes.find(({ sql }) => sql.includes("INSERT INTO completion_ledger_marks"))?.args).toContain("s1");
  });

  it("does not rewrite unchanged header settings or create an edit audit", async () => {
    const settings = defaultLedgerSettings();
    const { db, statements } = database("owner", { setting: JSON.stringify(settings) });
    const response = await handleLedgerRoute(new Request("https://classdesk.test/api/completion-ledger/settings", {
      method: "PUT", headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=owner", "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    }), { DB: db } as Env);
    expect(response?.status).toBe(200);
    expect(statements.filter(({ sql }) => /^(INSERT|UPDATE|DELETE)/.test(sql))).toHaveLength(0);
  });

  it("never deletes an imported block during cleanup", async () => {
    const { db, statements } = database("owner", {
      students: studentRows,
      expired: [],
      blocks: [{ id: "block-import", ledger_on: "2026-09-20", source: "import" }],
    });
    await materializeCompletionLedger(db, new Date("2026-09-20T00:00:00.000Z"));
    expect(statements.some(({ sql }) => sql.includes("DELETE FROM completion_ledger_blocks"))).toBe(false);
  });

  it("saves header settings and records an audit event", async () => {
    const { db, statements } = database("owner");
    const response = await handleLedgerRoute(
      new Request("https://classdesk.test/api/completion-ledger/settings", {
        method: "PUT",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=owner", "Content-Type": "application/json" },
        body: JSON.stringify({ values: { className: "23 数媒春", teacher: "张老师", headTeacher: "李老师" } }),
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(200);
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO app_settings"))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes("INSERT INTO audit_events"))).toBe(true);
  });

  it("records an audit event when exporting", async () => {
    const { db, statements } = database("owner");
    const response = await handleLedgerRoute(
      new Request("https://classdesk.test/api/completion-ledger/export", {
        method: "POST",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=owner" },
      }),
      { DB: db } as Env,
    );
    expect(response?.status).toBe(200);
    const audit = statements.find(({ sql }) => sql.includes("INSERT INTO audit_events"));
    expect(audit?.args).toContain("ledger.export");
  });
});
