import { AwsClient } from "aws4fetch";

import { auditStatement } from "../auth/routes";
import { getCurrentAccount, requireRole, type CurrentAccount } from "../auth/current-user";
import { errorResponse, HttpError, readJsonObject, requireSameOrigin } from "../http";
import { sanitizeFilenamePart } from "../filenames";
import type { AssignmentKind } from "../assignments/domain";
import { readUploadInput, retentionEnd, uploadExpiresAt } from "./domain";

interface StudentRow { id: string }

interface EligibilityRow {
  status: "draft" | "published" | "trashed";
  due_at: string;
  is_expected: number | null;
}

interface UploadRow {
  id: string;
  assignment_id: string;
  student_id: string;
  object_key: string;
  original_filename: string;
  declared_size: number;
  expires_at: string;
}

interface SubmissionRow {
  id: string;
  assignment_id: string;
  student_id: string;
  object_key: string;
  original_filename: string;
  file_extension: string;
  file_size: number;
  etag: string;
  submitted_at: string;
  expires_at: string;
  deleted_at: string | null;
  object_deleted_at: string | null;
  cleanup_attempts: number;
  cleanup_last_error: string | null;
  cleanup_next_retry_at: string | null;
}

interface DownloadRow extends SubmissionRow {
  assigned_on: string;
  kind: AssignmentKind;
  export_sequence: number | null;
  student_name: string;
}

interface CleanupRow {
  object_key: string;
  cleanup_after: string;
  reason: string;
}

function extensionOf(filename: string): string {
  return filename.slice(filename.lastIndexOf(".") + 1).toLowerCase();
}

function awsDate(date: Date): string {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

export async function createSignedUploadRequest(
  env: Env,
  objectKey: string,
  declaredSize = 0,
  now = new Date(),
): Promise<Request> {
  const path = [env.R2_BUCKET_NAME, ...objectKey.split("/")]
    .map(encodeURIComponent)
    .join("/");
  const url = new URL(`https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${path}`);
  url.searchParams.set("X-Amz-Expires", "900");
  return new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: "s3",
    region: "auto",
  }).sign(url, {
    method: "PUT",
    headers: { "content-length": String(declaredSize) },
    aws: { signQuery: true, allHeaders: true, datetime: awsDate(now) },
  });
}

async function studentAccount(db: D1Database, request: Request): Promise<{
  account: CurrentAccount;
  studentId: string;
}> {
  const account = await getCurrentAccount(db, request);
  if (!account) throw new HttpError(401, "请先登录");
  if (account.role !== "student") throw new HttpError(403, "只有学生可以提交作业");
  const student = await db.prepare(
    "SELECT id FROM students WHERE account_id = ?1",
  ).bind(account.id).first<StudentRow>();
  if (!student) throw new HttpError(403, "学生账号已停用");
  return { account, studentId: student.id };
}

async function requireEligibleAssignment(
  db: D1Database,
  assignmentId: string,
  studentId: string,
): Promise<EligibilityRow> {
  const row = await db.prepare(
    `SELECT assignments.status, assignments.due_at,
            assignment_targets.is_expected
     FROM assignments
     LEFT JOIN assignment_targets
       ON assignment_targets.assignment_id = assignments.id
      AND assignment_targets.student_id = ?2
     WHERE assignments.id = ?1`,
  ).bind(assignmentId, studentId).first<EligibilityRow>();
  if (!row) throw new HttpError(404, "任务不存在");
  if (row.status !== "published") throw new HttpError(409, "任务当前不可提交");
  if (!row.is_expected) throw new HttpError(403, "你不在本次应交名单中");
  if (new Date().toISOString() >= row.due_at) throw new HttpError(409, "任务已截止");
  return row;
}

async function uploadForOwner(
  db: D1Database,
  uploadId: string,
  studentId: string,
): Promise<UploadRow> {
  const upload = await db.prepare(
    "SELECT * FROM submission_uploads WHERE id = ?1",
  ).bind(uploadId).first<UploadRow>();
  if (!upload) throw new HttpError(404, "上传凭证不存在");
  if (upload.student_id !== studentId) throw new HttpError(403, "不能操作他人的上传");
  if (upload.expires_at <= new Date().toISOString()) throw new HttpError(410, "上传凭证已过期");
  await requireEligibleAssignment(db, upload.assignment_id, studentId);
  return upload;
}

