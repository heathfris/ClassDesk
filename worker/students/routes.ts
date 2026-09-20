import { auditStatement } from "../auth/routes";
import { getCurrentAccount, requireRole, type CurrentAccount } from "../auth/current-user";
import { hashInitialPassword } from "../auth/password";
import { errorResponse, HttpError, readJsonObject, requireSameOrigin } from "../http";
import { readStudentInput, type StudentInput } from "./domain";

interface StudentRow {
  id: string;
  account_id: string;
  display_name: string;
  student_number: string;
  gender: "male" | "female" | "unspecified";
  group_number: number;
  is_group_leader: number;
  default_assignment_expected: number;
  exam_preparation: number;
  non_submission_reason: "exam_preparation" | "long_term_leave" | "other" | null;
  attendance_order: number;
  in_completion_ledger: number;
  ledger_blank_from: string | null;
  is_active: number;
}

function studentJson(row: StudentRow) {
  return {
    id: row.id,
    name: row.display_name,
    studentNumber: row.student_number,
    gender: row.gender,
    groupNumber: row.group_number,
    isGroupLeader: row.is_group_leader === 1,
    defaultAssignmentExpected: row.default_assignment_expected === 1,
    examPreparation: row.exam_preparation === 1,
    nonSubmissionReason: row.non_submission_reason,
    attendanceOrder: row.attendance_order,
    inCompletionLedger: row.in_completion_ledger === 1,
    ledgerBlankFrom: row.ledger_blank_from,
    isActive: row.is_active === 1,
  };
}

const STUDENT_COLUMNS = `students.id, students.account_id, accounts.display_name, accounts.student_number,
            students.gender, students.group_number, students.is_group_leader,
            students.default_assignment_expected, students.exam_preparation,
            students.non_submission_reason, students.attendance_order,
            students.in_completion_ledger, students.ledger_blank_from, accounts.is_active`;

async function managerFor(db: D1Database, request: Request): Promise<CurrentAccount> {
  const account = await getCurrentAccount(db, request);
  if (!account) throw new HttpError(401, "请先登录");
  if (requireRole(account, ["owner", "teacher"])) throw new HttpError(403, "没有权限执行此操作");
  return account;
}

async function findStudent(db: D1Database, id: string): Promise<StudentRow> {
  const row = await db.prepare(
    `SELECT ${STUDENT_COLUMNS}
     FROM students JOIN accounts ON accounts.id = students.account_id
     WHERE students.id = ?1 AND accounts.role = 'student'`,
  ).bind(id).first<StudentRow>();
  if (!row) throw new HttpError(404, "学生不存在");
  return row;
}

async function ensureUnique(db: D1Database, input: StudentInput, accountId?: string, studentId?: string): Promise<void> {
  const number = await db.prepare(
    `SELECT id FROM accounts WHERE identifier = ?1${accountId ? " AND id <> ?2" : ""}`,
  ).bind(input.studentNumber, ...(accountId ? [accountId] : [])).first();
  if (number) throw new HttpError(409, "学号已存在");
  const order = await db.prepare(
    `SELECT id FROM students WHERE attendance_order = ?1${studentId ? " AND id <> ?2" : ""}`,
  ).bind(input.attendanceOrder, ...(studentId ? [studentId] : [])).first();
  if (order) throw new HttpError(409, "考勤排列序号已存在");
}

async function listStudents(db: D1Database): Promise<Response> {
  const { results } = await db.prepare(
    `SELECT ${STUDENT_COLUMNS}
     FROM students JOIN accounts ON accounts.id = students.account_id
     WHERE accounts.role = 'student'
     ORDER BY students.attendance_order`,
  ).all<StudentRow>();
  return Response.json({ students: results.map(studentJson) });
}

async function createStudent(db: D1Database, account: CurrentAccount, input: StudentInput): Promise<Response> {
  await ensureUnique(db, input);
  const accountId = crypto.randomUUID();
  const studentId = crypto.randomUUID();
  const now = new Date().toISOString();
  const passwordHash = await hashInitialPassword(input.studentNumber.slice(-4));
  await db.batch([
    db.prepare(
      `INSERT INTO accounts (id, role, identifier, student_number, display_name, password_hash, created_at, updated_at)
       VALUES (?1, 'student', ?2, ?2, ?3, ?4, ?5, ?5)`,
    ).bind(accountId, input.studentNumber, input.name, passwordHash, now),
    db.prepare(
      `INSERT INTO students (
         id, account_id, gender, group_number, is_group_leader, default_assignment_expected,
         exam_preparation, non_submission_reason, attendance_order, in_completion_ledger,
         ledger_blank_from, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)`,
    ).bind(studentId, accountId, input.gender, Number(input.groupNumber), Number(input.isGroupLeader), Number(input.defaultAssignmentExpected), Number(input.examPreparation), input.nonSubmissionReason, input.attendanceOrder, Number(input.inCompletionLedger), input.ledgerBlankFrom, now),
    auditStatement(db, { actorId: account.id, action: "student.create", targetType: "student", targetId: studentId, result: "success", after: { id: studentId, ...input } }),
  ]);
  return Response.json({ student: { id: studentId, ...input, isActive: true } }, { status: 201 });
}

