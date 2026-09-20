import { auditStatement } from "../auth/routes";
import { getCurrentAccount, requireRole, type CurrentAccount } from "../auth/current-user";
import { errorResponse, HttpError, readJsonObject, requireSameOrigin } from "../http";
import { isAttendanceExcluded, parseAttendanceStatus, type AttendanceStatus } from "./domain";

type AttendancePeriod = "morning" | "afternoon";

interface SessionRow {
  id: string;
  attendance_date: string;
  period: AttendancePeriod;
  status: "open" | "completed";
  completed_at: string | null;
  completed_by: string | null;
}

interface StudentRow {
  id: string;
  display_name: string;
  student_number: string;
  group_number: number;
  exam_preparation: number;
  attendance_order: number;
  is_active: number;
}

interface RecordRow {
  student_id: string;
  status: AttendanceStatus;
  marked_at: string;
}

function managerFor(db: D1Database, request: Request): Promise<CurrentAccount> {
  return getCurrentAccount(db, request).then((account) => {
    if (!account) throw new HttpError(401, "请先登录");
    if (requireRole(account, ["owner", "teacher"])) throw new HttpError(403, "没有权限执行此操作");
    return account;
  });
}

function readDate(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, "考勤日期格式无效");
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, "考勤日期无效");
  }
  return value;
}

function readPeriod(value: unknown): AttendancePeriod {
  if (value === "morning" || value === "afternoon") return value;
  throw new HttpError(400, "考勤时段无效");
}

function sessionJson(row: SessionRow | null) {
  if (!row) return null;
  return {
    id: row.id,
    date: row.attendance_date,
    period: row.period,
    status: row.status,
    completedAt: row.completed_at,
    completedBy: row.completed_by,
  };
}

async function findSession(db: D1Database, date: string, period: AttendancePeriod): Promise<SessionRow | null> {
  return db.prepare(
    `SELECT id, attendance_date, period, status, completed_at, completed_by
     FROM attendance_sessions WHERE attendance_date = ?1 AND period = ?2`,
  ).bind(date, period).first<SessionRow>();
}

async function activeStudents(db: D1Database): Promise<StudentRow[]> {
  const { results } = await db.prepare(
    `SELECT students.id, accounts.display_name, accounts.student_number,
            students.group_number, students.exam_preparation,
            students.attendance_order, accounts.is_active
     FROM students JOIN accounts ON accounts.id = students.account_id
     WHERE accounts.role = 'student'
     ORDER BY students.attendance_order`,
  ).all<StudentRow>();
  return results;
}

async function attendanceRecords(db: D1Database, sessionId: string): Promise<RecordRow[]> {
  const { results } = await db.prepare(
    `SELECT student_id, status, marked_at FROM attendance_records WHERE session_id = ?1`,
  ).bind(sessionId).all<RecordRow>();
  return results;
}

async function readAttendance(db: D1Database, date: string, period: AttendancePeriod): Promise<Response> {
  const session = await findSession(db, date, period);
  if (!session) throw new HttpError(404, "该考勤场次尚未创建");
  const [students, records] = await Promise.all([activeStudents(db), attendanceRecords(db, session.id)]);
  const recordByStudent = new Map(records.map((record) => [record.student_id, record]));
  return Response.json({
    session: sessionJson(session),
    students: students.map((student) => {
      const excluded = isAttendanceExcluded({ examPreparation: student.exam_preparation === 1 }, date);
      const record = excluded ? undefined : recordByStudent.get(student.id);
      return {
        id: student.id,
        name: student.display_name,
        studentNumber: student.student_number,
        groupNumber: student.group_number,
        attendanceOrder: student.attendance_order,
        excluded,
        status: record?.status ?? null,
        markedAt: record?.marked_at ?? null,
      };
    }),
  });
}

async function createAttendanceSession(db: D1Database, account: CurrentAccount, body: Record<string, unknown>): Promise<Response> {
  const date = readDate(body.date);
  const period = readPeriod(body.period);
  const existing = await findSession(db, date, period);
  if (existing) return Response.json({ session: sessionJson(existing) });

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const statements: D1PreparedStatement[] = [db.prepare(
    `INSERT INTO attendance_sessions (id, attendance_date, period, status, created_at, updated_at)
     VALUES (?1, ?2, ?3, 'open', ?4, ?4)`,
  ).bind(id, date, period, now)];
  for (const student of await activeStudents(db)) {
    if (isAttendanceExcluded({ examPreparation: student.exam_preparation === 1 }, date)) continue;
    statements.push(db.prepare(
      `INSERT INTO attendance_records (session_id, student_id, status, marked_by, marked_at)
       VALUES (?1, ?2, 'present', ?3, ?4)`,
    ).bind(id, student.id, account.id, now));
  }
  statements.push(auditStatement(db, {
    actorId: account.id,
    action: "attendance.session.create",
    targetType: "attendance_session",
    targetId: id,
    result: "success",
    after: { date, period },
  }));
  await db.batch(statements);
  return Response.json({ session: { id, date, period, status: "open", completedAt: null, completedBy: null } }, { status: 201 });
}

