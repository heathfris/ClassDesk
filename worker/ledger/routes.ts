import { auditStatement } from "../auth/routes";
import { getCurrentAccount, requireRole, type CurrentAccount } from "../auth/current-user";
import { errorResponse, HttpError, readJsonObject, requireSameOrigin } from "../http";
import {
  buildBlockMarks,
  defaultLedgerSettings,
  isLedgerKind,
  LEDGER_HEADER_SETTING_KEY,
  readLedgerSettings,
  renderLedgerHeader,
  type LedgerKind,
  type LedgerSettings,
  type LedgerStudent,
  type LedgerSubmissionFact,
} from "./domain";

interface LedgerStudentRow {
  id: string;
  display_name: string;
  attendance_order: number;
  ledger_blank_from: string | null;
}

interface LedgerSubmissionRow {
  student_id: string;
  assigned_on: string;
  kind: string;
}

interface LedgerBlockRow {
  ledger_on: string;
  source: "auto" | "import";
}

interface LedgerMarkRow {
  ledger_on: string;
  kind: LedgerKind;
  student_id: string;
  mark: "submitted" | "null";
}

function managerFor(db: D1Database, request: Request): Promise<CurrentAccount> {
  return getCurrentAccount(db, request).then((account) => {
    if (!account) throw new HttpError(401, "请先登录");
    if (requireRole(account, ["owner", "teacher"])) throw new HttpError(403, "没有权限执行此操作");
    return account;
  });
}

async function ledgerStudents(db: D1Database): Promise<LedgerStudent[]> {
  const { results } = await db.prepare(
    `SELECT students.id, accounts.display_name, students.attendance_order, students.ledger_blank_from
     FROM students JOIN accounts ON accounts.id = students.account_id
     WHERE students.in_completion_ledger = 1 AND accounts.role = 'student'
     ORDER BY students.attendance_order`,
  ).all<LedgerStudentRow>();
  return results.map((row) => ({
    studentId: row.id,
    name: row.display_name,
    attendanceOrder: row.attendance_order,
    ledgerBlankFrom: row.ledger_blank_from,
  }));
}

async function ledgerFactRows(db: D1Database, now = new Date()): Promise<LedgerSubmissionFact[]> {
  const { results } = await db.prepare(
    `SELECT DISTINCT submissions.student_id, assignments.assigned_on, assignments.kind
     FROM submissions
     JOIN assignments ON assignments.id = submissions.assignment_id
     WHERE assignments.kind IN ('练习', '作业')
       AND assignments.due_at <= ?1
       AND date(assignments.assigned_on) <= date(assignments.due_at, '+8 hours')`,
  ).bind(now.toISOString()).all<LedgerSubmissionRow>();
  return results.map((row) => ({
    studentId: row.student_id,
    assignedOn: row.assigned_on,
    kind: row.kind,
  }));
}

async function expiredAssignmentKeys(db: D1Database, now = new Date()): Promise<Array<{ assigned_on: string; kind: LedgerKind }>> {
  const { results } = await db.prepare(
    `SELECT DISTINCT assigned_on, kind FROM assignments
     WHERE kind IN ('练习', '作业') AND due_at <= ?1
       AND date(assigned_on) <= date(due_at, '+8 hours')
     ORDER BY assigned_on`,
  ).bind(now.toISOString()).all<{ assigned_on: string; kind: string }>();
  return results.filter((row): row is { assigned_on: string; kind: LedgerKind } => isLedgerKind(row.kind));
}

async function readHeaderSetting(db: D1Database): Promise<LedgerSettings> {
  const row = await db.prepare("SELECT value FROM app_settings WHERE key = ?1")
    .bind(LEDGER_HEADER_SETTING_KEY)
    .first<{ value: string }>();
  if (!row) return defaultLedgerSettings();
  try {
    return readLedgerSettings(JSON.parse(row.value));
  } catch {
    return defaultLedgerSettings();
  }
}

// Any part of the saved header, including the template itself, can contain staff names.
const PREVIEW_HEADER_SETTINGS: LedgerSettings = {
  template: "{className}　教员：{teacher}　班主任：{headTeacher}",
  values: { className: "预览班级", timeRange: "", teacher: "已隐藏", headTeacher: "已隐藏" },
};

/**
 * 只写入新增或变化的标记；保留历史日期块和标记，不覆盖历史导入块。
 */