async function updateStudent(db: D1Database, account: CurrentAccount, id: string, input: StudentInput): Promise<Response> {
  const existing = await findStudent(db, id);
  await ensureUnique(db, input, existing.account_id, existing.id);
  const now = new Date().toISOString();
  const changedNumber = input.studentNumber !== existing.student_number;
  await db.batch([
    db.prepare(
      "UPDATE accounts SET identifier = ?1, student_number = ?1, display_name = ?2, updated_at = ?3 WHERE id = ?4",
    ).bind(input.studentNumber, input.name, now, existing.account_id),
    db.prepare(
      `UPDATE students SET gender = ?1, group_number = ?2, is_group_leader = ?3,
              default_assignment_expected = ?4, exam_preparation = ?5, non_submission_reason = ?6,
              attendance_order = ?7, in_completion_ledger = ?8, ledger_blank_from = ?9,
              updated_at = ?10 WHERE id = ?11`,
    ).bind(input.gender, input.groupNumber, Number(input.isGroupLeader), Number(input.defaultAssignmentExpected), Number(input.examPreparation), input.nonSubmissionReason, input.attendanceOrder, Number(input.inCompletionLedger), input.ledgerBlankFrom, now, existing.id),
    ...(changedNumber ? [db.prepare("UPDATE sessions SET revoked_at = ?1 WHERE account_id = ?2 AND revoked_at IS NULL").bind(now, existing.account_id)] : []),
    auditStatement(db, { actorId: account.id, action: "student.edit", targetType: "student", targetId: id, result: "success", before: studentJson(existing), after: { id, ...input } }),
  ]);
  return Response.json({ student: { id, ...input, isActive: existing.is_active === 1 } });
}

async function accountAction(db: D1Database, account: CurrentAccount, id: string, action: "reset-password" | "disable" | "enable"): Promise<Response> {
  const student = await findStudent(db, id);
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  if (action === "reset-password") {
    statements.push(db.prepare("UPDATE accounts SET password_hash = ?1, password_changed_at = ?2, updated_at = ?2 WHERE id = ?3").bind(await hashInitialPassword(student.student_number.slice(-4)), now, student.account_id));
  } else {
    statements.push(db.prepare("UPDATE accounts SET is_active = ?1, updated_at = ?2 WHERE id = ?3").bind(action === "enable" ? 1 : 0, now, student.account_id));
  }
  if (action !== "enable") statements.push(db.prepare("UPDATE sessions SET revoked_at = ?1 WHERE account_id = ?2 AND revoked_at IS NULL").bind(now, student.account_id));
  statements.push(auditStatement(db, { actorId: account.id, action: `student.${action}`, targetType: "student", targetId: id, result: "success", before: studentJson(student) }));
  await db.batch(statements);
  return Response.json({ ok: true });
}

export async function handleStudentRoute(request: Request, env: Env): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const isCollection = pathname === "/api/students";
  const match = pathname.match(/^\/api\/students\/([^/]+)(?:\/(reset-password|disable|enable))?$/);
  if (!isCollection && !match) return null;
  try {
    if (request.method !== "GET") requireSameOrigin(request);
    const account = await managerFor(env.DB, request);
    if (isCollection && request.method === "GET") return listStudents(env.DB);
    if (isCollection && request.method === "POST") return createStudent(env.DB, account, readStudentInput(await readJsonObject(request)));
    if (match && request.method === "PUT" && !match[2]) return updateStudent(env.DB, account, match[1], readStudentInput(await readJsonObject(request)));
    const action = match?.[2];
    if (match && request.method === "POST" && (action === "reset-password" || action === "disable" || action === "enable")) return accountAction(env.DB, account, match[1], action);
    return Response.json({ error: "学生管理地址无效" }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}
