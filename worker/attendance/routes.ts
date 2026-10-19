import { auditStatement } from "../auth/routes";
import { getCurrentAccount, requireRole, type CurrentAccount } from "../auth/current-user";
import { errorResponse, HttpError, readJsonObject, requireSameOrigin } from "../http";
import { completeExpiredAttendance } from "./completion";
import { generateAttendanceCode, verifyAttendanceCode } from "./code";
import {
  CHECKIN_RADIUS_METERS,
  isAttendanceExcluded,
  parseAttendanceStatus,
  validateCheckInLocation,
  type AttendanceStatus,
} from "./domain";

type AttendancePeriod = "morning" | "afternoon";

interface SessionRow {
  id: string;
  attendance_date: string;
  period: AttendancePeriod;
  status: "open" | "completed";
  completed_at: string | null;
  completed_by: string | null;
  mode?: "manual" | "geolocation" | "code";
  checkin_code?: string | null;
  checkin_opens_at?: string | null;
  checkin_closes_at?: string | null;
  checkin_center_latitude?: number | null;
  checkin_center_longitude?: number | null;
  checkin_center_label?: string | null;
  checkin_radius_m?: number;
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
  checkin_source?: "system" | "manual" | "geolocation" | "code";
  location_accuracy_bucket?: "high" | "acceptable" | null;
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

function sessionJson(row: SessionRow | null, readOnly = false) {
  if (!row) return null;
  return {
    id: row.id,
    date: row.attendance_date,
    period: row.period,
    status: row.status,
    completedAt: row.completed_at,
    completedBy: row.completed_by,
    mode: row.mode ?? "manual",
    ...(!readOnly && row.mode === "code" ? { checkInCode: row.checkin_code } : {}),
    checkInOpensAt: row.checkin_opens_at ?? null,
    checkInClosesAt: row.checkin_closes_at ?? null,
    centerLatitude: row.checkin_center_latitude ?? null,
    centerLongitude: row.checkin_center_longitude ?? null,
    centerLabel: row.checkin_center_label ?? null,
    radiusMeters: row.checkin_radius_m ?? CHECKIN_RADIUS_METERS,
  };
}

async function findSession(db: D1Database, date: string, period: AttendancePeriod): Promise<SessionRow | null> {
  return db.prepare(
    `SELECT id, attendance_date, period, status, completed_at, completed_by,
            mode, checkin_opens_at, checkin_closes_at, checkin_center_latitude,
            checkin_center_longitude, checkin_center_label, checkin_radius_m, checkin_code
     FROM attendance_sessions WHERE attendance_date = ?1 AND period = ?2`,
  ).bind(date, period).first<SessionRow>();
}

function templateExclusionSql(dateParameter: string) {
  return `CASE WHEN accounts.student_number IN (
    SELECT value FROM json_each(COALESCE((SELECT value FROM app_settings WHERE key = 'attendance.template_exemptions'), '{"studentNumbers":[]}'), '$.studentNumbers')
  ) AND ${dateParameter} >= (SELECT json_extract(value, '$.effectiveFrom') FROM app_settings WHERE key = 'attendance.template_exemptions')
  THEN 1 ELSE students.exam_preparation END AS exam_preparation`;
}

async function activeStudents(db: D1Database, date: string): Promise<StudentRow[]> {
  const { results } = await db.prepare(
    `SELECT students.id, accounts.display_name, accounts.student_number,
            students.group_number, ${templateExclusionSql("?1")},
            students.attendance_order, accounts.is_active
     FROM students JOIN accounts ON accounts.id = students.account_id
     WHERE accounts.role = 'student' AND accounts.is_active = 1
     ORDER BY students.attendance_order`,
  ).bind(date).all<StudentRow>();
  return results;
}

async function attendanceRecords(db: D1Database, sessionId: string): Promise<RecordRow[]> {
  const { results } = await db.prepare(
    `SELECT student_id, status, marked_at, checkin_source, location_accuracy_bucket
     FROM attendance_records WHERE session_id = ?1`,
  ).bind(sessionId).all<RecordRow>();
  return results;
}

export async function readAttendance(db: D1Database, date: string, period: AttendancePeriod, readOnly = false): Promise<Response> {
  const session = await findSession(db, date, period);
  if (!session) throw new HttpError(404, "该考勤场次尚未创建");
  const [students, records] = await Promise.all([activeStudents(db, date), attendanceRecords(db, session.id)]);
  const recordByStudent = new Map(records.map((record) => [record.student_id, record]));
  return Response.json({
    session: sessionJson(session, readOnly),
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
        checkInSource: record?.checkin_source ?? null,
        accuracyBucket: record?.location_accuracy_bucket ?? null,
      };
    }),
  });
}

