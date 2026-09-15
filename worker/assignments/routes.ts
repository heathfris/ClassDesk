import { auditStatement } from "../auth/routes";
import { getCurrentAccount, requireRole, type CurrentAccount } from "../auth/current-user";
import { errorResponse, HttpError, readJsonObject, requireSameOrigin } from "../http";
import { retentionEnd as submissionRetentionEnd } from "../submissions/domain";
import {
  assignmentBucket,
  mergeTargetSnapshots,
  readAssignmentInput,
  recycleUntil,
  sequenceAfterIdentityEdit,
  updateTargetHistory,
  type AssignmentInput,
  type TargetSnapshot,
} from "./domain";

interface AssignmentRow {
  id: string;
  title: string;
  assigned_on: string;
  kind: "练习" | "作业";
  note: string;
  due_at: string;
  status: "draft" | "published" | "trashed";
  export_sequence: number | null;
  published_at: string | null;
  trashed_at: string | null;
  recycle_until: string | null;
  deleted_at: string | null;
  expected_count?: number;
  submission_original_filename?: string | null;
  submission_file_size?: number | null;
  submission_submitted_at?: string | null;
}

interface TargetRow {
  id: string;
  name: string;
  student_number: string;
  group_number: number;
  default_expected: number;
}

interface GroupSubmissionRow {
  assignment_id: string;
  title: string;
  export_sequence: number | null;
  assigned_on: string;
  kind: "练习" | "作业";
  due_at: string;
  student_id: string;
  student_name: string;
  submitted_at: string | null;
}

interface AdministratorSubmissionRow extends GroupSubmissionRow {
  group_number: number;
}

function assignmentJson(row: AssignmentRow) {
  return {
    id: row.id,
    title: row.title || defaultTitle(row.assigned_on, row.kind, row.export_sequence),
    assignedOn: row.assigned_on,
    kind: row.kind,
    note: row.note,
    dueAt: row.due_at,
    status: row.status,
    exportSequence: row.export_sequence,
    publishedAt: row.published_at,
    trashedAt: row.trashed_at,
    recycleUntil: row.recycle_until,
    deletedAt: row.deleted_at,
    expectedCount: row.expected_count ?? 0,
  };
}

function defaultTitle(assignedOn: string, kind: "练习" | "作业", sequence: number | null): string {
  const [, month, day] = assignedOn.split("-").map(Number);
  return `${month}.${day}${kind}${sequence && sequence > 1 ? sequence : ""}`;
}

async function accountFor(db: D1Database, request: Request): Promise<CurrentAccount> {
  const account = await getCurrentAccount(db, request);
  if (!account) throw new HttpError(401, "请先登录");
  return account;
}

function requireAdministrator(account: CurrentAccount): void {
  if (requireRole(account, ["owner", "teacher"])) {
    throw new HttpError(403, "没有权限执行此操作");
  }
}

async function assignmentOptions(db: D1Database): Promise<Response> {
  const { results } = await db.prepare(
    `SELECT students.id, accounts.display_name AS name,
            accounts.student_number, students.group_number,
            students.default_assignment_expected AS default_expected
     FROM students
     JOIN accounts ON accounts.id = students.account_id
     WHERE accounts.is_active = 1
     ORDER BY students.attendance_order`,
  ).all<TargetRow>();
  return Response.json({ students: results.map((row) => ({
    id: row.id,
    name: row.name,
    studentNumber: row.student_number,
    groupNumber: row.group_number,
    defaultExpected: Boolean(row.default_expected),
  })) });
}

