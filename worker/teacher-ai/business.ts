import { handleAttendanceRoute, readAttendanceCreationInput } from "../attendance/routes";
import { handleAssignmentRoute } from "../assignments/routes";
import { handleStudentRoute } from "../students/routes";
import { readStudentInput } from "../students/domain";
import { readAssignmentInput } from "../assignments/domain";
import { retentionEnd } from "../submissions/domain";
import { HttpError } from "../http";
import { actions, labels, type Action, type Params, type TaskRow } from "./types";
import { authorize, digest, nowISO, sessionHash } from "./security";
import { dailyAvailable, eventStatement, setScope } from "./daily-audit";

export type Snapshot = { sql: string; args: (string | number)[]; value: string };
const identityFields = new Set(["name", "studentNumber", "title", "note", "centerLabel"]);
const allowedFields = new Set(["studentId", "assignmentId", "from", "to", "date", "period", "mode", "opensAt", "closesAt", "centerLatitude", "centerLongitude", "centerLabel", "name", "studentNumber", "gender", "groupNumber", "isGroupLeader", "defaultAssignmentExpected", "examPreparation", "nonSubmissionReason", "attendanceOrder", "inCompletionLedger", "ledgerBlankFrom", "title", "assignedOn", "kind", "dueAt", "note", "targetStudentIds"]);

export function cleanParams(input: unknown): Params {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpError(400, "请使用参数卡片填写资料");
  const out: Params = {};
  for (const [k, v] of Object.entries(input)) {
    if (!allowedFields.has(k)) throw new HttpError(400, "参数包含不支持的字段");
    if (k === "targetStudentIds") {
      if (!Array.isArray(v) || v.length > 100 || v.some((s) => typeof s !== "string" || s.length > 100)) throw new HttpError(400, "应交名单无效");
    } else if (v !== null && !["string", "number", "boolean"].includes(typeof v)) throw new HttpError(400, "参数格式无效");
    if (typeof v === "string" && v.length > 500) throw new HttpError(400, "参数过长");
    if (typeof v === "number" && !Number.isFinite(v)) throw new HttpError(400, "数字无效");
    out[k] = v;
  }
  return out;
}
export function splitParams(params: Params) {
  return {
    safe: Object.fromEntries(Object.entries(params).filter(([key]) => !identityFields.has(key))),
    private: Object.fromEntries(Object.entries(params).filter(([key]) => identityFields.has(key))),
  };
}
export async function taskParams(db: D1Database, row: TaskRow): Promise<Params> {
  const form = await db.prepare("SELECT form_json FROM teacher_ai_forms WHERE task_id=? AND owner_id=?").bind(row.id, row.owner_id).first<{ form_json: string }>();
  return { ...JSON.parse(row.params_json), ...JSON.parse(form?.form_json ?? "{}") };
}

