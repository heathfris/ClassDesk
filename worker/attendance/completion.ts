import { auditStatement } from "../auth/routes";

export async function completeExpiredAttendance(db: D1Database, now = new Date()): Promise<void> {
  const nowIso = now.toISOString();
  const { results } = await db.prepare(
    `SELECT id, checkin_closes_at FROM attendance_sessions
     WHERE (mode = 'geolocation' OR mode = 'code') AND status = 'open' AND checkin_closes_at <= ?1`,
  ).bind(nowIso).all<{ id: string; checkin_closes_at: string }>();
  for (const session of results) {
    await db.batch([
      db.prepare(
        `UPDATE attendance_sessions SET status = 'completed', completed_at = ?1,
           completed_by = NULL, updated_at = ?2
         WHERE id = ?3 AND status = 'open' AND (mode = 'geolocation' OR mode = 'code') AND checkin_closes_at <= ?2`,
      ).bind(session.checkin_closes_at, nowIso, session.id),
      auditStatement(db, {
        actorId: null, action: "attendance.session.auto_complete", targetType: "attendance_session",
        targetId: session.id, result: "success", before: { status: "open" },
        after: { status: "completed" }, metadata: { deadline: session.checkin_closes_at },
      }, true),
    ]);
  }
}