export async function materializeCompletionLedger(db: D1Database, now = new Date()): Promise<void> {
  const students = await ledgerStudents(db);
  if (students.length === 0) return;
  const expired = await expiredAssignmentKeys(db, now);
  const kindsByDay = new Map<string, LedgerKind[]>();
  for (const row of expired) {
    const kinds = kindsByDay.get(row.assigned_on) ?? [];
    if (!kinds.includes(row.kind)) kinds.push(row.kind);
    kindsByDay.set(row.assigned_on, kinds);
  }

  const timestamp = now.toISOString();
  if (kindsByDay.size === 0) return;
  const facts: LedgerSubmissionFact[] = await ledgerFactRows(db, now);
  const { results: blocks } = await db.prepare(
    "SELECT id, ledger_on, source FROM completion_ledger_blocks",
  ).all<LedgerBlockRow & { id: string }>();
  const { results: storedMarks } = await db.prepare(
    "SELECT block_id, kind, student_id, mark FROM completion_ledger_marks",
  ).all<Pick<LedgerMarkRow, "kind" | "student_id" | "mark"> & { block_id: string }>();
  const blocksByDay = new Map(blocks.map((block) => [block.ledger_on, block]));
  const saved = new Map(storedMarks.map((row) => [`${row.block_id}:${row.kind}:${row.student_id}`, row.mark]));

  for (const [ledgerOn, kinds] of kindsByDay) {
    const existing = blocksByDay.get(ledgerOn);
    if (existing?.source === "import") continue;
    const blockId = existing?.id ?? crypto.randomUUID();

    const statements: D1PreparedStatement[] = [];
    for (const kind of kinds) {
      const marks = buildBlockMarks(students, facts, ledgerOn, kind);
      for (const [studentId, mark] of Object.entries(marks)) {
        if (saved.get(`${blockId}:${kind}:${studentId}`) === mark) continue;
        // Historical marks remain when their source task or student is no longer listed.
        // Resolve the block by date inside the batch so concurrent readers share one block.
        statements.push(db.prepare(
          `INSERT INTO completion_ledger_marks (block_id, kind, student_id, mark, created_at)
           SELECT id, ?2, ?3, ?4, ?5 FROM completion_ledger_blocks
           WHERE ledger_on = ?1 AND source = 'auto'
           ON CONFLICT (block_id, kind, student_id) DO UPDATE SET mark = excluded.mark
           WHERE completion_ledger_marks.mark <> excluded.mark`,
        ).bind(ledgerOn, kind, studentId, mark, timestamp));
      }
    }
    if (existing && statements.length === 0) continue;
    statements.unshift(existing
      ? db.prepare("UPDATE completion_ledger_blocks SET materialized_at = ?1 WHERE id = ?2").bind(timestamp, blockId)
      : db.prepare(
          `INSERT OR IGNORE INTO completion_ledger_blocks (id, ledger_on, source, materialized_at, created_at)
           VALUES (?1, ?2, 'auto', ?3, ?3)`,
        ).bind(blockId, ledgerOn, timestamp));
    await db.batch(statements);
  }
}

export async function readLedger(db: D1Database, preview = false): Promise<Response> {
  const [students, blocks, marks, settings] = await Promise.all([
    ledgerStudents(db),
    db.prepare("SELECT ledger_on, source FROM completion_ledger_blocks ORDER BY ledger_on").all<LedgerBlockRow>(),
    db.prepare(
      `SELECT completion_ledger_blocks.ledger_on, completion_ledger_marks.kind,
              completion_ledger_marks.student_id, completion_ledger_marks.mark
       FROM completion_ledger_marks
       JOIN completion_ledger_blocks ON completion_ledger_blocks.id = completion_ledger_marks.block_id
       ORDER BY completion_ledger_blocks.ledger_on`,
    ).all<LedgerMarkRow>(),
    preview ? PREVIEW_HEADER_SETTINGS : readHeaderSetting(db),
  ]);
  const byBlock = new Map<string, { 练习: Record<string, string>; 作业: Record<string, string> }>();
  for (const row of marks.results) {
    const block = byBlock.get(row.ledger_on) ?? { 练习: {}, 作业: {} };
    block[row.kind][row.student_id] = row.mark;
    byBlock.set(row.ledger_on, block);
  }
  return Response.json({
    header: renderLedgerHeader(settings),
    settings,
    filename: `${settings.values.className}-学术指标作业完成率.xlsx`,
    columns: students.map((student) => ({
      studentId: student.studentId,
      name: student.name,
      attendanceOrder: student.attendanceOrder,
    })),
    blocks: blocks.results.map((block) => ({
      ledgerOn: block.ledger_on,
      marks: byBlock.get(block.ledger_on) ?? { 练习: {}, 作业: {} },
    })),
  });
}

async function updateSettings(db: D1Database, account: CurrentAccount, body: Record<string, unknown>): Promise<Response> {
  const settings = readLedgerSettings(body);
  if (JSON.stringify(settings) === JSON.stringify(await readHeaderSetting(db))) {
    return Response.json({ settings, header: renderLedgerHeader(settings) });
  }
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(LEDGER_HEADER_SETTING_KEY, JSON.stringify(settings), now),
    auditStatement(db, {
      actorId: account.id,
      action: "ledger.settings.edit",
      targetType: "app_setting",
      targetId: LEDGER_HEADER_SETTING_KEY,
      result: "success",
      after: { settings },
    }),
  ]);
  return Response.json({ settings, header: renderLedgerHeader(settings) });
}

async function auditExport(db: D1Database, account: CurrentAccount): Promise<Response> {
  await auditStatement(db, {
    actorId: account.id,
    action: "ledger.export",
    targetType: "completion_ledger",
    targetId: null,
    result: "success",
  }).run();
  return Response.json({ ok: true });
}

export async function handleLedgerRoute(request: Request, env: Env): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const isLedger = pathname === "/api/completion-ledger";
  const isSettings = pathname === "/api/completion-ledger/settings";
  const isExport = pathname === "/api/completion-ledger/export";
  if (!isLedger && !isSettings && !isExport) return null;
  try {
    if (request.method !== "GET") requireSameOrigin(request);
    const account = await managerFor(env.DB, request);
    if (isLedger && request.method === "GET") {
      if (!account.readOnly) await materializeCompletionLedger(env.DB);
      return await readLedger(env.DB, account.readOnly);
    }
    if (isSettings && request.method === "PUT") return await updateSettings(env.DB, account, await readJsonObject(request));
    if (isExport && request.method === "POST") return await auditExport(env.DB, account);
    return Response.json({ error: "台账地址无效" }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}