function readAttendanceIdentity(body: Record<string, unknown>): { date: string; period: AttendancePeriod; mode: "manual" | "geolocation" | "code" } {
  const date = readDate(body.date);
  const period = readPeriod(body.period);
  const mode = body.mode === undefined ? "manual" : body.mode;
  if (mode !== "manual" && mode !== "geolocation" && mode !== "code") throw new HttpError(400, "考勤模式无效");
  return { date, period, mode };
}

export function readAttendanceCreationInput(body: Record<string, unknown>) {
  const { date, period, mode } = readAttendanceIdentity(body);
  let opensAt: string | null = null;
  let closesAt: string | null = null;
  let centerLatitude: number | null = null;
  let centerLongitude: number | null = null;
  let centerLabel: string | null = null;
  if (mode !== "manual") {
    opensAt = readDateTime(body.opensAt, "签到开放时间");
    closesAt = readDateTime(body.closesAt, "签到截止时间");
    if (Date.parse(closesAt) <= Date.parse(opensAt)) throw new HttpError(400, "签到截止时间必须晚于开放时间");
    if (beijingDate(new Date(opensAt)) !== date || beijingDate(new Date(closesAt)) !== date) {
      throw new HttpError(400, "签到开放和截止时间必须在考勤当天");
    }
  }
  if (mode === "geolocation") {
    centerLatitude = readCoordinate(body.centerLatitude, -90, 90);
    centerLongitude = readCoordinate(body.centerLongitude, -180, 180);
    centerLabel = typeof body.centerLabel === "string" ? body.centerLabel.trim().slice(0, 120) || "地图选点" : "地图选点";
  }
  return { date, period, mode, opensAt, closesAt, centerLatitude, centerLongitude, centerLabel };
}

