import type { CompletionAssignment, CompletionStudent } from "../../src/completionStatistics";
import type { LedgerKind, LedgerMark } from "../ledger/domain";

interface HistoryStudent extends Pick<CompletionStudent, "studentId" | "name" | "groupNumber"> {
  inLedger: number; ledgerBlankFrom: string | null;
}
export interface HistoryMark { assignedOn: string; kind: LedgerKind; studentId: string; mark: LedgerMark }

export function buildCompletionHistory(students: HistoryStudent[], assignments: CompletionAssignment[], marks: HistoryMark[]): CompletionAssignment[] {
  const ledgerStudents = students.filter((student) => student.inLedger === 1);
  const ids = new Set(ledgerStudents.map((student) => student.studentId));
  const occupied = new Set(assignments.map((assignment) => `${assignment.assignedOn}|${assignment.kind}`));
  const groups = new Map<string, { assignedOn: string; kind: LedgerKind; marks: Map<string, LedgerMark> }>();
  for (const row of marks) {
    if (!ids.has(row.studentId)) continue;
    const key = `${row.assignedOn}|${row.kind}`;
    if (occupied.has(key)) continue;
    const group = groups.get(key) ?? { assignedOn: row.assignedOn, kind: row.kind, marks: new Map<string, LedgerMark>() };
    group.marks.set(row.studentId, row.mark);
    groups.set(key, group);
  }
  const history: CompletionAssignment[] = [];
  for (const { assignedOn, kind, marks: recorded } of groups.values()) {
    const targets = ledgerStudents.filter((student) => !(student.ledgerBlankFrom && assignedOn >= student.ledgerBlankFrom)
      && recorded.get(student.studentId) !== "null")
      .map((student) => ({ studentId: student.studentId, name: student.name, groupNumber: student.groupNumber,
        submittedAt: null, ledgerSubmitted: recorded.get(student.studentId) === "submitted" }));
    // A blank/null-only category cannot establish that a historical task existed.
    if (!targets.some((target) => target.ledgerSubmitted)) continue;
    history.push({ id: `completion-ledger-${assignedOn}-${kind}`, title: `${Number(assignedOn.slice(5, 7))}.${Number(assignedOn.slice(8))}${kind}`,
      kind, source: "ledger", status: "historical", assignedOn, publishedAt: null, dueAt: null, deletedAt: null, targets });
  }
  return history;
}
