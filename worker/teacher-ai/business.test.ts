/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleRequest } from "../index";
import { verifyPassword } from "../auth/password";
import { fixture } from "./fixture";

type Task = { id: string; status: string; revision: number; error?: string; result?: any; confirmation?: { token: string; digest: string; impact: string } };
const profile = { name: "合成学生四", studentNumber: "20990004", gender: "unspecified", groupNumber: 4, attendanceOrder: 4, isGroupLeader: false, defaultAssignmentExpected: true, examPreparation: false, nonSubmissionReason: null, inCompletionLedger: true, ledgerBlankFrom: null };

describe("teacher AI complete business acceptance through real SQLite and HTTP entry", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(); });
  afterEach(() => f.sqlite.close());
  const tables = ["accounts", "students", "assignments", "assignment_targets", "attendance_sessions", "attendance_records", "submissions", "submission_uploads", "completion_ledger_blocks", "completion_ledger_marks", "audit_events"];
  function businessSnapshot() { return [...tables.map(table => ({ table, rows: f.sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all() })), { table: "sessions", rows: f.sqlite.prepare("SELECT id,account_id,revoked_at FROM sessions ORDER BY id").all() }]; }
  function request(path: string, body?: unknown) {
    return handleRequest(new Request(`https://classdesk.test/api/teacher-ai${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Cookie: "classdesk_session=owner", Origin: "https://classdesk.test", "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), f.env);
  }
  async function plan(action: string, params: Record<string, unknown>) {
    const before = businessSnapshot();
    const response = await request("/tasks", { action, params });
    expect(response.status).toBe(201);
    const { task } = await response.json() as { task: Task };
    expect(task.status, task.error).toBe(action === "query" ? "succeeded" : "awaiting_confirmation");
    expect(businessSnapshot()).toEqual(before);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_audit WHERE task_id=? AND event=?").get(task.id, action === "query" ? "queried" : "prepared")?.n).toBe(1);
    return task;
  }
  async function commit(task: Task, auditAction: string) {
    expect(task.confirmation).toBeDefined();
    const body = { revision: task.revision, token: task.confirmation!.token, digest: task.confirmation!.digest };
    const countBefore = Number(f.sqlite.prepare("SELECT count(*) n FROM audit_events").get()?.n);
    const response = await request(`/tasks/${task.id}/confirm`, body);
    expect(response.status).toBe(200);
    const result = (await response.json() as { task: Task }).task;
    expect(result.status, result.error).toBe("succeeded");
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits WHERE task_id=?").get(task.id)?.n).toBe(1);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_audit WHERE task_id=? AND event='committed'").get(task.id)?.n).toBe(1);
    expect(f.sqlite.prepare("SELECT count(*) n FROM audit_events").get()?.n).toBe(countBefore + 1);
    const audit = f.sqlite.prepare("SELECT * FROM audit_events WHERE metadata_json=?").get(JSON.stringify({ teacherAiTask: task.id }));
    expect(audit?.action).toBe(auditAction);
    expect(audit?.before_json).toBeNull(); expect(audit?.after_json).toBeNull();
    const after = businessSnapshot();
    expect((await request(`/tasks/${task.id}/confirm`, body)).status).toBe(200);
    expect(businessSnapshot()).toEqual(after);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_audit WHERE task_id=? AND event='committed'").get(task.id)?.n).toBe(1);
    return result;
  }
  async function assignment() {
    await commit(await plan("assignment.create", { title: "合成验收作业", assignedOn: "2098-10-16", kind: "作业", dueAt: "2098-10-20T18:00:00+08:00", note: "合成测试", targetStudentIds: ["student-1", "student-2"] }), "assignment.create");
    const row = f.sqlite.prepare("SELECT id,status FROM assignments WHERE title='合成验收作业'").get()!;
    expect(row.status).toBe("draft");
    await commit(await plan("assignment.publish", { assignmentId: row.id }), "assignment.publish");
    expect(f.sqlite.prepare("SELECT status FROM assignments WHERE id=?").get(row.id)?.status).toBe("published");
    return String(row.id);
  }
  function addSubmission(id: string) {
    f.sqlite.prepare("INSERT INTO submissions (id,assignment_id,student_id,object_key,original_filename,file_extension,file_size,etag,submitted_at,expires_at) VALUES ('submission-synthetic',?,'student-1','synthetic/key','synthetic.zip','zip',10,'synthetic-etag','2098-10-17T00:00:00.000Z','2098-10-21T22:00:00.000Z')").run(id);
  }
  for (const [index, mode] of ["manual", "code", "geolocation"].entries()) {
    it(`creates ${mode} attendance with the correct student defaults, once`, async () => {
      const date = `2098-10-${16 + index}`;
      const params = { date, period: "morning", mode, ...(mode === "manual" ? {} : { opensAt: `${date}T08:00:00+08:00`, closesAt: `${date}T09:00:00+08:00` }), ...(mode === "geolocation" ? { centerLatitude: 36.7, centerLongitude: 119.1, centerLabel: "合成教室" } : {}) };
      await commit(await plan("attendance.create", params), "attendance.session.create");
      const session = f.sqlite.prepare("SELECT * FROM attendance_sessions").get()!;
      expect(session.mode).toBe(mode); expect(session.attendance_date).toBe(date);
      const records = f.sqlite.prepare("SELECT student_id,status,checkin_source FROM attendance_records ORDER BY student_id").all();
      expect(records).toHaveLength(3);
      expect(records.map(row => row.status)).toEqual(Array(3).fill(mode === "manual" ? "present" : "absent"));
      expect(records.map(row => row.checkin_source)).toEqual(Array(3).fill(mode === "manual" ? "manual" : "system"));
      if (mode === "code") expect(session.checkin_code).toMatch(/^[1-9][0-9]$/);
      if (mode === "geolocation") { expect(session.checkin_center_latitude).toBe(36.7); expect(session.checkin_center_longitude).toBe(119.1); }
    });
  }
  it("creates and edits student accounts without changing the initial password or another account", async () => {
    const original = f.sqlite.prepare("SELECT * FROM accounts WHERE id='account-1'").get();
    await commit(await plan("student.create", profile), "student.create");
    const created = f.sqlite.prepare("SELECT s.id,a.password_hash FROM students s JOIN accounts a ON a.id=s.account_id WHERE a.student_number='20990004'").get()!;
    expect(await verifyPassword("0004", String(created.password_hash))).toBe(true);
    await commit(await plan("student.edit", { ...profile, studentId: created.id, name: "合成学生四修改", groupNumber: 5, isGroupLeader: true }), "student.edit");
    const edited = f.sqlite.prepare("SELECT s.group_number,s.is_group_leader,a.display_name,a.password_hash FROM students s JOIN accounts a ON a.id=s.account_id WHERE s.id=?").get(created.id)!;
    expect(edited.group_number).toBe(5); expect(edited.is_group_leader).toBe(1); expect(edited.display_name).toBe("合成学生四修改");
    expect(edited.password_hash).toBe(created.password_hash);
    expect(f.sqlite.prepare("SELECT * FROM accounts WHERE id='account-1'").get()).toEqual(original);
  });
  it("disables and restores only the selected student while preserving assignment, submission and attendance history", async () => {
    const id = await assignment(); addSubmission(id);
    await commit(await plan("attendance.create", { date: "2098-10-16", period: "morning", mode: "manual" }), "attendance.session.create");
    f.sqlite.exec("INSERT INTO completion_ledger_blocks(id,ledger_on,source,materialized_at) VALUES('ledger','2098-10-16','import','2098-10-16T00:00:00Z'); INSERT INTO completion_ledger_marks(block_id,kind,student_id,mark) VALUES('ledger','作业','student-1','submitted')");
    const history = () => ["assignment_targets", "submissions", "attendance_records", "completion_ledger_marks"].map(table => f.sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
    const before = history();
    await commit(await plan("student.disable", { studentId: "student-1" }), "student.disable");
    expect(f.sqlite.prepare("SELECT is_active FROM accounts WHERE id='account-1'").get()?.is_active).toBe(0);
    expect(f.sqlite.prepare("SELECT revoked_at FROM sessions WHERE id='account-1'").get()?.revoked_at).not.toBeNull();
    expect(history()).toEqual(before);
    await commit(await plan("student.enable", { studentId: "student-1" }), "student.enable");
    expect(f.sqlite.prepare("SELECT is_active FROM accounts WHERE id='account-1'").get()?.is_active).toBe(1);
    expect(f.sqlite.prepare("SELECT revoked_at FROM sessions WHERE id='account-1'").get()?.revoked_at).not.toBeNull();
    expect(f.sqlite.prepare("SELECT is_active FROM accounts WHERE id='account-2'").get()?.is_active).toBe(1);
    expect(history()).toEqual(before);
  });
  it("resets a single student's password to their own last four digits and revokes only their sessions", async () => {
    const before = f.sqlite.prepare("SELECT password_hash FROM accounts WHERE id='account-1'").get()!;
    await commit(await plan("student.reset_password", { studentId: "student-1" }), "student.reset-password");
    const after = f.sqlite.prepare("SELECT password_hash FROM accounts WHERE id='account-1'").get()!;
    expect(after.password_hash).not.toBe(before.password_hash);
    expect(await verifyPassword("0001", String(after.password_hash))).toBe(true);
    expect(await verifyPassword("0002", String(after.password_hash))).toBe(false);
    expect(f.sqlite.prepare("SELECT revoked_at FROM sessions WHERE id='account-1'").get()?.revoked_at).not.toBeNull();
    expect(f.sqlite.prepare("SELECT revoked_at FROM sessions WHERE id='account-2'").get()?.revoked_at).toBeNull();
  });
  it("reschedules existing file expiry by 36h while preserving historical target names and groups", async () => {
    const id = await assignment(); addSubmission(id);
    const snapshots = f.sqlite.prepare("SELECT * FROM assignment_targets WHERE assignment_id=? ORDER BY student_id").all(id);
    await commit(await plan("student.edit", { ...profile, studentId: "student-1", name: "合成改名", studentNumber: "20990001", groupNumber: 6, attendanceOrder: 1 }), "student.edit");
    const task = await plan("assignment.reschedule", { assignmentId: id, dueAt: "2098-10-25T18:00:00+08:00" });
    expect(task.confirmation!.impact).toContain("2098-10-20 18:00"); expect(task.confirmation!.impact).toContain("2098-10-25 18:00");
    expect(task.confirmation!.impact).toContain("36小时");
    await commit(task, "assignment.edit");
    expect(f.sqlite.prepare("SELECT expires_at FROM submissions WHERE assignment_id=?").get(id)?.expires_at).toBe("2098-10-26T22:00:00.000Z");
    expect(f.sqlite.prepare("SELECT * FROM assignment_targets WHERE assignment_id=? ORDER BY student_id").all(id)).toEqual(snapshots);
  });
  it("queries historical expected snapshots separately from actual submissions and imported ledger", async () => {
    const id = await assignment(); addSubmission(id);
    f.sqlite.exec("INSERT INTO completion_ledger_blocks(id,ledger_on,source,materialized_at) VALUES('ledger','2098-10-16','import','2098-10-16T00:00:00Z'); INSERT INTO completion_ledger_marks(block_id,kind,student_id,mark) VALUES('ledger','作业','student-2','submitted'); INSERT INTO completion_ledger_marks(block_id,kind,student_id,mark) VALUES('ledger','作业','student-3','submitted')");
    await commit(await plan("student.edit", { ...profile, studentId: "student-2", name: "合成免交", studentNumber: "20990002", attendanceOrder: 2, groupNumber: 6, defaultAssignmentExpected: false, nonSubmissionReason: "exam_preparation", examPreparation: true }), "student.edit");
    const result = (await plan("query", { from: "2098-10-16", to: "2098-10-16" })).result;
    expect(result.assignments).toHaveLength(1); expect(result.assignments[0].expected).toBe(2); expect(result.assignments[0].submitted).toBe(1);
    expect(result.historicalLedger).toEqual([expect.objectContaining({ date: "2098-10-16", source: "import", kind: "作业", mark: "submitted", count: 2 })]);
    const empty = (await plan("query", { from: "2098-10-17", to: "2098-10-17" })).result;
    expect(empty.assignments).toEqual([]); expect(empty.historicalLedger).toEqual([]); expect(empty.attendance).toEqual([]);
  });
});
