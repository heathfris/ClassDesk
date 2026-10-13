export type CompletionKind = "练习" | "作业" | "测试";
export const COMPLETION_KINDS: CompletionKind[] = ["作业", "练习", "测试"];
export const MAX_COMPLETION_DAYS = 366;
export interface CompletionStudent { studentId: string; name: string; groupNumber: number; attendanceOrder: number; defaultExpected: boolean }
export interface CompletionTarget { studentId: string; name: string; groupNumber: number; submittedAt: string | null }
export interface CompletionAssignment {
  id: string; title: string; kind: CompletionKind; status: "published" | "trashed"; assignedOn: string; publishedAt: string;
  dueAt: string; deletedAt: string | null; targets: CompletionTarget[];
}
export interface CompletionData { students: CompletionStudent[]; assignments: CompletionAssignment[]; generatedAt: string; sourceCapturedAt?: string }
export interface CompletionCount { submitted: number; expected: number }
export interface StudentSummary extends CompletionStudent {
  作业: CompletionCount; 练习: CompletionCount; 测试: CompletionCount;
  total: CompletionCount; overdue: number; pending: number; rate: number | null;
}
export type CompletionDateAxis = "submitted" | "published";
export interface TrendEntry { studentId: string; name: string; assignmentId: string; title: string; kind: CompletionKind }
export interface CompletionDay {
  date: string; people: Array<{ studentId: string; name: string }>; entries: TrendEntry[];
  submitted: number; expected: number; rate: number | null;
}

export function completionBeijingDay(value: string): string {
  return new Date(Date.parse(value) + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function completionTaskEnded(assignment: CompletionAssignment, now: string): boolean {
  return assignment.status === "trashed" || assignment.deletedAt !== null || Date.parse(assignment.dueAt) <= Date.parse(now);
}

export function selectCompletionStudents(data: CompletionData, includeHistory: boolean): CompletionStudent[] {
  const historical = new Set(data.assignments.flatMap((a) => a.targets.map((t) => t.studentId)));
  return data.students.filter((s) => s.defaultExpected || (includeHistory && historical.has(s.studentId)))
    .sort((a, b) => a.attendanceOrder - b.attendanceOrder);
}

export function buildStudentSummaries(assignments: CompletionAssignment[], students: CompletionStudent[], now: string): StudentSummary[] {
  const rows = students.map((student): StudentSummary => ({ ...student,
    作业: { submitted: 0, expected: 0 }, 练习: { submitted: 0, expected: 0 }, 测试: { submitted: 0, expected: 0 },
    total: { submitted: 0, expected: 0 }, overdue: 0, pending: 0, rate: null,
  }));
  const byId = new Map(rows.map((row) => [row.studentId, row]));
  for (const assignment of assignments) for (const target of assignment.targets) {
    const row = byId.get(target.studentId);
    if (!row) continue;
    row[assignment.kind].expected++;
    row.total.expected++;
    if (target.submittedAt) {
      row[assignment.kind].submitted++;
      row.total.submitted++;
    } else if (completionTaskEnded(assignment, now)) row.overdue++;
    else row.pending++;
  }
  for (const row of rows) row.rate = row.total.expected ? row.total.submitted / row.total.expected : null;
  return rows;
}

export function buildCompletionTrend(assignments: CompletionAssignment[], students: CompletionStudent[], axis: CompletionDateAxis, start: string, end: string): CompletionDay[] {
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const endMs = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs
    || new Date(startMs).toISOString().slice(0, 10) !== start || new Date(endMs).toISOString().slice(0, 10) !== end
    || (endMs - startMs) / 86400000 + 1 > MAX_COMPLETION_DAYS) return [];
  const byDay = new Map<string, CompletionDay>();
  for (let time = startMs; time <= endMs; time += 86400000) {
    const date = new Date(time).toISOString().slice(0, 10);
    byDay.set(date, { date, people: [], entries: [], submitted: 0, expected: 0, rate: null });
  }
  const visible = new Map(students.map((s) => [s.studentId, s]));
  for (const assignment of assignments) for (const target of assignment.targets) {
    const student = visible.get(target.studentId);
    if (!student) continue;
    const date = axis === "published" ? completionBeijingDay(assignment.publishedAt)
      : target.submittedAt ? completionBeijingDay(target.submittedAt) : null;
    const day = date ? byDay.get(date) : undefined;
    if (!day) continue;
    if (axis === "published") day.expected++;
    if (target.submittedAt) {
      day.submitted++;
      day.entries.push({ studentId: student.studentId, name: student.name,
        assignmentId: assignment.id, title: assignment.title, kind: assignment.kind });
      if (!day.people.some((p) => p.studentId === student.studentId)) {
        day.people.push({ studentId: student.studentId, name: student.name });
      }
    }
  }
  for (const day of byDay.values()) day.rate = day.expected ? day.submitted / day.expected : null;
  return [...byDay.values()];
}