async function createAttendanceSession(db: D1Database, account: CurrentAccount, body: Record<string, unknown>): Promise<Response> {
  const { date, period, mode } = readAttendanceIdentity(body);
  const existing = await findSession(db, date, period);
  if (existing && (existing.mode ?? "manual") === mode) return Response.json({ session: sessionJson(existing) });
  if (existing && existing.mode !== "manual") throw new HttpError(409, "本场已发布签到，不能更换签到方式");
  const { opensAt, closesAt, centerLatitude, centerLongitude, centerLabel } = readAttendanceCreationInput(body);
  if (existing) {
    if (mode !== "geolocation") throw new HttpError(409, "该时段已有手动点名，请继续使用本场点名");
    if (existing.status !== "open") throw new HttpError(409, "已完成的点名场次不能改为定位签到");
    const manualEdit = await db.prepare(
      `SELECT id FROM audit_events
       WHERE action = 'attendance.record.update' AND target_type = 'attendance_record'
         AND target_id LIKE ?1 LIMIT 1`,
    ).bind(`${existing.id}:%`).first<{ id: string }>();
    if (manualEdit) throw new HttpError(409, "本场已有人工点名修改，无法切换；请继续使用手动点名");
    const now = new Date().toISOString();
    await db.batch([
      db.prepare(
        `UPDATE attendance_sessions SET mode = 'geolocation', checkin_opens_at = ?1,
           checkin_closes_at = ?2, checkin_center_latitude = ?3,
           checkin_center_longitude = ?4, checkin_center_label = ?5,
           checkin_radius_m = 75, updated_at = ?6 WHERE id = ?7`,
      ).bind(opensAt, closesAt, centerLatitude, centerLongitude, centerLabel, now, existing.id),
      db.prepare(
        `UPDATE attendance_records SET status = 'absent', marked_by = NULL,
           marked_at = ?1, checkin_source = 'system', location_accuracy_bucket = NULL
         WHERE session_id = ?2`,
      ).bind(now, existing.id),
      auditStatement(db, {
        actorId: account.id,
        action: "attendance.session.geolocation.publish",
        targetType: "attendance_session",
        targetId: existing.id,
        result: "success",
        before: { mode: existing.mode ?? "manual" },
        after: { mode: "geolocation", attendanceStatusesReset: "absent" },
        metadata: { date, period },
      }),
    ]);
    return Response.json({ session: sessionJson({
      ...existing,
      mode: "geolocation",
      checkin_opens_at: opensAt,
      checkin_closes_at: closesAt,
      checkin_center_latitude: centerLatitude,
      checkin_center_longitude: centerLongitude,
      checkin_center_label: centerLabel,
      checkin_radius_m: CHECKIN_RADIUS_METERS,
    }) });
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const checkInCode = mode === "code" ? generateAttendanceCode() : null;
  const statements: D1PreparedStatement[] = [db.prepare(
    `INSERT INTO attendance_sessions (
       id, attendance_date, period, status, created_at, updated_at, mode,
       checkin_opens_at, checkin_closes_at, checkin_center_latitude,
       checkin_center_longitude, checkin_center_label, checkin_radius_m, checkin_code
     ) VALUES (?1, ?2, ?3, 'open', ?4, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 75, ?11)
     ON CONFLICT(attendance_date, period) DO NOTHING`,
  ).bind(id, date, period, now, mode, opensAt, closesAt, centerLatitude, centerLongitude, centerLabel, checkInCode)];
  statements.push(auditStatement(db, {
    actorId: account.id, action: "attendance.session.create", targetType: "attendance_session",
    targetId: id, result: "success", after: { date, period, mode },
  }, true));
  for (const student of await activeStudents(db, date)) {
    if (isAttendanceExcluded({ examPreparation: student.exam_preparation === 1 }, date)) continue;
    statements.push(db.prepare(
      `INSERT INTO attendance_records (
         session_id, student_id, status, marked_by, marked_at, checkin_source
       ) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM attendance_sessions WHERE id = ?1)`,
    ).bind(id, student.id, mode !== "manual" ? "absent" : "present", mode !== "manual" ? null : account.id, now, mode !== "manual" ? "system" : "manual"));
  }
  const results = await db.batch(statements);
  if (results[0]?.meta.changes === 0) {
    const published = await findSession(db, date, period);
    if (published?.mode !== mode) throw new HttpError(409, "本场已发布考勤，不能更换签到方式");
    return Response.json({ session: sessionJson(published) });
  }
  return Response.json({ session: sessionJson({
    id, attendance_date: date, period, status: "open", completed_at: null, completed_by: null,
    mode, checkin_code: checkInCode, checkin_opens_at: opensAt, checkin_closes_at: closesAt,
    checkin_center_latitude: centerLatitude, checkin_center_longitude: centerLongitude,
    checkin_center_label: centerLabel,
    checkin_radius_m: CHECKIN_RADIUS_METERS,
  }) }, { status: 201 });
}

function readCoordinate(value: unknown, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new HttpError(400, "签到地点坐标无效");
  }
  return value;
}

function readDateTime(value: unknown, label: string): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new HttpError(400, `${label}无效`);
  return new Date(value).toISOString();
}

function beijingDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}

async function studentProfile(db: D1Database, accountId: string, date: string): Promise<StudentRow | null> {
  return db.prepare(
    `SELECT students.id, accounts.display_name, accounts.student_number,
            students.group_number, ${templateExclusionSql("?2")},
            students.attendance_order, accounts.is_active
     FROM students JOIN accounts ON accounts.id = students.account_id
     WHERE accounts.id = ?1 AND accounts.role = 'student' AND accounts.is_active = 1`,
  ).bind(accountId, date).first<StudentRow>();
}

async function studentCheckInTasks(db: D1Database, account: CurrentAccount): Promise<Response> {
  const now = new Date();
  const nowIso = now.toISOString();
  const date = beijingDate(now);
  const student = await studentProfile(db, account.id, date);
  if (!student || isAttendanceExcluded({ examPreparation: student.exam_preparation === 1 }, date)) {
    return Response.json({ tasks: [] });
  }
  const { results } = await db.prepare(
    `SELECT id, attendance_date, period, status, completed_at, completed_by,
            mode, checkin_opens_at, checkin_closes_at, checkin_radius_m,
            checkin_center_latitude, checkin_center_longitude
     FROM attendance_sessions
     WHERE attendance_date = ?1 AND (mode = 'geolocation' OR mode = 'code') AND status = 'open'
       AND checkin_opens_at <= ?2 AND checkin_closes_at >= ?2
     ORDER BY checkin_opens_at LIMIT 2`,
  ).bind(date, nowIso).all<SessionRow>();
  const tasks = [];
  for (const session of results) {
    const record = await db.prepare(
      `SELECT student_id, status, marked_at, checkin_source, location_accuracy_bucket
       FROM attendance_records WHERE session_id = ?1 AND student_id = ?2`,
    ).bind(session.id, student.id).first<RecordRow>();
    tasks.push({
      id: session.id,
      mode: session.mode,
      date: session.attendance_date,
      period: session.period,
      opensAt: session.checkin_opens_at,
      closesAt: session.checkin_closes_at,
      centerLatitude: session.checkin_center_latitude ?? null,
      centerLongitude: session.checkin_center_longitude ?? null,
      status: record?.status ?? "absent",
      checkedIn: (record?.checkin_source === "geolocation" || record?.checkin_source === "code") && record.status === "present",
      markedAt: record?.marked_at ?? null,
      accuracyBucket: record?.location_accuracy_bucket ?? null,
    });
  }
  return Response.json({ tasks });
}

