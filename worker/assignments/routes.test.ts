import { describe, expect, it } from "vitest";

import { cleanupExpiredAssignments, handleAssignmentRoute } from "./routes";

function studentDatabase(): D1Database {
  const statement = {
    bind() { return this; },
    first() {
      return Promise.resolve({
        id: "account-student-local",
        role: "student",
        identifier: "20230001",
        display_name: "学生甲",
        session_id: "session-local",
      });
    },
    run() { return Promise.resolve({ success: true }); },
  };
  return { prepare: () => statement } as unknown as D1Database;
}

describe("assignment route boundaries", () => {
  it("returns a snapshot-grouped export manifest without object keys", async () => {
    const db = {
      prepare: (sql: string) => ({
        bind() { return this; },
        first() {
          if (sql.includes("FROM sessions")) return Promise.resolve({ id: "teacher-1", role: "teacher", identifier: "teacher@test", display_name: "老师", session_id: "s" });
          if (sql.includes("FROM assignments WHERE id")) return Promise.resolve({ id: "assignment-1", assigned_on: "2026-09-14", kind: "练习", title: "9.14练习2", due_at: "2099-09-15T09:00:00.000Z", status: "published", export_sequence: 2, published_at: "2026-09-14T00:00:00.000Z", trashed_at: null, recycle_until: null, deleted_at: null });
          return Promise.resolve(null);
        },
        all() { return Promise.resolve({ results: [{ id: "submission-1", student_name: "学生甲", group_number: 1, file_extension: "7z" }] }); },
        run() { return Promise.resolve({ success: true }); },
      }),
    } as unknown as D1Database;
    const response = await handleAssignmentRoute(new Request(
      "https://classdesk.test/api/assignments/assignment-1/export-manifest",
      { method: "POST", headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=teacher-token", "Content-Type": "application/json" }, body: JSON.stringify({ archiveNameTemplate: "{taskName}.zip", groupDirectoryTemplate: "{groupName}" }) },
    ), { DB: db } as Env);

    expect(response?.status).toBe(200);
    const json = await response?.json() as Record<string, unknown>;
    expect(json).toMatchObject({ archiveFilename: "9.14练习2.zip", rootDirectory: "9.14练习2", entries: [{ submissionId: "submission-1", groupDirectory: "一组", exportFilename: "9.14-学生甲-练习2.7z" }] });
    expect(JSON.stringify(json)).not.toContain("object_key");
  });

  it("archives an overdue task with expiry 36 hours after entering the recycle bin", async () => {
    const statements: Array<{ sql: string; args: unknown[] }> = [];
    const db = {
      prepare(sql: string) {
        const item = { sql, args: [] as unknown[] };
        statements.push(item);
        return {
          bind(...args: unknown[]) { item.args = args; return this; },
          all() {
            return Promise.resolve({ results: sql.includes("status = 'published'") ? [{
              id: "assignment-1", due_at: "2026-09-14T08:00:00.000Z",
            }] : [] });
          },
          run() { return Promise.resolve({ success: true, meta: { changes: 1 } }); },
        };
      },
    } as unknown as D1Database;

    await cleanupExpiredAssignments({ DB: db } as Env, new Date("2026-09-14T09:00:00.000Z"));

    expect(statements).toContainEqual(expect.objectContaining({
      sql: expect.stringContaining("SET status = 'trashed'"),
      args: ["2026-09-14T09:00:00.000Z", "2026-09-15T21:00:00.000Z", "assignment-1"],
    }));
  });

  it("requires login before returning assignment options", async () => {
    const response = await handleAssignmentRoute(
      new Request("https://classdesk.test/api/assignment-options"),
      { DB: {} as D1Database } as Env,
    );
    expect(response?.status).toBe(401);
  });

  it("rejects state changes without a same-origin request", async () => {
    const response = await handleAssignmentRoute(
      new Request("https://classdesk.test/api/assignments", { method: "POST" }),
      { DB: {} as D1Database } as Env,
    );
    expect(response?.status).toBe(403);
  });

  it("does not let a student read the administrator roster", async () => {
    const response = await handleAssignmentRoute(
      new Request("https://classdesk.test/api/assignment-options", {
        headers: { Cookie: "classdesk_session=student-token" },
      }),
      { DB: studentDatabase() } as Env,
    );
    expect(response?.status).toBe(403);
  });

  it("returns 404 for an unknown assignment action", async () => {
    const response = await handleAssignmentRoute(
      new Request("https://classdesk.test/api/assignments/id/unknown"),
      { DB: {} as D1Database } as Env,
    );
    expect(response?.status).toBe(404);
  });

  it("permanently hides only a recycled task and records the change", async () => {
    const statements: Array<{ sql: string; args: unknown[] }> = [];
    const db = {
      prepare: (sql: string) => {
        const item = { sql, args: [] as unknown[] };
        statements.push(item);
        return {
          bind(...args: unknown[]) { item.args = args; return this; },
          first() {
            if (sql.includes("FROM sessions")) return Promise.resolve({
              id: "admin-1", role: "owner", identifier: "owner@test",
              display_name: "班长", session_id: "session-1",
            });
            if (sql.includes("FROM assignments WHERE id")) return Promise.resolve({
              id: "assignment-1", assigned_on: "2026-09-14", kind: "练习", note: "任务详情",
              due_at: "2026-09-15T09:00:00.000Z", status: "trashed", export_sequence: null,
              published_at: null, trashed_at: "2026-09-15T10:00:00.000Z",
              recycle_until: "2026-09-20T10:00:00.000Z", deleted_at: null,
            });
            return Promise.resolve(null);
          },
          all() { return Promise.resolve({ results: [] }); },
          run() { return Promise.resolve({ success: true }); },
        };
      },
      batch: () => Promise.resolve([]),
    } as unknown as D1Database;

    const response = await handleAssignmentRoute(new Request(
      "https://classdesk.test/api/assignments/assignment-1",
      {
        method: "DELETE",
        headers: { Origin: "https://classdesk.test", Cookie: "classdesk_session=admin-token" },
      },
    ), { DB: db } as Env);

    expect(response?.status).toBe(200);
    expect(statements.some(({ sql }) => sql.includes("UPDATE assignments SET deleted_at"))).toBe(true);
    expect(statements.some(({ sql }) => sql.includes("UPDATE submissions SET deleted_at"))).toBe(true);
  });

  it("returns nullable current submission metadata to a student", async () => {
    const rows = [
      {
        id: "assignment-with-file",
        assigned_on: "2026-09-14",
        kind: "练习",
        due_at: "2099-09-14T08:00:00.000Z",
        status: "published",
        export_sequence: 1,
        published_at: "2026-09-14T00:00:00.000Z",
        trashed_at: null,
        recycle_until: null,
        expected_count: 1,
        submission_original_filename: "作品.zip",
        submission_file_size: 123,
        submission_submitted_at: "2026-09-14T01:00:00.000Z",
      },
      {
        id: "assignment-without-file",
        assigned_on: "2026-09-14",
        kind: "作业",
        due_at: "2099-09-14T09:00:00.000Z",
        status: "published",
        export_sequence: 1,
        published_at: "2026-09-14T00:00:00.000Z",
        trashed_at: null,
        recycle_until: null,
        expected_count: 1,
        submission_original_filename: null,
        submission_file_size: null,
        submission_submitted_at: null,
      },
    ];
    const statement = (sql: string) => ({
      bind() { return this; },
      first() {
        return Promise.resolve({
          id: "account-student-local",
          role: "student",
          identifier: "20230001",
          display_name: "学生甲",
          session_id: "session-local",
        });
      },
      all() { return Promise.resolve({ results: rows }); },
      run() { return Promise.resolve({ success: true }); },
      sql,
    });
    const db = { prepare: (sql: string) => statement(sql) } as unknown as D1Database;
    const response = await handleAssignmentRoute(new Request(
      "https://classdesk.test/api/assignments",
      { headers: { Cookie: "classdesk_session=student-token" } },
    ), { DB: db } as Env);

    expect(response?.status).toBe(200);
    const json = await response?.json() as { assignments: Array<Record<string, unknown>> };
    expect(json.assignments.map(({ submission }) => submission)).toEqual([
      { originalFilename: "作品.zip", fileSize: 123, submittedAt: "2026-09-14T01:00:00.000Z" },
      null,
    ]);
  });

  it("restores an unexpired recycled task while saving its edited deadline", async () => {
    const statements: Array<{ sql: string; args: unknown[] }> = [];
    const prepared = (sql: string) => {
      const item = { sql, args: [] as unknown[] };
      statements.push(item);
      return {
        bind(...args: unknown[]) { item.args = args; return this; },
        first() {
          if (sql.includes("FROM sessions")) return Promise.resolve({
            id: "admin-1", role: "teacher", identifier: "teacher@test", display_name: "老师", session_id: "s-1",
          });
          if (sql.includes("FROM assignments WHERE id")) return Promise.resolve({
            id: "assignment-1", assigned_on: "2026-09-14", kind: "练习",
            due_at: "2026-09-14T08:00:00.000Z", status: "trashed", export_sequence: 1,
            published_at: "2026-09-14T00:00:00.000Z", trashed_at: "2026-09-15T08:00:00.000Z",
            recycle_until: "2099-09-17T08:00:00.000Z",
          });
          if (sql.includes("COALESCE(MAX(export_sequence)")) return Promise.resolve({ value: 1 });
          return Promise.resolve(null);
        },
        all() {
          if (sql.includes("FROM assignment_targets")) return Promise.resolve({ results: [{
            id: "student-1", name: "学生甲", groupNumber: 1, isExpected: 1,
          }] });
          if (sql.includes("FROM students JOIN accounts")) return Promise.resolve({ results: [] });
          return Promise.resolve({ results: [] });
        },
        run() { return Promise.resolve({ success: true }); },
      };
    };
    const db = {
      prepare: prepared,
      batch: () => Promise.resolve([]),
    } as unknown as D1Database;
    const response = await handleAssignmentRoute(new Request(
      "https://classdesk.test/api/assignments/assignment-1",
      {
        method: "PUT",
        headers: {
          Origin: "https://classdesk.test",
          Cookie: "classdesk_session=admin-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "9.20练习",
          assignedOn: "2026-09-14",
          kind: "练习",
          dueAt: "2026-09-20T08:00:00.000Z",
          targetStudentIds: ["student-1"],
        }),
      },
    ), { DB: db } as Env);

    expect(response?.status).toBe(200);
    expect(statements.some(({ sql, args }) =>
      sql.includes("status = ?7, trashed_at = NULL, recycle_until = NULL") && args.includes("published"),
    )).toBe(true);
    expect(statements).toContainEqual(expect.objectContaining({
      sql: expect.stringContaining("UPDATE submissions SET expires_at"),
      args: ["2026-09-21T20:00:00.000Z", "assignment-1"],
    }));
  });

  it("returns only a leader's group submission status without file metadata", async () => {
    const statements: Array<{ sql: string; args: unknown[] }> = [];
    const db = {
      prepare: (sql: string) => {
        const statement = { sql, args: [] as unknown[] };
        statements.push(statement);
        return {
        bind(...args: unknown[]) { statement.args = args; return this; },
        first() {
          if (sql.includes("FROM sessions")) return Promise.resolve({
            id: "leader-account", role: "student", identifier: "20230001",
            display_name: "组长甲", session_id: "session-1",
            group_number: 1, is_group_leader: 1,
          });
          return Promise.resolve(null);
        },
        all() {
          if (sql.includes("group_number_snapshot")) return Promise.resolve({ results: [
            {
              assignment_id: "assignment-1", assigned_on: "2026-09-14", kind: "练习",
              title: "9.14练习2", export_sequence: 2,
              due_at: "2099-09-15T09:00:00.000Z", student_id: "student-1",
              student_name: "学生甲", submitted_at: "2026-09-14T01:00:00.000Z",
            },
            {
              assignment_id: "assignment-1", assigned_on: "2026-09-14", kind: "练习",
              title: "9.14练习2", export_sequence: 2,
              due_at: "2099-09-15T09:00:00.000Z", student_id: "student-2",
              student_name: "学生乙", submitted_at: null,
            },
          ] });
          return Promise.resolve({ results: [] });
        },
        run() { return Promise.resolve({ success: true }); },
      };
      },
    } as unknown as D1Database;

    const response = await handleAssignmentRoute(new Request(
      "https://classdesk.test/api/group-submissions",
      { headers: { Cookie: "classdesk_session=leader-token" } },
    ), { DB: db } as Env);
    expect(response?.status).toBe(200);
    const json = await response?.json() as Record<string, unknown>;
    expect(json).toMatchObject({
      groupNumber: 1,
      assignments: [{
        id: "assignment-1",
        title: "9.14练习2",
        members: [
          { name: "学生甲", submittedAt: "2026-09-14T01:00:00.000Z" },
          { name: "学生乙", submittedAt: null },
        ],
      }],
    });
    expect(JSON.stringify(json)).not.toContain("filename");
    expect(JSON.stringify(json)).not.toContain("object_key");
    const query = statements.find(({ sql }) => sql.includes("group_number_snapshot"));
    expect(query?.sql).toContain("assignments.deleted_at IS NULL");
    expect(query?.sql).not.toContain("assignments.due_at >= ?1");
  });

  it("rejects a regular student from group submission status", async () => {
    const db = {
      prepare: () => ({
        bind() { return this; },
        first: () => Promise.resolve({
          id: "student-account", role: "student", identifier: "20230002",
          display_name: "学生乙", session_id: "session-2",
          group_number: 1, is_group_leader: 0,
        }),
        run: () => Promise.resolve({ success: true }),
      }),
    } as unknown as D1Database;
    const response = await handleAssignmentRoute(new Request(
      "https://classdesk.test/api/group-submissions",
      { headers: { Cookie: "classdesk_session=student-token" } },
    ), { DB: db } as Env);
    expect(response?.status).toBe(403);
  });

  it("returns active and unexpired recycled task targets to an administrator using snapshot groups", async () => {
    const statements: Array<{ sql: string; args: unknown[] }> = [];
    const db = {
      prepare: (sql: string) => {
        const statement = { sql, args: [] as unknown[] };
        statements.push(statement);
        return {
        bind(...args: unknown[]) { statement.args = args; return this; },
        first() {
          if (sql.includes("FROM sessions")) return Promise.resolve({
            id: "teacher-account", role: "teacher", identifier: "teacher@test",
            display_name: "老师", session_id: "session-3",
          });
          return Promise.resolve(null);
        },
        all() {
          if (sql.includes("student_name_snapshot")) return Promise.resolve({ results: [
            {
              assignment_id: "assignment-1", assigned_on: "2026-09-14", kind: "练习",
              title: "9.14练习2", export_sequence: 2,
              due_at: "2099-09-15T09:00:00.000Z", student_id: "student-1",
              student_name: "学生甲", group_number: 2,
              submitted_at: "2026-09-14T01:00:00.000Z",
            },
            {
              assignment_id: "assignment-1", assigned_on: "2026-09-14", kind: "练习",
              title: "9.14练习2", export_sequence: 2,
              due_at: "2099-09-15T09:00:00.000Z", student_id: "student-2",
              student_name: "学生乙", group_number: 1, submitted_at: null,
            },
          ] });
          return Promise.resolve({ results: [] });
        },
        run() { return Promise.resolve({ success: true }); },
      };
      },
    } as unknown as D1Database;

    const response = await handleAssignmentRoute(new Request(
      "https://classdesk.test/api/assignment-submissions",
      { headers: { Cookie: "classdesk_session=teacher-token" } },
    ), { DB: db } as Env);

    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ assignments: [{
      id: "assignment-1",
      title: "9.14练习2",
      groups: [
        { groupNumber: 1, members: [{ name: "学生乙", submittedAt: null }] },
        { groupNumber: 2, members: [{ name: "学生甲", submittedAt: "2026-09-14T01:00:00.000Z" }] },
      ],
    }] });
    const query = statements.find(({ sql }) => sql.includes("assignment_targets.student_name_snapshot"));
    expect(query?.sql).toContain("assignments.status = 'trashed'");
    expect(query?.sql).toContain("assignments.recycle_until > ?1");
    expect(query?.args).toHaveLength(1);
  });
});