async function listAssignments(db: D1Database, account: CurrentAccount): Promise<Response> {
  if (account.role === "student") {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { results } = await db.prepare(
      `SELECT assignments.*, 1 AS expected_count,
              submissions.original_filename AS submission_original_filename,
              submissions.file_size AS submission_file_size,
              submissions.submitted_at AS submission_submitted_at
       FROM assignments
       JOIN assignment_targets ON assignment_targets.assignment_id = assignments.id
       JOIN students ON students.id = assignment_targets.student_id
       LEFT JOIN submissions
         ON submissions.assignment_id = assignments.id
        AND submissions.student_id = students.id
        AND submissions.deleted_at IS NULL
       WHERE students.account_id = ?1
         AND assignments.status = 'published'
         AND assignment_targets.is_expected = 1
         AND assignments.due_at > ?2
       ORDER BY assignments.due_at`,
    ).bind(account.id, cutoff).all<AssignmentRow>();
    return Response.json({ assignments: results.map((row) => ({
      ...assignmentJson(row),
      bucket: assignmentBucket(row.due_at),
      submission: row.submission_original_filename == null ? null : {
        originalFilename: row.submission_original_filename,
        fileSize: row.submission_file_size,
        submittedAt: row.submission_submitted_at,
      },
    })) });
  }

  const { results } = await db.prepare(
    `SELECT assignments.*,
            (SELECT COUNT(*) FROM assignment_targets
             WHERE assignment_targets.assignment_id = assignments.id
               AND assignment_targets.is_expected = 1) AS expected_count
     FROM assignments
     WHERE deleted_at IS NULL AND (status <> 'trashed' OR recycle_until > ?1)
     ORDER BY assignments.created_at DESC`,
  ).bind(new Date().toISOString()).all<AssignmentRow>();
  return Response.json({ assignments: results.map(assignmentJson) });
}

async function groupSubmissions(db: D1Database, account: CurrentAccount): Promise<Response> {
  if (account.role !== "student" || !account.isGroupLeader || !account.groupNumber) {
    throw new HttpError(403, "只有组长可以查看本组提交情况");
  }
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { results } = await db.prepare(
    `SELECT assignments.id AS assignment_id, assignments.title, assignments.assigned_on,
            assignments.kind, assignments.due_at, assignments.export_sequence,
            assignment_targets.student_id,
            assignment_targets.student_name_snapshot AS student_name,
            submissions.submitted_at
     FROM assignments
     JOIN assignment_targets ON assignment_targets.assignment_id = assignments.id
     JOIN students ON students.id = assignment_targets.student_id
     LEFT JOIN submissions
       ON submissions.assignment_id = assignments.id
      AND submissions.student_id = assignment_targets.student_id
     WHERE assignments.status = 'published'
       AND assignments.due_at >= ?1
       AND assignment_targets.group_number_snapshot = ?2
       AND assignment_targets.is_expected = 1
     ORDER BY assignments.due_at, students.attendance_order`,
  ).bind(cutoff, account.groupNumber).all<GroupSubmissionRow>();
  const assignments = new Map<string, {
    id: string;
    title: string;
    assignedOn: string;
    kind: "练习" | "作业";
    dueAt: string;
    members: Array<{ studentId: string; name: string; submittedAt: string | null }>;
  }>();
  for (const row of results) {
    const assignment = assignments.get(row.assignment_id) ?? {
      id: row.assignment_id,
      title: row.title || defaultTitle(row.assigned_on, row.kind, row.export_sequence),
      assignedOn: row.assigned_on,
      kind: row.kind,
      dueAt: row.due_at,
      members: [],
    };
    assignment.members.push({
      studentId: row.student_id,
      name: row.student_name,
      submittedAt: row.submitted_at,
    });
    assignments.set(row.assignment_id, assignment);
  }
  return Response.json({ groupNumber: account.groupNumber, assignments: [...assignments.values()] });
}

