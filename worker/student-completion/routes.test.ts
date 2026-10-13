/// <reference types="node" />
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleRequest } from "../index";
import { hashSessionToken } from "../auth/session";
import type { CompletionData } from "../../src/completionStatistics";

describe("student completion read API", () => {
  const sqlite = new DatabaseSync(":memory:");
  let env: Env;
  const statements: string[] = [];
  async function request(token?: string) {
    statements.length = 0;
    return handleRequest(new Request("https://classdesk.test/api/student-completion", {
      headers: token ? { Cookie: `classdesk_session=${token}` } : {},
    }), env);
  }
  beforeAll(async () => {
    const dir = new NodeURL("../../migrations/", import.meta.url);
    for (const name of readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()) {
      sqlite.exec(readFileSync(new NodeURL(name, dir), "utf8"));
    }
    for (const [id, role] of [["owner", "owner"], ["teacher", "teacher"], ["student", "student"], ["leader", "student"]]) {
      sqlite.prepare(`INSERT INTO accounts (id, role, identifier, email, student_number, display_name, password_hash)
        VALUES (?, ?, ?, ?, ?, ?, 'synthetic')`).run(id, role, `${id}@example.test`, role === "student" ? null : `${id}@example.test`, role === "student" ? `2099000${id === "student" ? "001" : "002"}` : null, `合成人员${id}`);
    }
    for (const [id, account, order, expected] of [["s1", "student", 1, 1], ["s2", "leader", 2, 0], ["student-local-001", "seed", 3, 1]] as const) {
      if (account === "seed") sqlite.exec(`INSERT INTO accounts (id,role,identifier,student_number,display_name,password_hash) VALUES ('seed','student','seed','seed','合成种子','synthetic')`);
      sqlite.prepare(`INSERT INTO students (id,account_id,gender,group_number,attendance_order,default_assignment_expected,is_group_leader)
        VALUES (?,?,'unspecified',1,?,?,?)`).run(id, account, order, expected, account === "leader" ? 1 : 0);
    }
    for (let index = 2; index <= 5; index++) {
      const id = `student-local-00${index}`;
      sqlite.prepare(`INSERT INTO accounts (id,role,identifier,student_number,display_name,password_hash)
        VALUES (?,'student',?,?,?,'synthetic')`).run(id, `seed-${index}`, `209999000${index}`, `合成种子${index}`);
      sqlite.prepare(`INSERT INTO students (id,account_id,gender,group_number,attendance_order)
        VALUES (?,?,'unspecified',1,?)`).run(id, id, index + 2);
    }
    for (let index = 1; index <= 5; index++) {
      const id = `test-student-leader-0${index}`;
      sqlite.prepare(`INSERT INTO accounts (id,role,identifier,student_number,display_name,password_hash,is_active)
        VALUES (?,'student',?,?,?,'synthetic',0)`).run(id, `test-leader-${index}`, `209998000${index}`, `测试组长${index}`);
      sqlite.prepare(`INSERT INTO students (id,account_id,gender,group_number,attendance_order,is_group_leader)
        VALUES (?,?,'unspecified',?, ?,1)`).run(id, id, index, 10000 + index);
    }
    for (const token of ["owner", "teacher", "student", "leader", "classdesk-preview"]) {
      sqlite.prepare("INSERT INTO sessions (id,account_id,token_hash,expires_at,last_seen_at) VALUES (?,?,?,'2099-01-01T00:00:00.000Z',?)")
        .run(token, token, await hashSessionToken(token), new Date().toISOString());
    }
    for (const [id, kind, published, sequence] of [["task-a", "作业", true, 1], ["task-b", "作业", true, 2], ["task-test", "测试", true, 1], ["draft", "练习", false, null], ["seed-only", "练习", true, 1]] as const) {
      sqlite.prepare(`INSERT INTO assignments (id,assigned_on,kind,due_at,status,export_sequence,published_at,created_by_account_id,updated_by_account_id,title)
        VALUES (?,'2026-10-13',?,'2099-01-01T00:00:00.000Z',?,?,?,'owner','owner',?)`)
        .run(id, kind, published ? "published" : "draft", sequence, published ? "2026-10-13T01:00:00.000Z" : null, id);
      const seeds = [...Array.from({ length: 5 }, (_, index) => `student-local-00${index + 1}`),
        ...Array.from({ length: 5 }, (_, index) => `test-student-leader-0${index + 1}`)];
      for (const student of id === "seed-only" ? seeds : ["s1", "s2", ...seeds]) {
        sqlite.prepare("INSERT INTO assignment_targets (assignment_id,student_id,student_name_snapshot,group_number_snapshot,is_expected) VALUES (?,?,?,2,?)")
          .run(id, student, `快照${student}`, id === "task-test" && student === "s2" ? 0 : 1);
      }
    }
    sqlite.exec(`INSERT INTO submissions (id,assignment_id,student_id,object_key,original_filename,file_extension,file_size,etag,submitted_at,expires_at)
      VALUES ('submission','task-a','s1','private/object','private.zip','zip',1,'etag','2026-10-13T02:00:00.000Z','2099-01-01');
      UPDATE submissions SET submitted_at='2026-10-14T02:00:00.000Z' WHERE id='submission';
      UPDATE submissions SET deleted_at='2026-10-15',object_deleted_at='2026-10-15' WHERE id='submission';
      UPDATE assignments SET deleted_at='2026-10-15' WHERE id='task-a';
      UPDATE assignments SET status='trashed',trashed_at='2026-10-15T00:00:00.000Z',
        recycle_until='2026-10-16T12:00:00.000Z' WHERE id='task-a';
      INSERT INTO submission_uploads (id,assignment_id,student_id,object_key,original_filename,declared_size,expires_at)
      VALUES ('pending','task-b','s1','pending/object','pending.zip',1,'2099-01-01');`);
    const prepare = (sql: string) => {
      statements.push(sql);
      let args: Array<string | number | null> = [];
      const statement = {
        bind(...values: typeof args) { args = values; return statement; },
        async first() { return sqlite.prepare(sql).get(...args) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...args), success: true }; },
        async run() { return sqlite.prepare(sql).run(...args); },
      };
      return statement;
    };
    env = { DB: { prepare } as unknown as D1Database } as Env;
  });
  afterAll(() => sqlite.close());
  it.each([[undefined, 401], ["student", 403], ["leader", 403], ["owner", 200], ["teacher", 200]])("authorizes %s as %s", async (token, status) => {
    const response = await request(token as string | undefined);
    expect(response.status).toBe(status);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("uses historical expected targets and last confirmed submission, including deleted records", async () => {
    const before = sqlite.prepare("SELECT total_changes() AS count").get()!.count;
    const response = await request("owner");
    const body = await response.json() as CompletionData;
    expect(body.students.map((student: { studentId: string }) => student.studentId)).toEqual(["s1", "s2"]);
    expect(body.students[1].defaultExpected).toBe(false);
    expect(body.assignments.map((task: { id: string }) => task.id).sort()).toEqual(["task-a", "task-b", "task-test"]);
    expect(body.assignments.find((task) => task.id === "task-a")!.status).toBe("trashed");
    expect(body.assignments.find((task) => task.id === "task-b")!.status).toBe("published");
    expect(body.assignments.find((task) => task.id === "task-a")!.targets).toEqual([
      { studentId: "s1", name: "快照s1", groupNumber: 2, submittedAt: "2026-10-14T02:00:00.000Z" },
      { studentId: "s2", name: "快照s2", groupNumber: 2, submittedAt: null },
    ]);
    expect(body.assignments.find((task) => task.id === "task-test")!.targets).toHaveLength(1);
    expect(body.assignments.find((task) => task.id === "task-b")!.targets[0].submittedAt).toBeNull();
    expect(JSON.stringify(body)).not.toMatch(/private\/object|private.zip|etag|pending\/object/);
    expect(sqlite.prepare("SELECT total_changes() AS count").get()!.count).toBe(before);
    expect(statements.every((sql) => /^\s*SELECT/i.test(sql))).toBe(true);
    expect(statements.join(" ")).not.toMatch(/audit_events|submission_uploads/);
    expect(statements).toHaveLength(5);
  });
  it("fills missing published-task history from imported ledger without writes or invented timestamps", async () => {
    sqlite.exec(`UPDATE students SET in_completion_ledger=1 WHERE id IN ('s1','s2','test-student-leader-01');
      UPDATE students SET ledger_blank_from='2026-09-08' WHERE id='s2';
      INSERT INTO completion_ledger_blocks (id,ledger_on,source,materialized_at) VALUES
        ('history-7','2026-09-07','import','2026-09-20'),('history-8','2026-09-08','import','2026-09-20'),
        ('history-overlap','2026-10-13','import','2026-10-14'),('history-auto','2026-09-09','auto','2026-09-20'),
        ('history-empty','2026-09-10','import','2026-09-20');
      INSERT INTO completion_ledger_marks (block_id,kind,student_id,mark) VALUES
        ('history-7','作业','s1','submitted'),('history-7','练习','s1','submitted'),('history-7','作业','test-student-leader-01','submitted'),
        ('history-8','作业','s1','submitted'),('history-8','作业','s2','null'),('history-overlap','作业','s1','submitted'),
        ('history-auto','作业','s1','submitted'),('history-empty','作业','s2','null');`);
    try {
      const before = sqlite.prepare("SELECT total_changes() AS count").get()!.count;
      const body = await (await request("owner")).json() as CompletionData;
      const history = body.assignments.filter(a => a.source === "ledger");
      expect(history).toHaveLength(3);
      const homework = history.find(a => a.assignedOn === "2026-09-07" && a.kind === "作业")!;
      expect(homework).toMatchObject({ status: "historical", publishedAt: null, dueAt: null, deletedAt: null, targets: [
        { studentId: "s1", name: "合成人员student", submittedAt: null, ledgerSubmitted: true },
        { studentId: "s2", name: "合成人员leader", submittedAt: null, ledgerSubmitted: false },
      ] });
      expect(history.find(a => a.assignedOn === "2026-09-08")!.targets.map(t => t.studentId)).toEqual(["s1"]);
      expect(history.every(a => a.targets.every(t => !t.studentId.startsWith("test-")))).toBe(true);
      const preview = await (await request("classdesk-preview")).json() as CompletionData;
      const previewHistory = preview.assignments.filter(a => a.source === "ledger");
      expect(previewHistory).toHaveLength(3);
      expect(previewHistory.every(a => a.targets.every(t => t.name.includes("*") && t.studentId.startsWith("preview-student-")))).toBe(true);
      expect(JSON.stringify(previewHistory)).not.toMatch(/合成人员student|合成人员leader|studentNumber/);
      expect(sqlite.prepare("SELECT total_changes() AS count").get()!.count).toBe(before);
      expect(statements.every(sql => /^\s*SELECT/i.test(sql))).toBe(true);
    } finally {
      sqlite.exec(`DELETE FROM completion_ledger_blocks WHERE id LIKE 'history-%';
        UPDATE students SET in_completion_ledger=0,ledger_blank_from=NULL;`);
    }
  });
  it("keeps preview identities linked and masked without business writes", async () => {
    const before = sqlite.prepare("SELECT total_changes() AS count").get()!.count;
    const response = await request("classdesk-preview");
    expect(response.status).toBe(200);
    const body = await response.json() as CompletionData;
    expect(body.students[0].studentId).toBe("preview-student-1");
    expect(body.assignments[0].targets[0].studentId).toBe(body.students[0].studentId);
    expect(body.students[0].name).toBe("合" + "*".repeat(Array.from("合成人员student").length - 1));
    expect(JSON.stringify(body)).not.toContain("快照s1");
    expect(sqlite.prepare("SELECT total_changes() AS count").get()!.count).toBe(before);
  });
  it("excludes confirmed test leaders and their test-only tasks while retaining real leaders and test-kind tasks", async () => {
    const body = await (await request("owner")).json() as CompletionData;
    expect(body.students.map(s => s.studentId)).toEqual(["s1", "s2"]);
    expect(body.assignments.some(a => a.id === "seed-only")).toBe(false);
    expect(body.assignments.some(a => a.id === "task-test")).toBe(true);
    expect(body.assignments.flatMap(a => a.targets).some(t => t.studentId.startsWith("test-student-leader-"))).toBe(false);
  });
  it("preserves historical responsibility for inactive accounts", async () => {
    sqlite.exec("UPDATE accounts SET is_active=0 WHERE id='leader'");
    try {
      const body = await (await request("owner")).json() as CompletionData;
      expect(body.students.some((student: { studentId: string }) => student.studentId === "s2")).toBe(true);
      expect(body.assignments.find((task) => task.id === "task-a")!.targets).toHaveLength(2);
    } finally {
      sqlite.exec("UPDATE accounts SET is_active=1 WHERE id='leader'");
    }
  });
  it("serves a TEST-only read snapshot to admins and its sanitized copy to preview", async () => {
    sqlite.exec(readFileSync(new NodeURL("./test-snapshot.sql", import.meta.url), "utf8"));
    const snapshot: CompletionData = { students: [{ studentId: "snapshot-student-1", name: "复制学生甲", groupNumber: 1, attendanceOrder: 1, defaultExpected: true }],
      assignments: [{ id: "snapshot-task-1", title: "复制学生甲的任务", kind: "作业", status: "trashed", assignedOn: "2026-10-01", publishedAt: "2026-10-01T01:00:00Z", dueAt: "2026-10-02T01:00:00Z", deletedAt: null,
        targets: [{ studentId: "snapshot-student-1", name: "复制学生甲", groupNumber: 1, submittedAt: "2026-10-01T02:00:00Z" }] },
        { id: "ledger-2026-09-07", title: "9.7作业", kind: "作业", source: "ledger", status: "historical", assignedOn: "2026-09-07", publishedAt: null, dueAt: null, deletedAt: null,
          targets: [{ studentId: "snapshot-student-1", name: "复制学生甲", groupNumber: 1, submittedAt: null, ledgerSubmitted: true }] }], generatedAt: "2026-10-13T01:00:00Z" };
    const preview = JSON.parse(JSON.stringify(snapshot).replaceAll("复制学生甲", "复****").replaceAll("snapshot-student-1", "preview-student-1"));
    sqlite.prepare("INSERT INTO student_completion_snapshot VALUES ('production',?,?,?)").run(JSON.stringify(snapshot), JSON.stringify(preview), snapshot.generatedAt);
    const originalBucket = env.R2_BUCKET_NAME;
    env.R2_BUCKET_NAME = "classdesk-test-submissions";
    try {
      const before = sqlite.prepare("SELECT total_changes() AS count").get()!.count;
      for (const token of ["owner", "teacher"]) {
        const response = await request(token);
        expect(response.status).toBe(200);
        const body = await response.json() as CompletionData & { sourceCapturedAt: string };
        expect(body.students).toEqual(snapshot.students);
        expect(body.assignments).toEqual(snapshot.assignments);
        expect(body.sourceCapturedAt).toBe(snapshot.generatedAt);
        expect(response.headers.get("Cache-Control")).toBe("private, no-store");
        expect(statements.join(" ")).not.toMatch(/FROM assignment_targets|FROM assignments|FROM submissions/);
      }
      const body = await (await request("classdesk-preview")).json() as CompletionData;
      expect(body.students[0].studentId).toBe("preview-student-1");
      expect(body.assignments[0].targets[0].studentId).toBe(body.students[0].studentId);
      expect(JSON.stringify(body)).not.toContain("复制学生甲");
      expect(body.assignments[1]).toMatchObject({ source: "ledger", publishedAt: null, dueAt: null, targets: [{ studentId: "preview-student-1", name: "复****", submittedAt: null, ledgerSubmitted: true }] });
      expect((await request("student")).status).toBe(403);
      expect((await request("leader")).status).toBe(403);
      expect((await request()).status).toBe(401);
      expect(sqlite.prepare("SELECT total_changes() AS count").get()!.count).toBe(before);
      env.R2_BUCKET_NAME = "classdesk-submissions";
      const original = await (await request("owner")).json() as CompletionData;
      expect(original.students.map(s => s.studentId)).toEqual(["s1", "s2"]);
      expect(statements.join(" ")).not.toContain("student_completion_snapshot");
    } finally {
      env.R2_BUCKET_NAME = originalBucket;
      sqlite.exec("DROP TABLE student_completion_snapshot");
    }
  });
  it("keeps existing TEST statistics when no snapshot has been imported", async () => {
    const originalBucket = env.R2_BUCKET_NAME;
    env.R2_BUCKET_NAME = "classdesk-test-submissions";
    try {
      const body = await (await request("owner")).json() as CompletionData;
      expect(body.students.map(s => s.studentId)).toEqual(["s1", "s2"]);
    } finally { env.R2_BUCKET_NAME = originalBucket; }
  });
});