async function updateAttendance(db: D1Database, account: CurrentAccount, sessionId: string, body: Record<string, unknown>): Promise<Response> {
  const session = await db.prepare(
    `SELECT id, attendance_date, period, status, completed_at, completed_by
     FROM attendance_sessions WHERE id = ?1`,
  ).bind(sessionId).first<SessionRow>();
  if (!session) throw new HttpError(404, "考勤场次不存在");
  if (!Array.isArray(body.records)) throw new HttpError(400, "考勤记录格式无效");
  if (body.completed !== undefined && typeof body.completed !== "boolean") throw new HttpError(400, "完成状态格式无效");

  const students = await activeStudents(db);
  const studentById = new Map(students.map((student) => [student.id, student]));
  const currentRecords = await attendanceRecords(db, sessionId);
  const currentByStudent = new Map(currentRecords.map((record) => [record.student_id, record]));
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  for (const value of body.records) {
    if (!value || typeof value !== "object") throw new HttpError(400, "考勤记录格式无效");
    const input = value as Record<string, unknown>;
    const studentId = input.studentId;
    if (typeof studentId !== "string") throw new HttpError(400, "学生标识无效");
    const student = studentById.get(studentId);
    if (!student || isAttendanceExcluded({ examPreparation: student.exam_preparation === 1 }, session.attendance_date)) continue;
    const status = parseAttendanceStatus(input.status);
    if (currentByStudent.get(studentId)?.status === status) continue;
    if (currentByStudent.has(studentId)) {
      statements.push(db.prepare(
        `UPDATE attendance_records SET status = ?1, marked_by = ?2, marked_at = ?3
         WHERE session_id = ?4 AND student_id = ?5`,
      ).bind(status, account.id, now, sessionId, studentId));
    } else {
      statements.push(db.prepare(
        `INSERT INTO attendance_records (session_id, student_id, status, marked_by, marked_at)
         VALUES (?1, ?2, ?3, ?4, ?5)`,
      ).bind(sessionId, studentId, status, account.id, now));
    }
    statements.push(auditStatement(db, {
      actorId: account.id,
      action: "attendance.record.update",
      targetType: "attendance_record",
      targetId: `${sessionId}:${studentId}`,
      result: "success",
      before: { status: currentByStudent.get(studentId)?.status ?? null },
      after: { status },
      metadata: { date: session.attendance_date, period: session.period },
    }));
  }
  if (body.completed !== undefined) {
    const completed = body.completed === true;
    if ((completed && session.status === "completed") || (!completed && session.status === "open")) {
      if (!statements.length) return Response.json({ ok: true });
    } else {
      statements.push(db.prepare(
        `UPDATE attendance_sessions SET status = ?1, completed_at = ?2, completed_by = ?3, updated_at = ?2 WHERE id = ?4`,
      ).bind(completed ? "completed" : "open", completed ? now : null, completed ? account.id : null, sessionId));
      statements.push(auditStatement(db, {
        actorId: account.id,
        action: "attendance.session.complete",
        targetType: "attendance_session",
        targetId: sessionId,
        result: "success",
        before: { status: session.status },
        after: { status: completed ? "completed" : "open" },
      }));
    }
  }
  if (statements.length) await db.batch(statements);
  return Response.json({ ok: true });
}

export async function handleAttendanceRoute(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const isCollection = url.pathname === "/api/attendance";
  const isSessions = url.pathname === "/api/attendance/sessions";
  const match = url.pathname.match(/^\/api\/attendance\/([^/]+)$/);
  if (!isCollection && !isSessions && !match) return null;
  try {
    if (request.method !== "GET") requireSameOrigin(request);
    const account = await managerFor(env.DB, request);
    if (isCollection && request.method === "GET") {
      return readAttendance(env.DB, readDate(url.searchParams.get("date")), readPeriod(url.searchParams.get("period")));
    }
    if (isSessions && request.method === "POST") return createAttendanceSession(env.DB, account, await readJsonObject(request));
    if (match && request.method === "PUT") return updateAttendance(env.DB, account, match[1], await readJsonObject(request));
    return Response.json({ error: "考勤地址无效" }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}
