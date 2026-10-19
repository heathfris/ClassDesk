import type { CompletionData } from "../../src/completionStatistics";
import type { AttendanceExportData } from "../../src/attendanceExcel";
import { buildStudentSummaries } from "../../src/completionStatistics";
import { readAttendance, readAttendanceExport } from "../attendance/routes";
import { readLedger } from "../ledger/routes";
import { handleStudentCompletionRoute } from "../student-completion/routes";
import { HttpError } from "../http";
import { dateOnly } from "./business";
import { authorize } from "./security";
import type { DailyParams, DailyTool } from "./daily-policy";

// This map stays in the restricted D1 conversation, never in a model or graph.
export type References = Record<string, { kind: "student" | "assignment"; id: string }>;
export async function references(db: D1Database, existing: References = {}) {
  const result = { ...existing };
  const students = await db.prepare("SELECT id FROM students ORDER BY id").all<{ id: string }>();
  const tasks = await db.prepare("SELECT id FROM assignments WHERE deleted_at IS NULL ORDER BY id").all<{ id: string }>();
  for (const [kind, prefix, rows] of [["student", "S", students.results], ["assignment", "T", tasks.results]] as const) {
    let next = Math.max(0, ...Object.keys(result).filter(k => k.startsWith(prefix)).map(k => Number(k.slice(1)))) + 1;
    for (const row of rows) if (!Object.values(result).some(v => v.kind === kind && v.id === row.id)) result[`${prefix}${next++}`] = { kind, id: row.id };
  }
  return result;
}
export function validRange(p: DailyParams) {
  if (!p.from || !p.to) throw new HttpError(400, "请选择开始和结束日期");
  dateOnly(p.from); dateOnly(p.to);
  if (p.from > p.to || (Date.parse(p.to) - Date.parse(p.from)) / 86400000 > 365) throw new HttpError(400, "日期范围须按先后排列且不超过366天");
}
export async function choices(db: D1Database, refs: References, kind: "student" | "assignment", allowed?: string[]) {
  const data = kind === "student"
    ? await db.prepare("SELECT students.id,accounts.display_name AS label,students.group_number AS groupNumber FROM students JOIN accounts ON accounts.id=students.account_id ORDER BY students.attendance_order,students.id").all<{ id: string; label: string; groupNumber?: number }>()
    : await db.prepare("SELECT id,title AS label,assigned_on AS date FROM assignments WHERE published_at IS NOT NULL AND deleted_at IS NULL ORDER BY assigned_on DESC,id").all<{ id: string; label: string; date?: string }>();
  return data.results.flatMap(row => {
    const code = Object.keys(refs).find(k => refs[k].kind === kind && refs[k].id === row.id);
    return code && (!allowed?.length || allowed.includes(code)) ? [{ code, label: row.label, ...("groupNumber" in row ? { groupNumber: row.groupNumber } : {}), ...("date" in row ? { date: row.date } : {}) }] : [];
  });
}
export async function attendanceData(db: D1Database, p: DailyParams) {
  validRange(p);
  const data = await (await readAttendanceExport(db, p.from!, p.to!)).json() as AttendanceExportData;
  data.sessions = data.sessions.filter(s => !p.period || s.period === p.period);
  const ids = new Set(data.sessions.map(s => s.id)); data.records = data.records.filter(r => ids.has(r.sessionId));
  return data;
}
export async function ledgerData(db: D1Database, p: DailyParams) {
  validRange(p);
  const data = await (await readLedger(db)).json() as { header: string; filename: string; columns: Array<{ studentId: string; name: string; attendanceOrder: number }>; blocks: Array<{ ledgerOn: string; marks: { 练习: Record<string, string>; 作业: Record<string, string> } }> };
  return { ...data, fileName: data.filename, blocks: data.blocks.filter(b => b.ledgerOn >= p.from! && b.ledgerOn <= p.to!) };
}
async function completion(env: Env, request: Request) {
  await authorize(request, env);
  // This existing handler only reads. In particular it never materializes ledger rows.
  const response = await handleStudentCompletionRoute(new Request(new URL("/api/student-completion", request.url), { headers: request.headers }), env);
  if (!response?.ok) throw new HttpError(403, "完成详情授权已失效");
  return response.json() as Promise<CompletionData>;
}
export async function readDaily(env: Env, request: Request, tool: DailyTool, p: DailyParams, refs: References): Promise<Record<string, unknown>> {
  await authorize(request, env);
  if (tool === "attendance_details") {
    const data = await attendanceData(env.DB, p), rows: Record<string, unknown>[] = [];
    for (const s of data.sessions) {
      const detail = await (await readAttendance(env.DB, s.date, s.period, true)).json() as { students: Array<{ id: string; name: string; studentNumber: string; excluded: boolean; status: string | null }> };
      rows.push(...detail.students.map(student => ({ code: Object.keys(refs).find(k => refs[k].id === student.id && refs[k].kind === "student"), name: student.name, studentNumber: student.studentNumber, excluded: student.excluded, status: student.status, date: s.date, period: s.period })));
    }
    const dates = new Set(data.sessions.map(s => s.date)), missingDates: string[] = [];
    for (let t = Date.parse(p.from!); t <= Date.parse(p.to!); t += 86400000) { const day = new Date(t).toISOString().slice(0, 10); if (!dates.has(day)) missingDates.push(day); }
    return { ...p, people: data.students?.length ?? 0, sessions: data.sessions.length, rows, missingDates, definition: "按当前授权考勤名单逐人展示；无场次或无记录不计作缺勤，免考勤状态留空。" };
  }
  if (tool.endsWith("_excel")) {
    const data = tool === "attendance_excel" ? await attendanceData(env.DB, p) : await ledgerData(env.DB, p);
    return { ...p, people: "columns" in data ? data.columns.length : data.students?.length ?? 0, definition: tool === "attendance_excel" ? "沿用现有考勤模板，范围内实际场次；无记录不判缺勤。" : "仅导出现有已物化台账；不把台账格数当真实文件提交。" };
  }
  const ref = p.objectCode ? refs[p.objectCode] : undefined, kind = tool === "assignment_missing" ? "assignment" : "student";
  if (!ref || ref.kind !== kind) throw new HttpError(400, "请明确选择对象");
  const data = await completion(env, request);
  if (tool === "assignment_missing") {
    const assignment = data.assignments.find(a => a.id === ref.id && a.source !== "ledger");
    if (!assignment) throw new HttpError(404, "任务快照不存在或没有应交名单");
    return { objectCode: p.objectCode, title: assignment.title, from: assignment.assignedOn, to: assignment.assignedOn, expected: assignment.targets.length, submitted: assignment.targets.filter(t => t.submittedAt).length, rows: assignment.targets.filter(t => !t.submittedAt).map(t => ({ code: Object.keys(refs).find(k => refs[k].id === t.studentId && refs[k].kind === "student"), name: t.name, groupNumber: t.groupNumber })), definition: "发布时应交名单快照，真实文件提交；停用和默认应交变化不改写历史。" };
  }
  validRange(p);
  const student = data.students.find(s => s.studentId === ref.id); if (!student) throw new HttpError(404, "学生不存在");
  const selected = data.assignments.filter(a => a.assignedOn >= p.from! && a.assignedOn <= p.to!);
  const count = (history: boolean) => buildStudentSummaries(selected.filter(a => (a.source === "ledger") === history), [student], new Date().toISOString())[0].total;
  return { ...p, name: student.name, live: count(false), history: count(true), rows: selected.flatMap(a => a.targets.filter(t => t.studentId === ref.id).map(t => ({ title: a.title, kind: a.kind, date: a.assignedOn, source: a.source === "ledger" ? "ledger" : "file", submitted: a.source === "ledger" ? t.ledgerSubmitted === true : Boolean(t.submittedAt) }))), definition: "按布置日期筛选；真实文件与导入历史台账分别计数，缺失数据不推断原因。" };
}