async function administratorSubmissions(db: D1Database): Promise<Response> {
  const { results } = await db.prepare(
    `SELECT assignments.id AS assignment_id, assignments.title, assignments.assigned_on,
            assignments.kind, assignments.due_at, assignments.export_sequence,
            assignment_targets.student_id,
            assignment_targets.student_name_snapshot AS student_name,
            assignment_targets.group_number_snapshot AS group_number,
            submissions.submitted_at
     FROM assignments
     JOIN assignment_targets ON assignment_targets.assignment_id = assignments.id
     LEFT JOIN submissions
       ON submissions.assignment_id = assignments.id
      AND submissions.student_id = assignment_targets.student_id
     WHERE assignments.status = 'published'
       AND assignments.deleted_at IS NULL
       AND assignment_targets.is_expected = 1
     ORDER BY assignments.due_at DESC, group_number, student_name`,
  ).all<AdministratorSubmissionRow>();
  const assignments = new Map<string, {
    id: string;
    title: string;
    assignedOn: string;
    kind: "练习" | "作业";
    dueAt: string;
    groups: Map<number, Array<{ studentId: string; name: string; submittedAt: string | null }>>;
  }>();
  for (const row of results) {
    const assignment = assignments.get(row.assignment_id) ?? {
      id: row.assignment_id,
      title: row.title || defaultTitle(row.assigned_on, row.kind, row.export_sequence),
      assignedOn: row.assigned_on,
      kind: row.kind,
      dueAt: row.due_at,
      groups: new Map(),
    };
    const members = assignment.groups.get(row.group_number) ?? [];
    members.push({ studentId: row.student_id, name: row.student_name, submittedAt: row.submitted_at });
    assignment.groups.set(row.group_number, members);
    assignments.set(row.assignment_id, assignment);
  }
  return Response.json({ assignments: [...assignments.values()].map((assignment) => ({
    ...assignment,
    groups: [...assignment.groups].sort(([left], [right]) => left - right)
      .map(([groupNumber, members]) => ({ groupNumber, members })),
  })) });
}

async function findAssignment(db: D1Database, id: string): Promise<AssignmentRow> {
  const row = await db.prepare(
    `SELECT assignments.*,
            (SELECT COUNT(*) FROM assignment_targets
             WHERE assignment_targets.assignment_id = assignments.id
               AND assignment_targets.is_expected = 1) AS expected_count
     FROM assignments WHERE id = ?1 AND deleted_at IS NULL`,
  ).bind(id).first<AssignmentRow>();
  if (!row) throw new HttpError(404, "任务不存在");
  return row;
}

async function assignmentDetail(db: D1Database, id: string): Promise<Response> {
  const assignment = await findAssignment(db, id);
  const { results } = await db.prepare(
    `SELECT student_id FROM assignment_targets
     WHERE assignment_id = ?1 AND is_expected = 1 ORDER BY created_at`,
  ).bind(id).all<{ student_id: string }>();
  return Response.json({
    assignment: { ...assignmentJson(assignment), targetStudentIds: results.map((row) => row.student_id) },
  });
}

async function targetRows(db: D1Database, ids: string[]): Promise<TargetRow[]> {
  if (ids.length === 0) return [];
  const placeholders = ids.map((_, index) => `?${index + 1}`).join(", ");
  const { results } = await db.prepare(
    `SELECT students.id, accounts.display_name AS name,
            accounts.student_number, students.group_number,
            students.default_assignment_expected AS default_expected
     FROM students JOIN accounts ON accounts.id = students.account_id
     WHERE accounts.is_active = 1 AND students.id IN (${placeholders})
     ORDER BY students.attendance_order`,
  ).bind(...ids).all<TargetRow>();
  if (results.length !== ids.length) throw new HttpError(400, "应交名单包含无效学生");
  return results;
}

function currentSnapshots(rows: TargetRow[]): TargetSnapshot[] {
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    groupNumber: row.group_number,
    isExpected: true,
  }));
}

async function existingSnapshots(db: D1Database, assignmentId: string): Promise<TargetSnapshot[]> {
  const { results } = await db.prepare(
    `SELECT student_id AS id, student_name_snapshot AS name,
            group_number_snapshot AS groupNumber, is_expected AS isExpected
     FROM assignment_targets WHERE assignment_id = ?1`,
  ).bind(assignmentId).all<TargetSnapshot>();
  return results.map((target) => ({ ...target, isExpected: Boolean(target.isExpected) }));
}

