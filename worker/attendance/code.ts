import { HttpError } from "../http";

export function generateAttendanceCode(): string {
  const byte = new Uint8Array(1);
  do { crypto.getRandomValues(byte); } while (byte[0] >= 180);
  return String(10 + byte[0] % 90);
}

export async function verifyAttendanceCode(
  db: D1Database, sessionId: string, studentId: string, expected: string | null | undefined,
  code: unknown, now: Date,
): Promise<void> {
  const nowIso = now.toISOString();
  const attempts = await db.prepare(
    "SELECT locked_until FROM attendance_code_attempts WHERE session_id = ?1 AND student_id = ?2",
  ).bind(sessionId, studentId).first<{ locked_until: string | null }>();
  if (attempts?.locked_until && attempts.locked_until > nowIso) {
    throw new HttpError(429, "考勤码错误次数过多，请 60 秒后重试");
  }
  if (!expected) throw new HttpError(409, "考勤码尚未配置，请联系老师");
  const validFormat = typeof code === "string" && /^[1-9][0-9]$/.test(code);
  if (validFormat && code === expected) return;

  // Increment in SQL, including concurrent failures; a live lock cannot be extended or bypassed.
  const since = new Date(now.valueOf() - 60_000).toISOString();
  const lock = new Date(now.valueOf() + 60_000).toISOString();
  const state = await db.prepare(
    `INSERT INTO attendance_code_attempts (session_id, student_id, failure_count, window_started_at, locked_until)
     VALUES (?1, ?2, 1, ?3, NULL)
     ON CONFLICT(session_id, student_id) DO UPDATE SET
       failure_count = CASE WHEN window_started_at <= ?4 THEN 1 ELSE failure_count + 1 END,
       window_started_at = CASE WHEN window_started_at <= ?4 THEN ?3 ELSE window_started_at END,
       locked_until = CASE WHEN window_started_at > ?4 AND failure_count + 1 >= 5 THEN ?5 ELSE NULL END
     WHERE locked_until IS NULL OR locked_until <= ?3
     RETURNING locked_until`,
  ).bind(sessionId, studentId, nowIso, since, lock).first<{ locked_until: string | null }>();
  if (!state || state.locked_until) throw new HttpError(429, "考勤码错误次数过多，请 60 秒后重试");
  throw new HttpError(validFormat ? 422 : 400, validFormat ? "考勤码不正确，请重新输入" : "请输入 10–99 的两位考勤码");
}