async function studentCheckIn(db: D1Database, account: CurrentAccount, sessionId: string, body: Record<string, unknown>): Promise<Response> {
  const session = await db.prepare(
    `SELECT id, attendance_date, period, status, completed_at, completed_by,
            mode, checkin_opens_at, checkin_closes_at, checkin_center_latitude,
            checkin_center_longitude, checkin_center_label, checkin_radius_m, checkin_code
     FROM attendance_sessions WHERE id = ?1`,
  ).bind(sessionId).first<SessionRow>();
  if (!session || (session.mode !== "geolocation" && session.mode !== "code")) throw new HttpError(404, "签到任务不存在");
  const student = await studentProfile(db, account.id, session.attendance_date);
  if (!student || isAttendanceExcluded({ examPreparation: student.exam_preparation === 1 }, session.attendance_date)) {
    throw new HttpError(403, "当前账号不在本场考勤名单中");
  }
  const existing = await db.prepare(
    `SELECT student_id, status, marked_at, checkin_source, location_accuracy_bucket
     FROM attendance_records WHERE session_id = ?1 AND student_id = ?2`,
  ).bind(session.id, student.id).first<RecordRow>();
  if (session.mode === "code" && !existing) throw new HttpError(403, "当前账号不在本场考勤名单中");
  if ((existing?.checkin_source === "geolocation" || existing?.checkin_source === "code") && existing.status === "present") {
    return Response.json({ checkedIn: true, alreadyCheckedIn: true, status: "present", markedAt: existing.marked_at, accuracyBucket: existing.location_accuracy_bucket });
  }
  if (existing?.checkin_source === "manual") throw new HttpError(409, "该场次考勤已由老师处理，请联系老师核对");

  const now = new Date();
  const nowIso = now.toISOString();
  if (session.status !== "open" || session.attendance_date !== beijingDate(now)
    || !session.checkin_opens_at || !session.checkin_closes_at
    || nowIso < session.checkin_opens_at || nowIso > session.checkin_closes_at) {
    throw new HttpError(409, "当前不在签到时间内");
  }
  let accuracyBucket: "high" | "acceptable" | null = null;
  if (session.mode === "code") {
    await verifyAttendanceCode(db, sessionId, student.id, session.checkin_code, body.code, now);
  } else {
    if (typeof session.checkin_center_latitude !== "number" || typeof session.checkin_center_longitude !== "number") {
      throw new HttpError(409, "签到地点尚未配置，请联系老师");
    }
    const result = validateCheckInLocation({
      latitude: body.latitude as number,
      longitude: body.longitude as number,
      accuracy: body.accuracy as number,
    }, { latitude: session.checkin_center_latitude, longitude: session.checkin_center_longitude });
    if (!result.accepted) {
      throw new HttpError(422, result.reason === "outside_range"
        ? `设备定位距签到中心约 ${Math.ceil(result.distanceMeters)} 米，超出 ${CHECKIN_RADIUS_METERS} 米签到范围（报告定位误差约 ${Math.ceil(body.accuracy as number)} 米）。请重新定位或联系老师核对。`
        : "定位精度不足，请重试或联系老师核对");
    }
    accuracyBucket = result.accuracyBucket;
  }
  const source = session.mode;
  // The final write rechecks the window, lock and source in the same statement.
  const writeGuard = `EXISTS (SELECT 1 FROM attendance_sessions WHERE id = ?1 AND status = 'open'
    AND checkin_opens_at <= ?4 AND checkin_closes_at >= ?4)
    AND (?6 != 'code' OR NOT EXISTS (SELECT 1 FROM attendance_code_attempts
      WHERE session_id = ?1 AND student_id = ?2 AND locked_until > ?4))`;

  await db.batch([
    db.prepare(
      `INSERT INTO attendance_records (
         session_id, student_id, status, marked_by, marked_at, checkin_source, location_accuracy_bucket
       ) SELECT ?1, ?2, 'present', ?3, ?4, ?6, ?5 WHERE ${writeGuard}
       ON CONFLICT (session_id, student_id) DO UPDATE SET
         status = 'present', marked_by = excluded.marked_by, marked_at = excluded.marked_at,
         checkin_source = excluded.checkin_source, location_accuracy_bucket = excluded.location_accuracy_bucket
       WHERE attendance_records.checkin_source = 'system' AND attendance_records.status = 'absent'`,
    ).bind(session.id, student.id, account.id, nowIso, accuracyBucket, source),
    auditStatement(db, {
      actorId: account.id,
      action: source === "code" ? "attendance.checkin.code" : "attendance.checkin.location",
      targetType: "attendance_record",
      targetId: `${session.id}:${student.id}`,
      result: "success",
      after: { status: "present", checkInSource: source, accuracyBucket },
      metadata: { date: session.attendance_date, period: session.period },
    }, true),
  ]);
  const saved = await db.prepare(
    `SELECT student_id, status, marked_at, checkin_source, location_accuracy_bucket
     FROM attendance_records WHERE session_id = ?1 AND student_id = ?2`,
  ).bind(session.id, student.id).first<RecordRow>();
  if (saved?.checkin_source !== source || saved.status !== "present") {
    if (source === "code") {
      const lock = await db.prepare("SELECT locked_until FROM attendance_code_attempts WHERE session_id = ?1 AND student_id = ?2")
        .bind(sessionId, student.id).first<{ locked_until: string | null }>();
      if (lock?.locked_until && lock.locked_until > nowIso) throw new HttpError(429, "考勤码错误次数过多，请 60 秒后重试");
    }
    throw new HttpError(409, "该场次考勤已由老师处理，请联系老师核对");
  }
  return Response.json({ checkedIn: true, status: "present", markedAt: saved.marked_at, accuracyBucket: saved.location_accuracy_bucket });
}