function targetInserts(db: D1Database, assignmentId: string, targets: TargetSnapshot[]) {
  return targets.map((student) => db.prepare(
    `INSERT INTO assignment_targets (
       assignment_id, student_id, student_name_snapshot, group_number_snapshot, is_expected
     ) VALUES (?1, ?2, ?3, ?4, ?5)`,
  ).bind(assignmentId, student.id, student.name, student.groupNumber, student.isExpected ? 1 : 0));
}

function inputJson(input: AssignmentInput) {
  return {
    title: input.title,
    assignedOn: input.assignedOn,
    kind: input.kind,
    dueAt: input.dueAt,
    note: input.note,
    targetStudentIds: input.targetStudentIds,
  };
}

function auditSnapshot(row: AssignmentRow, targets: TargetSnapshot[]) {
  return {
    ...assignmentJson(row),
    targets: targets.map((target) => ({
      studentId: target.id,
      name: target.name,
      groupNumber: target.groupNumber,
      isExpected: target.isExpected,
    })),
  };
}

async function createAssignment(
  db: D1Database,
  account: CurrentAccount,
  input: AssignmentInput,
): Promise<Response> {
  const targets = currentSnapshots(await targetRows(db, input.targetStudentIds));
  const id = crypto.randomUUID();
  const after = inputJson(input);
  await db.batch([
    db.prepare(
      `INSERT INTO assignments (
         id, title, assigned_on, kind, due_at, note, created_by_account_id, updated_by_account_id
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)`,
    ).bind(id, input.title, input.assignedOn, input.kind, input.dueAt, input.note, account.id),
    ...targetInserts(db, id, targets),
    auditStatement(db, {
      actorId: account.id,
      action: "assignment.create",
      targetType: "assignment",
      targetId: id,
      result: "success",
      after: {
        id,
        ...after,
        status: "draft",
        targets: auditSnapshot({
          id,
          title: input.title,
          assigned_on: input.assignedOn,
          kind: input.kind,
          note: input.note,
          due_at: input.dueAt,
          status: "draft",
          export_sequence: null,
          published_at: null,
          trashed_at: null,
          recycle_until: null,
          deleted_at: null,
        }, targets).targets,
      },
    }),
  ]);
  return Response.json({ assignment: { id, ...after, status: "draft" } }, { status: 201 });
}

async function updateAssignment(
  db: D1Database,
  account: CurrentAccount,
  id: string,
  input: AssignmentInput,
): Promise<Response> {
  const existing = await findAssignment(db, id);
  if (existing.status === "trashed") throw new HttpError(409, "请先恢复任务再编辑");
  const storedSnapshots = await existingSnapshots(db, id);
  const oldSnapshots = existing.published_at ? storedSnapshots : [];
  const oldIds = new Set(oldSnapshots.map((target) => target.id));
  const addedIds = input.targetStudentIds.filter((studentId) => !oldIds.has(studentId));
  const targets = existing.published_at
    ? mergeTargetSnapshots(
        input.targetStudentIds,
        oldSnapshots,
        currentSnapshots(await targetRows(db, addedIds)),
      )
    : currentSnapshots(await targetRows(db, input.targetStudentIds));
  let exportSequence = existing.export_sequence;
  if (exportSequence) {
    const destination = await db.prepare(
      `SELECT COALESCE(MAX(export_sequence), 0) AS value
       FROM assignments WHERE id <> ?1 AND assigned_on = ?2 AND kind = ?3`,
    ).bind(id, input.assignedOn, input.kind).first<{ value: number }>();
    exportSequence = sequenceAfterIdentityEdit(
      exportSequence,
      existing.assigned_on,
      existing.kind,
      input.assignedOn,
      input.kind,
      destination?.value ?? 0,
    );
  }
  const before = auditSnapshot(existing, storedSnapshots);
  const history = existing.published_at
    ? updateTargetHistory(input.targetStudentIds, storedSnapshots, targets)
    : targets;
  const after = {
    ...before,
    ...inputJson(input),
    exportSequence,
    targets: auditSnapshot(existing, history).targets,
  };
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(
      `UPDATE assignments SET title = ?1, assigned_on = ?2, kind = ?3, due_at = ?4, note = ?5,
              export_sequence = ?6, updated_by_account_id = ?7, updated_at = ?8
       WHERE id = ?9`,
    ).bind(input.title, input.assignedOn, input.kind, input.dueAt, input.note, exportSequence, account.id, now, id),
    ...(input.dueAt === existing.due_at ? [] : [
      db.prepare(
        "UPDATE submissions SET expires_at = ?1 WHERE assignment_id = ?2 AND deleted_at IS NULL",
      ).bind(submissionRetentionEnd(input.dueAt), id),
    ]),
    ...(existing.published_at
      ? [
          db.prepare("UPDATE assignment_targets SET is_expected = 0 WHERE assignment_id = ?1").bind(id),
          ...targets.map((target) => storedSnapshots.some((stored) => stored.id === target.id)
            ? db.prepare(
                "UPDATE assignment_targets SET is_expected = 1 WHERE assignment_id = ?1 AND student_id = ?2",
              ).bind(id, target.id)
            : targetInserts(db, id, [target])[0]),
        ]
      : [
          db.prepare("DELETE FROM assignment_targets WHERE assignment_id = ?1").bind(id),
          ...targetInserts(db, id, targets),
        ]),
    auditStatement(db, {
      actorId: account.id,
      action: "assignment.edit",
      targetType: "assignment",
      targetId: id,
      result: "success",
      before,
      after,
    }),
  ]);
  return assignmentDetail(db, id);
}