export function dateOnly(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) throw new HttpError(400, "日期格式无效");
  return value;
}
function dateTime(value: unknown) {
  if (typeof value !== "string" || !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw new HttpError(400, "时间必须包含时区（Asia/Shanghai +08:00）");
  return new Date(value).toISOString();
}

export function missingFor(action: Action, p: Params) {
  const keys: Record<Action, string[]> = {
    query: ["from", "to"], "attendance.create": ["date", "period", "mode"],
    "student.create": ["name", "studentNumber", "gender", "groupNumber", "attendanceOrder", "isGroupLeader", "defaultAssignmentExpected", "examPreparation", "inCompletionLedger"],
    "student.edit": ["studentId", "name", "studentNumber", "gender", "groupNumber", "attendanceOrder", "isGroupLeader", "defaultAssignmentExpected", "examPreparation", "inCompletionLedger"],
    "student.disable": ["studentId"], "student.enable": ["studentId"], "student.reset_password": ["studentId"],
    "assignment.create": ["title", "assignedOn", "kind", "dueAt", "targetStudentIds"],
    "assignment.publish": ["assignmentId"], "assignment.reschedule": ["assignmentId", "dueAt"],
  };
  const required = [...keys[action]];
  if (action === "attendance.create" && p.mode && p.mode !== "manual") required.push("opensAt", "closesAt");
  if (action === "attendance.create" && p.mode === "geolocation") required.push("centerLatitude", "centerLongitude");
  return required.filter((k) => p[k] === undefined || p[k] === null || p[k] === "" || (Array.isArray(p[k]) && !(p[k] as unknown[]).length));
}

async function capture(db: D1Database, sql: string, args: Snapshot["args"]): Promise<Snapshot> {
  const value = await db.prepare(sql).bind(...args).first<string>("value");
  return { sql, args, value: value ?? "null" };
}
const studentState = `SELECT json_group_array(json_object('id',s.id,'account',s.account_id,'name',a.display_name,'number',a.student_number,'active',a.is_active,'changed',a.password_changed_at,'updated',a.updated_at,'gender',s.gender,'group',s.group_number,'leader',s.is_group_leader,'expected',s.default_assignment_expected,'exam',s.exam_preparation,'reason',s.non_submission_reason,'order',s.attendance_order,'ledger',s.in_completion_ledger,'blank',s.ledger_blank_from)) AS value FROM (SELECT * FROM students ORDER BY id) s JOIN accounts a ON a.id=s.account_id`;
const assignmentState = `SELECT json_group_array(json_object('id',id,'title',title,'date',assigned_on,'kind',kind,'due',due_at,'status',status,'note',note,'updated',updated_at,'deleted',deleted_at,'published',published_at)) AS value FROM assignments WHERE id=?`;

export async function snapshots(db: D1Database, action: Action, p: Params) {
  const states: Snapshot[] = [];
  // Student roster is relevant for creation, publishing and attendance snapshots.
  if (action.startsWith("student.") || action === "attendance.create" || action === "assignment.create" || action === "assignment.publish") states.push(await capture(db, studentState, []));
  if (action.startsWith("student.") && action !== "student.create") states.push(await capture(db, "SELECT json_group_array(json_object('id',id,'expires',expires_at,'revoked',revoked_at)) AS value FROM (SELECT * FROM sessions WHERE account_id=(SELECT account_id FROM students WHERE id=?) ORDER BY id)", [String(p.studentId)]));
  if (action.startsWith("assignment.") && action !== "assignment.create") {
    states.push(await capture(db, assignmentState, [String(p.assignmentId)]));
    states.push(await capture(db, "SELECT json_group_array(json_object('id',student_id,'expected',is_expected,'name',student_name_snapshot,'group',group_number_snapshot)) AS value FROM (SELECT * FROM assignment_targets WHERE assignment_id=? ORDER BY student_id)", [String(p.assignmentId)]));
    states.push(await capture(db, "SELECT json_group_array(json_object('id',id,'expires',expires_at,'deleted',deleted_at,'objectDeleted',object_deleted_at,'submitted',submitted_at,'key',object_key)) AS value FROM (SELECT * FROM submissions WHERE assignment_id=? ORDER BY id)", [String(p.assignmentId)]));
  }
  if (action === "attendance.create") {
    states.push(await capture(db, "SELECT json_group_array(json_object('id',id,'status',status,'mode',mode,'updated',updated_at)) AS value FROM attendance_sessions WHERE attendance_date=? AND period=?", [String(p.date), String(p.period)]));
    states.push(await capture(db, "SELECT json_group_array(json_object('id',student_id,'status',status,'marked',marked_at,'source',checkin_source)) AS value FROM (SELECT * FROM attendance_records WHERE session_id IN (SELECT id FROM attendance_sessions WHERE attendance_date=? AND period=?) ORDER BY student_id)", [String(p.date), String(p.period)]));
    states.push(await capture(db, "SELECT COALESCE((SELECT value FROM app_settings WHERE key='attendance.template_exemptions'),'null') AS value", []));
    states.push(await capture(db, "SELECT json_group_array(id) AS value FROM (SELECT a.id FROM audit_events a JOIN attendance_sessions s ON a.target_id LIKE s.id || ':%' WHERE s.attendance_date=? AND s.period=? AND a.action='attendance.record.update' ORDER BY a.id)", [String(p.date), String(p.period)]));
  }
  return states;
}

export async function validatePlan(db: D1Database, action: Action, params: Params) {
  const p = { ...params };
  if (!actions.includes(action)) throw new HttpError(400, "不支持的操作");
  const missing = missingFor(action, p);
  if (missing.length) return { params: p, missing, impact: "请补齐卡片后生成确认；此时不会修改业务资料。" };
  let impact = "确认后按现有业务规则执行一次。";
  if (action === "query") {
    dateOnly(p.from); dateOnly(p.to);
    if (String(p.from) > String(p.to)) throw new HttpError(400, "开始日期不能晚于结束日期");
  } else if (action === "attendance.create") {
    if (p.mode !== "manual") {
      p.opensAt = dateTime(p.opensAt); p.closesAt = dateTime(p.closesAt);
    }
    readAttendanceCreationInput(p);
    impact = "按现有规则生成名单。手动点名默认出勤；考勤码/定位默认缺勤，待学生签到。";
  } else if (action.startsWith("student.")) {
    if (action !== "student.create" && !await db.prepare("SELECT s.id FROM students s JOIN accounts a ON a.id=s.account_id WHERE s.id=? AND a.role='student'").bind(p.studentId).first()) throw new HttpError(404, "请选择有效学生");
    if (action === "student.create" || action === "student.edit") {
      Object.assign(p, readStudentInput({ nonSubmissionReason: null, ...p }));
    }
    if (action === "student.reset_password") impact = "仅重置所选学生，沿用学号后四位；撤销旧登录会话。密码不会出现在聊天中。";
    if (action === "student.disable") impact = "仅停用所选账号并撤销旧会话；保留作业、考勤和台账历史。";
  } else if (action === "assignment.create") {
    p.dueAt = dateTime(p.dueAt);
    Object.assign(p, readAssignmentInput(p));
    impact = "只创建草稿；发布需另一个明确确认，发布时保存应交名单快照。";
  } else {
    const row = await db.prepare("SELECT * FROM assignments WHERE id=? AND deleted_at IS NULL").bind(p.assignmentId).first<{ status: string; due_at: string }>();
    if (!row) throw new HttpError(404, "请选择有效任务");
    if (action === "assignment.publish" && row.status !== "draft") throw new HttpError(409, "只有草稿可以发布");
    if (action === "assignment.reschedule") {
      if (row.status !== "published") throw new HttpError(409, "改期仅适用于已发布任务");
      p.dueAt = dateTime(p.dueAt);
      const { results } = await db.prepare("SELECT DISTINCT expires_at FROM submissions WHERE assignment_id=? AND deleted_at IS NULL ORDER BY expires_at").bind(p.assignmentId).all<{ expires_at: string }>();
      impact = `Asia/Shanghai：原截止 ${displayDate(row.due_at)} → 新截止 ${displayDate(String(p.dueAt))}。现有文件原过期 ${results.length ? results.map((r) => displayDate(r.expires_at)).join('、') : '无现有文件'} → ${displayDate(retentionEnd(String(p.dueAt)))}。保留原应交名单及组别快照；实际回收站仍从移入起保留36小时。`;
    }
  }
  return { params: p, missing: [], impact };
}
function displayDate(value: string) { return new Date(Date.parse(value) + 8 * 3600000).toISOString().slice(0, 16).replace("T", " "); }

export async function queryRecords(db: D1Database, p: Params) {
  dateOnly(p.from); dateOnly(p.to);
  if (String(p.from) > String(p.to)) throw new HttpError(400, "日期区间无效");
  const assignments = await db.prepare(`SELECT a.id, a.assigned_on AS date, a.kind, a.status,
    (SELECT count(*) FROM assignment_targets t WHERE t.assignment_id=a.id AND t.is_expected=1) AS expected,
    (SELECT count(*) FROM submissions s JOIN assignment_targets t ON t.assignment_id=s.assignment_id AND t.student_id=s.student_id WHERE s.assignment_id=a.id AND s.deleted_at IS NULL AND t.is_expected=1) AS submitted
    FROM assignments a WHERE a.assigned_on BETWEEN ? AND ? AND a.deleted_at IS NULL ORDER BY a.assigned_on,a.id`).bind(p.from, p.to).all();
  const attendance = await db.prepare(`SELECT s.attendance_date AS date,s.period,s.mode,s.status,r.status AS recordStatus,count(r.student_id) AS count
    FROM attendance_sessions s LEFT JOIN attendance_records r ON r.session_id=s.id WHERE s.attendance_date BETWEEN ? AND ? GROUP BY s.id,r.status ORDER BY s.attendance_date,s.period,r.status`).bind(p.from, p.to).all();
  const ledger = await db.prepare(`SELECT b.ledger_on AS date,b.source,m.kind,m.mark,count(m.student_id) AS count
    FROM completion_ledger_blocks b LEFT JOIN completion_ledger_marks m ON m.block_id=b.id WHERE b.ledger_on BETWEEN ? AND ? GROUP BY b.id,m.kind,m.mark ORDER BY b.ledger_on,m.kind,m.mark`).bind(p.from, p.to).all();
  const expected = assignments.results.reduce((n, r) => n + Number(r.expected), 0);
  const submitted = assignments.results.reduce((n, r) => n + Number(r.submitted), 0);
  const ledgerSubmitted = ledger.results.filter((r) => r.mark === "submitted").reduce((n, r) => n + Number(r.count), 0);
  return {
    from: p.from, to: p.to,
    assignments: assignments.results.map(({ id: _id, ...r }, i) => ({ code: `A${i + 1}`, ...r })),
    attendance: attendance.results, historicalLedger: ledger.results,
    metrics: { expected, submitted, ledgerSubmitted, completionRate: expected ? submitted / expected : null },
    definitions: { expected: "任务应交名单及组别快照；不取当前学生默认应交设置", submitted: "现存且未删除、属于应交名单的真实提交；不含导入台账", ledgerSubmitted: "历史台账已交格数，不等于任务份数或文件数", attendance: "按场次记录统计；无记录不推断为缺勤" },
    missingData: [...(assignments.results.length ? [] : ["区间没有任务记录"]), ...(attendance.results.length ? [] : ["区间没有考勤记录"]), ...(ledger.results.length ? [] : ["区间没有历史台账记录"])],
    note: "任务应交数来自任务快照；真实提交与历史台账分别统计。无记录表示缺失，不推断为未完成。",
  };
}

export type QueryReport = (Awaited<ReturnType<typeof queryRecords>> | import("./publication-count").PublicationCountReport) & { summary?: string; basis?: string; limitations?: string[]; evidence?: string[] };

export async function executeBusiness(request: Request, env: Env, task: TaskRow, p: Params, states: Snapshot[]) {
  const owner = await authorize(request, env);
  const tokenHash = await sessionHash(request);
  const start = Date.now();
  let committed = false;
  // Only batch is intercepted. The existing route still validates input and builds
  // the actual statements; all business SQL runs in the same real D1 transaction.
  const db = {
    prepare(sql: string) {
      const statement = env.DB.prepare(sql);
      if (!/INSERT INTO audit_events\s*\(/.test(sql)) return statement;
      return { bind(...values: unknown[]) {
        const safe = [...values]; safe[6] = null; safe[7] = null; safe[8] = JSON.stringify({ teacherAiTask: task.id });
        return statement.bind(...safe);
      } } as D1PreparedStatement;
    },
    async batch<T>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      await authorize(request, env);
      if (committed) throw new HttpError(409, "此任务已经执行");
      const now = nowISO();
      const conditions = states.map((s) => `(${s.sql})=?`).join(" AND ") || "1";
      const args = states.flatMap((s) => [...s.args, s.value]);
      const enhanced = await dailyAvailable(env.DB);
      const confirmationGuard = enhanced ? "AND (NOT EXISTS(SELECT 1 FROM teacher_ai_confirmation_sessions WHERE task_id=?) OR EXISTS(SELECT 1 FROM teacher_ai_confirmation_sessions WHERE task_id=? AND revision=? AND session_id=s.id))" : "";
      const gate = env.DB.prepare(`INSERT INTO teacher_ai_commits(task_id,valid,committed_at)
        SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE id=? AND owner_id=? AND status='executing' AND attempt=? AND confirmation_expires>? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND active_ms<120000)
          AND EXISTS(SELECT 1 FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND a.id=? AND a.role='owner' AND a.is_active=1 AND s.revoked_at IS NULL AND s.expires_at>? ${confirmationGuard})
          AND ${conditions} THEN 1 ELSE 0 END,?`).bind(task.id, task.id, owner.id, task.attempt, now, tokenHash, env.TEACHER_AI_OWNER_ID!, now, ...(enhanced ? [task.id, task.id, task.revision] : []), ...args, now);
      setScope(request, { taskId: task.id, attemptId: task.attempt ?? undefined });
      const oldAssignment = states.map((state) => { try { return JSON.parse(state.value); } catch { return null; } }).flat().find((value) => value?.due);
      const results = await env.DB.batch<T>([
        gate, ...statements,
        env.DB.prepare("UPDATE teacher_ai_tasks SET status='succeeded',result_json=?,lease_until=NULL,error=NULL,updated_at=? WHERE id=? AND attempt=?")
          .bind(JSON.stringify({ operation: task.action, committed: true, taskId: task.id }), now, task.id, task.attempt),
        env.DB.prepare("INSERT INTO teacher_ai_audit(id,task_id,owner_id,event,tool,elapsed_ms,created_at) VALUES (?,?,?,'committed',?,?,?)")
          .bind(crypto.randomUUID(), task.id, owner.id, task.action, Date.now() - start, now),
        ...(enhanced ? [eventStatement(env, request, { event: "execution.succeeded", tool: task.action!, params: p, revision: task.revision, receiptId: task.id, targetRef: String(p.studentId ?? p.assignmentId ?? task.id), changes: { fields: Object.keys(p), before: oldAssignment ? { dueAt: oldAssignment.due } : {}, after: p }, elapsedMs: Date.now() - start })] : []),
      ]);
      committed = true;
      return results.slice(1, 1 + statements.length);
    },
  } as D1Database;
  let path = ""; let method = "POST"; let body: Params = p;
  let handler: typeof handleStudentRoute;
  if (task.action === "attendance.create") { path = "/api/attendance/sessions"; handler = handleAttendanceRoute; }
  else if (task.action?.startsWith("student.")) {
    handler = handleStudentRoute;
    const suffix: Record<string, string> = { "student.disable": "disable", "student.enable": "enable", "student.reset_password": "reset-password" };
    path = task.action === "student.create" ? "/api/students" : `/api/students/${encodeURIComponent(String(p.studentId))}${suffix[task.action] ? `/${suffix[task.action]}` : ""}`;
    if (task.action === "student.edit") method = "PUT";
  } else {
    handler = handleAssignmentRoute;
    path = task.action === "assignment.create" ? "/api/assignments" : `/api/assignments/${encodeURIComponent(String(p.assignmentId))}${task.action === "assignment.publish" ? "/publish" : ""}`;
    if (task.action === "assignment.reschedule") {
      method = "PUT";
      const row = await env.DB.prepare("SELECT title,assigned_on,kind,note FROM assignments WHERE id=?").bind(p.assignmentId).first<{ title: string; assigned_on: string; kind: string; note: string }>();
      const { results } = await env.DB.prepare("SELECT student_id FROM assignment_targets WHERE assignment_id=? AND is_expected=1 ORDER BY student_id").bind(p.assignmentId).all<{ student_id: string }>();
      if (!row) throw new HttpError(409, "任务已变化，请重新确认");
      body = { title: row.title, assignedOn: row.assigned_on, kind: row.kind, note: row.note, dueAt: p.dueAt, targetStudentIds: results.map((r) => r.student_id) };
    }
  }
  const internal = new Request(new URL(path, request.url), { method, headers: request.headers, body: JSON.stringify(body) });
  const response = await handler(internal, { ...env, DB: db });
  if (!response?.ok) {
    const error = await response?.json() as { error?: string } | undefined;
    throw new HttpError(response?.status ?? 500, error?.error ?? "业务执行失败，请回查");
  }
  if (!committed) throw new HttpError(409, "业务未产生事务，请回查后重新规划");
}

export async function planFingerprint(db: D1Database, action: Action, params: Params) {
  const states = await snapshots(db, action, params);
  return { states, hash: await digest(states.map((s) => s.value)), summary: labels[action] };
}
