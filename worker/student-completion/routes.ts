import type { CompletionAssignment, CompletionStudent, CompletionTarget } from "../../src/completionStatistics";
import { getCurrentAccount } from "../auth/current-user";
import { buildCompletionHistory, type HistoryMark } from "./history";

// Confirmed seed/test IDs; never infer synthetic identities from names or numbers.
const EXCLUDED_STUDENT_IDS = [
  "student-local-001", "student-local-002", "student-local-003", "student-local-004", "student-local-005",
  "test-student-leader-01", "test-student-leader-02", "test-student-leader-03", "test-student-leader-04", "test-student-leader-05",
];
const excludedPlaceholders = EXCLUDED_STUDENT_IDS.map(() => "?").join(", ");

export async function handleStudentCompletionRoute(request: Request, env: Env): Promise<Response | null> {
  if (request.method !== "GET" || new URL(request.url).pathname !== "/api/student-completion") return null;
  const headers = { "Cache-Control": "private, no-store" };
  const account = await getCurrentAccount(env.DB, request);
  if (!account) return Response.json({ error: "请先登录" }, { status: 401, headers });
  if (account.role !== "owner" && account.role !== "teacher") {
    return Response.json({ error: "没有权限执行此操作" }, { status: 403, headers });
  }
  // Explicitly imported TEST display data stays separate from live business tables.
  if (env.R2_BUCKET_NAME === "classdesk-test-submissions" && await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'student_completion_snapshot'",
  ).first()) {
    const snapshot = await env.DB.prepare(
      "SELECT payload, preview_payload, captured_at FROM student_completion_snapshot WHERE id = 'production'",
    ).first<{ payload: string; preview_payload: string; captured_at: string }>();
    if (snapshot) return Response.json({
      ...JSON.parse(account.readOnly ? snapshot.preview_payload : snapshot.payload),
      generatedAt: new Date().toISOString(), sourceCapturedAt: snapshot.captured_at,
    }, { headers });
  }
  const students = await env.DB.prepare(`SELECT students.id AS studentId, accounts.display_name AS name,
    students.group_number AS groupNumber, students.attendance_order AS attendanceOrder,
    students.default_assignment_expected AS defaultExpected, students.in_completion_ledger AS inLedger,
    students.ledger_blank_from AS ledgerBlankFrom
    FROM students JOIN accounts ON accounts.id = students.account_id
    WHERE accounts.role = 'student' AND students.id NOT IN (${excludedPlaceholders})
    ORDER BY students.attendance_order, students.id`)
    .bind(...EXCLUDED_STUDENT_IDS).all<Omit<CompletionStudent, "defaultExpected"> & { defaultExpected: number; inLedger: number; ledgerBlankFrom: string | null }>();
  const assignments = await env.DB.prepare(`SELECT id, title, kind, status, assigned_on AS assignedOn,
    published_at AS publishedAt, due_at AS dueAt, deleted_at AS deletedAt
    FROM assignments WHERE published_at IS NOT NULL ORDER BY assigned_on, published_at, id`)
    .all<Omit<CompletionAssignment, "targets">>();
  const targets = await env.DB.prepare(`SELECT assignment_targets.assignment_id AS assignmentId,
    assignment_targets.student_id AS studentId, assignment_targets.student_name_snapshot AS name,
    assignment_targets.group_number_snapshot AS groupNumber, submissions.submitted_at AS submittedAt
    FROM assignment_targets
    JOIN assignments ON assignments.id = assignment_targets.assignment_id
    JOIN students ON students.id = assignment_targets.student_id
    JOIN accounts ON accounts.id = students.account_id
    LEFT JOIN submissions ON submissions.assignment_id = assignment_targets.assignment_id
      AND submissions.student_id = assignment_targets.student_id
    WHERE assignments.published_at IS NOT NULL AND assignment_targets.is_expected = 1
      AND accounts.role = 'student' AND assignment_targets.student_id NOT IN (${excludedPlaceholders})
    ORDER BY students.attendance_order, students.id`)
    .bind(...EXCLUDED_STUDENT_IDS).all<CompletionTarget & { assignmentId: string }>();
  const byAssignment = new Map<string, CompletionTarget[]>();
  for (const { assignmentId, ...target } of targets.results) {
    const rows = byAssignment.get(assignmentId) ?? [];
    rows.push(target);
    byAssignment.set(assignmentId, rows);
  }
  const published = assignments.results.filter((assignment) => byAssignment.has(assignment.id))
    .map((assignment) => ({ ...assignment, targets: byAssignment.get(assignment.id)! }));
  const history = await env.DB.prepare(`SELECT blocks.ledger_on AS assignedOn, marks.kind,
    marks.student_id AS studentId, marks.mark FROM completion_ledger_blocks blocks
    JOIN completion_ledger_marks marks ON marks.block_id = blocks.id
    WHERE blocks.source = 'import' ORDER BY blocks.ledger_on, marks.kind, marks.student_id`).all<HistoryMark>();
  return Response.json({
    students: students.results.map(({ inLedger: _inLedger, ledgerBlankFrom: _ledgerBlankFrom, ...student }) => ({ ...student, defaultExpected: student.defaultExpected === 1 })),
    assignments: [...published, ...buildCompletionHistory(students.results, published, history.results)],
    generatedAt: new Date().toISOString(),
  }, { headers });
}