async function changeStatus(
  db: D1Database,
  account: CurrentAccount,
  id: string,
  action: "publish" | "trash" | "restore",
): Promise<Response> {
  const existing = await findAssignment(db, id);
  const storedSnapshots = await existingSnapshots(db, id);
  const before = auditSnapshot(existing, storedSnapshots);
  const now = new Date().toISOString();
  let nextStatus: AssignmentRow["status"];
  let statement: D1PreparedStatement;
  let targetRefresh: D1PreparedStatement[] = [];
  let after: Record<string, unknown>;

  if (action === "publish") {
    if (existing.status !== "draft") throw new HttpError(409, "只有草稿可以发布");
    const sequence = await db.prepare(
      `SELECT COALESCE(MAX(export_sequence), 0) + 1 AS value
       FROM assignments WHERE assigned_on = ?1 AND kind = ?2`,
    ).bind(existing.assigned_on, existing.kind).first<{ value: number }>();
    nextStatus = "published";
    const refreshed = currentSnapshots(await targetRows(db, storedSnapshots.map((target) => target.id)));
    targetRefresh = [
      db.prepare("DELETE FROM assignment_targets WHERE assignment_id = ?1").bind(id),
      ...targetInserts(db, id, refreshed),
    ];
    const exportSequence = sequence?.value ?? 1;
    statement = db.prepare(
      `UPDATE assignments SET status = 'published', published_at = ?1,
              export_sequence = ?2, updated_by_account_id = ?3, updated_at = ?1
       WHERE id = ?4 AND status = 'draft'`,
    ).bind(now, exportSequence, account.id, id);
    after = {
      ...before,
      status: nextStatus,
      publishedAt: now,
      exportSequence,
      targets: auditSnapshot(existing, refreshed).targets,
    };
  } else if (action === "trash") {
    if (existing.status === "trashed") throw new HttpError(409, "任务已在回收站");
    nextStatus = "trashed";
    const retentionEnd = recycleUntil(existing.due_at, now);
    statement = db.prepare(
      `UPDATE assignments SET status = 'trashed', trashed_at = ?1, recycle_until = ?2,
              updated_by_account_id = ?3, updated_at = ?1 WHERE id = ?4`,
    ).bind(now, retentionEnd, account.id, id);
    after = { ...before, status: nextStatus, trashedAt: now, recycleUntil: retentionEnd };
  } else {
    if (existing.status !== "trashed") throw new HttpError(409, "任务不在回收站");
    if (existing.recycle_until && existing.recycle_until <= now) {
      throw new HttpError(410, "任务已超过恢复期限");
    }
    nextStatus = existing.published_at ? "published" : "draft";
    statement = db.prepare(
      `UPDATE assignments SET status = ?1, trashed_at = NULL, recycle_until = NULL,
              updated_by_account_id = ?2, updated_at = ?3 WHERE id = ?4`,
    ).bind(nextStatus, account.id, now, id);
    after = { ...before, status: nextStatus, trashedAt: null, recycleUntil: null };
  }

  await db.batch([
    statement,
    ...targetRefresh,
    auditStatement(db, {
      actorId: account.id,
      action: `assignment.${action}`,
      targetType: "assignment",
      targetId: id,
      result: "success",
      before,
      after,
    }),
  ]);
  return assignmentDetail(db, id);
}