async function updateAttendance(db: D1Database, account: CurrentAccount, sessionId: string, body: Record<string, unknown>): Promise<Response> {
  const session = await db.prepare(
    `SELECT id, attendance_date, period, status, completed_at, completed_by, mode
     FROM attendance_sessions WHERE id = ?1`,
  ).bind(sessionId).first<SessionRow>();
  if (!session) throw new HttpError(404, "考勤场次不存在");
  if (!Array.isArray(body.records)) throw new HttpError(400, "考勤记录格式无效");
  if (body.completed !== undefined && typeof body.completed !== "boolean") throw new HttpError(400, "完成状态格式无效");

  const students = await activeStudents(db, session.attendance_date);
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
        `UPDATE attendance_records SET status = ?1, marked_by = ?2, marked_at = ?3,
           checkin_source = 'manual', location_accuracy_bucket = NULL
         WHERE session_id = ?4 AND student_id = ?5`,
      ).bind(status, account.id, now, sessionId, studentId));
    } else {
      statements.push(db.prepare(
        `INSERT INTO attendance_records (session_id, student_id, status, marked_by, marked_at, checkin_source)
         VALUES (?1, ?2, ?3, ?4, ?5, 'manual')`,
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
  if (body.completed === true && session.status !== "completed") {
    statements.push(db.prepare(
        `UPDATE attendance_sessions SET status = 'completed', completed_at = ?1, completed_by = ?2, updated_at = ?1
         WHERE id = ?3 AND status = 'open'`,
      ).bind(now, account.id, sessionId));
    statements.push(auditStatement(db, {
        actorId: account.id,
        action: "attendance.session.complete",
        targetType: "attendance_session",
        targetId: sessionId,
        result: "success",
        before: { status: session.status },
        after: { status: "completed" },
      }, true));
  }
  if (statements.length) await db.batch(statements);
  return Response.json({ ok: true });
}

async function deleteAttendance(db: D1Database, account: CurrentAccount, sessionId: string): Promise<Response> {
  const session = await db.prepare(
    "SELECT id, attendance_date, period, status, mode FROM attendance_sessions WHERE id = ?1",
  ).bind(sessionId).first<SessionRow>();
  if (!session) throw new HttpError(404, "考勤场次不存在");
  await db.batch([
    // The attendance_records foreign key cascades deletion within this batch.
    db.prepare("DELETE FROM attendance_sessions WHERE id = ?1").bind(sessionId),
    auditStatement(db, {
      actorId: account.id,
      action: "attendance.session.delete",
      targetType: "attendance_session",
      targetId: sessionId,
      result: "success",
      before: { date: session.attendance_date, period: session.period, status: session.status, mode: session.mode },
    }),
  ]);
  return Response.json({ ok: true });
}

export async function readAttendanceExport(db: D1Database, start: string | null = null, end: string | null = null): Promise<Response> {
      if ((start === null) !== (end === null)) throw new HttpError(400, "请同时选择导出开始和结束日期");
      if (start && end && (readDate(start) > readDate(end))) throw new HttpError(400, "开始日期不能晚于结束日期");
      const bounds = start && end ? " WHERE attendance_date >= ?1 AND attendance_date <= ?2" : "";
      const query = db.prepare(`SELECT id, attendance_date AS date, period FROM attendance_sessions${bounds} ORDER BY attendance_date, period`);
      const sessions = await (start && end ? query.bind(start, end) : query).all<{ id: string; date: string; period: AttendancePeriod }>();
      const recordsQuery = db.prepare(`SELECT r.session_id AS sessionId, a.student_number AS studentNumber, r.status,
        s.exam_preparation AS examPreparation, x.attendance_date AS date
        FROM attendance_records r JOIN attendance_sessions x ON x.id = r.session_id
        JOIN students s ON s.id = r.student_id JOIN accounts a ON a.id = s.account_id
        ${start && end ? "WHERE x.attendance_date >= ?1 AND x.attendance_date <= ?2" : ""}`);
      const records = await (start && end ? recordsQuery.bind(start, end) : recordsQuery).all<{ sessionId: string; studentNumber: string; status: AttendanceStatus; examPreparation: number; date: string }>();
      const students = await db.prepare(`SELECT accounts.student_number AS studentNumber, accounts.display_name AS name,
        students.gender, ${templateExclusionSql("?1")}
        FROM students JOIN accounts ON accounts.id = students.account_id WHERE accounts.role = 'student' AND accounts.is_active = 1
        ORDER BY students.attendance_order`).bind(beijingDate(new Date())).all<{ studentNumber: string; name: string; gender: string; exam_preparation: number }>();
      return Response.json({ students: students.results.map((student) => ({ studentNumber: student.studentNumber, name: student.name,
        gender: student.gender, excluded: student.exam_preparation === 1 })), sessions: sessions.results, records: records.results.map((record) => ({
        sessionId: record.sessionId, studentNumber: record.studentNumber, status: record.status,
        excluded: isAttendanceExcluded({ examPreparation: record.examPreparation === 1 }, record.date),
      })) });
}

export async function handleAttendanceRoute(request: Request, env: Env): Promise<Response | null> {
  const response = await attendanceRoute(request, env);
  if (response) response.headers.set("Cache-Control", "private, no-store");
  return response;
}

async function attendanceRoute(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const isMapConfig = url.pathname === "/api/attendance/map-config";
  const isAmapProxy = url.pathname.startsWith("/_AMapService/");
  if (isMapConfig || isAmapProxy) {
    try {
      if (request.method !== "GET") throw new HttpError(405, "请求方法无效");
      await managerFor(env.DB, request);
      const origin = request.headers.get("Origin");
      const fetchSite = request.headers.get("Sec-Fetch-Site");
      if ((origin && origin !== url.origin) || (fetchSite && fetchSite !== "same-origin")) {
        throw new HttpError(403, "请求来源无效");
      }
      if (isMapConfig) {
        if (!env.AMAP_JS_API_KEY) throw new HttpError(503, "高德地图 Key 尚未配置");
        return Response.json({ key: env.AMAP_JS_API_KEY, serviceHost: `${url.origin}/_AMapService` });
      }
      if (!/^\/_AMapService\/v3\/geocode\/geo$/.test(url.pathname)) throw new HttpError(404, "地图服务地址无效");
      if (!env.AMAP_JS_API_SECURITY_CODE) throw new HttpError(503, "高德地图安全码尚未配置");
      const upstream = new URL("https://restapi.amap.com/v3/geocode/geo");
      url.searchParams.forEach((value, key) => {
        if (key.toLowerCase() !== "jscode") upstream.searchParams.set(key, value);
      });
      upstream.searchParams.set("jscode", env.AMAP_JS_API_SECURITY_CODE);
      const response = await fetch(upstream);
      return new Response(response.body, {
        status: response.status,
        headers: {
          "Content-Type": response.headers.get("Content-Type") ?? "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    } catch (error) {
      return errorResponse(error);
    }
  }
  const isCollection = url.pathname === "/api/attendance";
  const isExport = url.pathname === "/api/attendance/export";
  const isTemplatePolicy = url.pathname === "/api/attendance/template-policy";
  const isSessions = url.pathname === "/api/attendance/sessions";
  const isStudentCheckInTasks = url.pathname === "/api/attendance/check-in";
  const checkInMatch = url.pathname.match(/^\/api\/attendance\/([^/]+)\/check-in$/);
  const match = url.pathname.match(/^\/api\/attendance\/([^/]+)$/);
  if (!isTemplatePolicy && !isExport && !isCollection && !isSessions && !isStudentCheckInTasks && !checkInMatch && !match) return null;
  try {
    if (request.method !== "GET") requireSameOrigin(request);
    if (isStudentCheckInTasks && request.method === "GET") {
      const account = await studentFor(env.DB, request);
      await completeExpiredAttendance(env.DB);
      return await studentCheckInTasks(env.DB, account);
    }
    if (checkInMatch && request.method === "POST") {
      const account = await studentFor(env.DB, request);
      await completeExpiredAttendance(env.DB);
      return await studentCheckIn(env.DB, account, checkInMatch[1], await readJsonObject(request));
    }
    const account = await managerFor(env.DB, request);
    if (!account.readOnly && (((isCollection || isExport) && request.method === "GET") || (match && request.method === "PUT"))) {
      await completeExpiredAttendance(env.DB);
    }
    if (isExport && request.method === "POST") {
      await auditStatement(env.DB, { actorId: account.id, action: "attendance.export", targetType: "attendance", targetId: null, result: "success" }).run();
      return Response.json({ ok: true });
    }
    if (isTemplatePolicy && request.method === "POST") {
      const body = await readJsonObject(request);
      if (!Array.isArray(body.studentNumbers) || body.studentNumbers.length > 100 || body.studentNumbers.some((value) => typeof value !== "string" || !/^\d{4,20}$/.test(value))) throw new HttpError(400, "模板免考勤名单无效");
      const studentNumbers = [...new Set(body.studentNumbers as string[])].sort();
      const existing = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'attendance.template_exemptions'").first<{ value: string }>();
      if (existing && JSON.stringify(JSON.parse(existing.value).studentNumbers) === JSON.stringify(studentNumbers)) return Response.json({ ok: true });
      const now = new Date();
      await env.DB.batch([
        env.DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('attendance.template_exemptions', ?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(JSON.stringify({ studentNumbers, effectiveFrom: beijingDate(now) }), now.toISOString()),
        auditStatement(env.DB, { actorId: account.id, action: "attendance.template.exemptions.update", targetType: "setting", targetId: "attendance.template_exemptions", result: "success", metadata: { excludedCount: studentNumbers.length, effectiveFrom: beijingDate(now) } }),
      ]);
      return Response.json({ ok: true });
    }
    if (isExport && request.method === "GET") return await readAttendanceExport(env.DB, url.searchParams.get("start"), url.searchParams.get("end"));
    if (isCollection && request.method === "GET") {
      return await readAttendance(env.DB, readDate(url.searchParams.get("date")), readPeriod(url.searchParams.get("period")), !!account.readOnly);
    }
    if (isSessions && request.method === "POST") return await createAttendanceSession(env.DB, account, await readJsonObject(request));
    if (match && request.method === "PUT") return await updateAttendance(env.DB, account, match[1], await readJsonObject(request));
    if (match && request.method === "DELETE") return await deleteAttendance(env.DB, account, match[1]);
    return Response.json({ error: "考勤地址无效" }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}

function studentFor(db: D1Database, request: Request): Promise<CurrentAccount> {
  return getCurrentAccount(db, request).then((account) => {
    if (!account) throw new HttpError(401, "请先登录");
    if (requireRole(account, ["student"])) throw new HttpError(403, "没有权限执行此操作");
    return account;
  });
}