async function createUpload(request: Request, env: Env, assignmentId: string): Promise<Response> {
  const { studentId } = await studentAccount(env.DB, request);
  const input = readUploadInput(await readJsonObject(request));
  await requireEligibleAssignment(env.DB, assignmentId, studentId);
  const old = await env.DB.prepare(
    "SELECT * FROM submission_uploads WHERE assignment_id = ?1 AND student_id = ?2",
  ).bind(assignmentId, studentId).first<UploadRow>();
  const now = new Date();
  const expiresAt = uploadExpiresAt(now);
  const id = crypto.randomUUID();
  const objectKey = `assignments/${assignmentId}/${studentId}/${crypto.randomUUID()}.${extensionOf(input.originalFilename)}`;
  const signed = await createSignedUploadRequest(env, objectKey, input.fileSize, now);
  await env.DB.batch([
    ...(old ? [env.DB.prepare(
      `INSERT INTO object_cleanup (object_key, cleanup_after, reason)
       VALUES (?1, ?2, ?3)
       ON CONFLICT (object_key) DO UPDATE SET
         cleanup_after = excluded.cleanup_after, reason = excluded.reason`,
    ).bind(old.object_key, old.expires_at, "upload-ticket-replaced")] : []),
    env.DB.prepare(
      `INSERT INTO submission_uploads (
         id, assignment_id, student_id, object_key, original_filename, declared_size, expires_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT (assignment_id, student_id) DO UPDATE SET
         id = excluded.id, object_key = excluded.object_key,
         original_filename = excluded.original_filename,
         declared_size = excluded.declared_size, expires_at = excluded.expires_at`,
    ).bind(
      id, assignmentId, studentId, objectKey,
      input.originalFilename, input.fileSize, expiresAt,
    ),
  ]);
  return Response.json({ uploadId: id, uploadUrl: signed.url, expiresAt }, { status: 201 });
}

function snapshot(row: SubmissionRow): Record<string, unknown> {
  return {
    originalFilename: row.original_filename,
    fileSize: row.file_size,
    submittedAt: row.submitted_at,
  };
}

async function auditFailure(
  db: D1Database,
  action: string,
  targetId: string,
  objectKey: string,
  actorId: string | null = null,
): Promise<void> {
  await auditStatement(db, {
    actorId,
    action,
    targetType: "submission",
    targetId,
    result: "failure",
    metadata: { objectKey },
  }).run();
}

async function deleteQueuedObject(
  env: Env,
  objectKey: string,
  targetId: string,
  actorId: string | null,
): Promise<void> {
  try {
    await env.SUBMISSIONS.delete(objectKey);
  } catch {
    await auditFailure(env.DB, "submission.cleanup", targetId, objectKey, actorId);
    return;
  }
  await env.DB.prepare("DELETE FROM object_cleanup WHERE object_key = ?1")
    .bind(objectKey).run();
}

async function completeUpload(request: Request, env: Env, uploadId: string): Promise<Response> {
  const { account, studentId } = await studentAccount(env.DB, request);
  const upload = await uploadForOwner(env.DB, uploadId, studentId);
  const object = await env.SUBMISSIONS.head(upload.object_key);
  if (!object) throw new HttpError(409, "上传文件尚未到达存储");
  if (object.size !== upload.declared_size) throw new HttpError(400, "上传文件大小与声明不一致");
  const old = await env.DB.prepare(
    `SELECT * FROM submissions
     WHERE assignment_id = ?1 AND student_id = ?2 AND deleted_at IS NULL`,
  ).bind(upload.assignment_id, studentId).first<SubmissionRow>();
  const id = crypto.randomUUID();
  const submittedAt = new Date().toISOString();
  const assignment = await requireEligibleAssignment(env.DB, upload.assignment_id, studentId);
  const after = {
    originalFilename: upload.original_filename,
    fileSize: object.size,
    submittedAt,
  };
  try {
    await env.DB.batch([
      ...(old ? [env.DB.prepare(
        `INSERT INTO object_cleanup (object_key, cleanup_after, reason)
         VALUES (?1, ?2, ?3)
         ON CONFLICT (object_key) DO UPDATE SET
           cleanup_after = excluded.cleanup_after, reason = excluded.reason`,
      ).bind(old.object_key, submittedAt, "submission-replaced")] : []),
      env.DB.prepare(
        `INSERT INTO submissions (
           id, assignment_id, student_id, object_key, original_filename,
           file_extension, file_size, etag, submitted_at, expires_at,
           deleted_at, object_deleted_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, NULL)
         ON CONFLICT (assignment_id, student_id) DO UPDATE SET
           id = excluded.id, object_key = excluded.object_key,
           original_filename = excluded.original_filename,
           file_extension = excluded.file_extension, file_size = excluded.file_size,
           etag = excluded.etag, submitted_at = excluded.submitted_at,
           expires_at = excluded.expires_at, deleted_at = NULL, object_deleted_at = NULL`,
      ).bind(
        id, upload.assignment_id, studentId, upload.object_key,
        upload.original_filename, extensionOf(upload.original_filename), object.size,
        object.etag, submittedAt, retentionEnd(assignment.due_at),
      ),
      env.DB.prepare("DELETE FROM submission_uploads WHERE id = ?1").bind(upload.id),
      auditStatement(env.DB, {
        actorId: account.id,
        action: old ? "submission.replace" : "submission.create",
        targetType: "submission",
        targetId: id,
        result: "success",
        before: old ? snapshot(old) : undefined,
        after,
      }),
    ]);
  } catch (error) {
    try {
      await env.SUBMISSIONS.delete(upload.object_key);
      try {
        await env.DB.prepare("DELETE FROM submission_uploads WHERE id = ?1")
          .bind(upload.id).run();
      } catch {}
    } catch {}
    throw error;
  }

  if (old) await deleteQueuedObject(env, old.object_key, id, account.id);
  return Response.json({ submission: after });
}