async function permanentlyDelete(
  db: D1Database,
  account: CurrentAccount,
  id: string,
): Promise<Response> {
  const existing = await findAssignment(db, id);
  if (existing.status !== "trashed") throw new HttpError(409, "只有回收站中的任务可以永久删除");
  const before = auditSnapshot(existing, await existingSnapshots(db, id));
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(
      `UPDATE assignments SET deleted_at = ?1, updated_by_account_id = ?2, updated_at = ?1
       WHERE id = ?3 AND status = 'trashed' AND deleted_at IS NULL`,
    ).bind(now, account.id, id),
    auditStatement(db, {
      actorId: account.id,
      action: "assignment.delete",
      targetType: "assignment",
      targetId: id,
      result: "success",
      before,
      after: { ...before, deletedAt: now },
    }),
  ]);
  return Response.json({ ok: true });
}

export async function handleAssignmentRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const isOptions = pathname === "/api/assignment-options";
  const isCollection = pathname === "/api/assignments";
  const isGroupSubmissions = pathname === "/api/group-submissions";
  const isAdministratorSubmissions = pathname === "/api/assignment-submissions";
  const match = pathname.match(/^\/api\/assignments\/([^/]+)(?:\/(publish|trash|restore))?$/);
  if (!isOptions && !isCollection && !isGroupSubmissions && !isAdministratorSubmissions && !pathname.startsWith("/api/assignments/")) return null;
  if (!isOptions && !isCollection && !isGroupSubmissions && !isAdministratorSubmissions && !match) return Response.json({ error: "任务地址无效" }, { status: 404 });

  try {
    if (request.method !== "GET") requireSameOrigin(request);
    const account = await accountFor(env.DB, request);

    if (isGroupSubmissions) {
      if (request.method !== "GET") return Response.json({ error: "请求方法无效" }, { status: 405 });
      return await groupSubmissions(env.DB, account);
    }
    if (isAdministratorSubmissions) {
      if (request.method !== "GET") return Response.json({ error: "请求方法无效" }, { status: 405 });
      requireAdministrator(account);
      return await administratorSubmissions(env.DB);
    }

    if (isOptions) {
      if (request.method !== "GET") return Response.json({ error: "请求方法无效" }, { status: 405 });
      requireAdministrator(account);
      return await assignmentOptions(env.DB);
    }
    if (isCollection && request.method === "GET") return await listAssignments(env.DB, account);
    if (isCollection && request.method === "POST") {
      requireAdministrator(account);
      return await createAssignment(env.DB, account, readAssignmentInput(await readJsonObject(request)));
    }

    if (!match) return Response.json({ error: "请求方法无效" }, { status: 405 });
    const [, id, rawAction] = match;
    const action = rawAction as "publish" | "trash" | "restore" | undefined;
    requireAdministrator(account);
    if (!action && request.method === "GET") return await assignmentDetail(env.DB, id);
    if (!action && request.method === "PUT") {
      return await updateAssignment(env.DB, account, id, readAssignmentInput(await readJsonObject(request)));
    }
    if (!action && request.method === "DELETE") return await permanentlyDelete(env.DB, account, id);
    if (action && request.method === "POST") return await changeStatus(env.DB, account, id, action);
    return Response.json({ error: "请求方法无效" }, { status: 405 });
  } catch (error) {
    return errorResponse(error);
  }
}