function downloadFilename(row: DownloadRow): string {
  const [, month, day] = row.assigned_on.split("-").map(Number);
  return `${month}.${day}-${sanitizeFilenamePart(row.student_name)}-${row.kind}${row.export_sequence && row.export_sequence > 1 ? row.export_sequence : ""}.${row.file_extension}`;
}

async function downloadSubmission(request: Request, env: Env, submissionId: string): Promise<Response> {
  const account = await getCurrentAccount(env.DB, request);
  if (!account) throw new HttpError(401, "请先登录");
  if (requireRole(account, ["owner", "teacher"])) throw new HttpError(403, "没有权限下载作业");
  const row = await env.DB.prepare(
    `SELECT submissions.*, assignments.assigned_on, assignments.kind, assignments.export_sequence,
            assignment_targets.student_name_snapshot AS student_name
     FROM submissions
     JOIN assignments ON assignments.id = submissions.assignment_id
     JOIN assignment_targets ON assignment_targets.assignment_id = submissions.assignment_id
       AND assignment_targets.student_id = submissions.student_id
     WHERE submissions.id = ?1 AND submissions.deleted_at IS NULL
       AND assignments.deleted_at IS NULL
       AND (assignments.status = 'published' OR (assignments.status = 'trashed' AND assignments.recycle_until > ?2))`,
  ).bind(submissionId, new Date().toISOString()).first<DownloadRow>();
  if (!row) throw new HttpError(404, "作业文件不存在");
  const object = await env.SUBMISSIONS.get(row.object_key);
  if (!object || object.size !== row.file_size) throw new HttpError(409, "作业文件不可用");
  const filename = downloadFilename(row);
  await auditStatement(env.DB, {
    actorId: account.id,
    action: "submission.download",
    targetType: "submission",
    targetId: row.id,
    result: "success",
    metadata: { filename },
  }).run();
  return new Response(object.body, {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
}

export async function handleSubmissionRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const createMatch = pathname.match(/^\/api\/assignments\/([^/]+)\/submission-uploads$/);
  const completeMatch = pathname.match(/^\/api\/submission-uploads\/([^/]+)\/complete$/);
  const downloadMatch = pathname.match(/^\/api\/submissions\/([^/]+)\/download$/);
  if (!createMatch && !completeMatch && !downloadMatch) {
    if (pathname.startsWith("/api/submission-uploads/")) {
      return Response.json({ error: "上传地址无效" }, { status: 404 });
    }
    return null;
  }
  try {
    if (downloadMatch && request.method === "GET") return await downloadSubmission(request, env, downloadMatch[1]);
    requireSameOrigin(request);
    if (createMatch && request.method === "POST") {
      return await createUpload(request, env, createMatch[1]);
    }
    if (completeMatch && request.method === "POST") {
      return await completeUpload(request, env, completeMatch[1]);
    }
    return Response.json({ error: "请求方法无效" }, { status: 405 });
  } catch (error) {
    return errorResponse(error);
  }
}

function changed(result: D1Result): boolean {
  return result.meta.changes === 1;
}

async function markObjectDeleted(
  env: Env,
  row: SubmissionRow,
  now: string,
): Promise<void> {
  try {
    await env.SUBMISSIONS.delete(row.object_key);
  } catch {
    const retryAt = new Date(new Date(now).getTime() + 60 * 60 * 1000).toISOString();
    await env.DB.prepare(
      `UPDATE submissions SET cleanup_attempts = cleanup_attempts + 1,
              cleanup_last_error = ?1, cleanup_next_retry_at = ?2
       WHERE id = ?3 AND deleted_at IS NOT NULL AND object_deleted_at IS NULL`,
    ).bind("R2 delete failed", retryAt, row.id).run();
    await auditFailure(env.DB, "submission.expire", row.id, row.object_key);
    return;
  }
  const result = await env.DB.prepare(
    `UPDATE submissions SET object_deleted_at = ?1,
            cleanup_last_error = NULL, cleanup_next_retry_at = NULL
     WHERE id = ?2 AND deleted_at IS NOT NULL AND object_deleted_at IS NULL`,
  ).bind(now, row.id).run();
  if (changed(result)) {
    await auditStatement(env.DB, {
      actorId: null,
      action: "submission.expire",
      targetType: "submission",
      targetId: row.id,
      result: "success",
      before: snapshot(row),
      after: { deletedAt: row.deleted_at ?? now, objectDeletedAt: now },
    }).run();
  }
}

export async function cleanupExpiredSubmissions(env: Env, now = new Date()): Promise<void> {
  const timestamp = now.toISOString();
  const expiredCurrent = await env.DB.prepare(
    `SELECT submissions.* FROM submissions
     JOIN assignments ON assignments.id = submissions.assignment_id
     WHERE submissions.deleted_at IS NULL AND assignments.status = 'trashed'
       AND assignments.recycle_until <= ?1
     ORDER BY assignments.recycle_until LIMIT 100`,
  ).bind(timestamp).all<SubmissionRow>();
  const pendingObjects = await env.DB.prepare(
    `SELECT * FROM submissions
     WHERE deleted_at IS NOT NULL AND object_deleted_at IS NULL
       AND (cleanup_next_retry_at IS NULL OR cleanup_next_retry_at <= ?1)
     ORDER BY deleted_at LIMIT 100`,
  ).bind(timestamp).all<SubmissionRow>();
  const expiredTickets = await env.DB.prepare(
    `SELECT * FROM submission_uploads
     WHERE expires_at <= ?1 ORDER BY expires_at LIMIT 100`,
  ).bind(timestamp).all<UploadRow>();
  const queuedObjects = await env.DB.prepare(
    `SELECT * FROM object_cleanup
     WHERE cleanup_after <= ?1 ORDER BY cleanup_after LIMIT 100`,
  ).bind(timestamp).all<CleanupRow>();

  for (const row of expiredCurrent.results) {
    const claim = await env.DB.prepare(
      `UPDATE submissions SET deleted_at = ?1
       WHERE id = ?2 AND deleted_at IS NULL AND EXISTS (
         SELECT 1 FROM assignments
         WHERE assignments.id = submissions.assignment_id
           AND assignments.status = 'trashed' AND assignments.recycle_until <= ?3
       )`,
    ).bind(timestamp, row.id, timestamp).run();
    if (changed(claim)) {
      row.deleted_at = timestamp;
      await markObjectDeleted(env, row, timestamp);
    }
  }
  for (const row of pendingObjects.results) {
    await markObjectDeleted(env, row, timestamp);
  }
  for (const row of expiredTickets.results) {
    try {
      await env.SUBMISSIONS.delete(row.object_key);
    } catch {
      await auditFailure(env.DB, "submission.upload.expire", row.id, row.object_key);
      continue;
    }
    const result = await env.DB.prepare(
      "DELETE FROM submission_uploads WHERE id = ?1 AND expires_at <= ?2",
    ).bind(row.id, timestamp).run();
    if (changed(result)) {
      await auditStatement(env.DB, {
        actorId: null,
        action: "submission.upload.expire",
        targetType: "submission_upload",
        targetId: row.id,
        result: "success",
        metadata: { objectKey: row.object_key },
      }).run();
    }
  }
  for (const row of queuedObjects.results) {
    await deleteQueuedObject(env, row.object_key, row.object_key, null);
  }
}
