import { HttpError, readJsonObject, requireSameOrigin } from "../worker/http";
import { readUploadInput, uploadExpiresAt } from "../worker/submissions/domain";
import type { CloudBaseDatabase, LoginAccount } from "./database";
import { createUploadAuthorization, objectInfo, removeObject, type StorageBucket } from "./storage";

const BUCKET = "classdesk-submissions";

async function rpc<T>(db: CloudBaseDatabase, name: string, parameters: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc<T>(name, parameters);
  if (error) throw error;
  return data as T;
}

function extension(filename: string): string {
  return filename.slice(filename.lastIndexOf(".") + 1).toLowerCase();
}

export async function handleSubmissionRequest(
  request: Request,
  db: CloudBaseDatabase,
  storage: StorageBucket,
  account: LoginAccount,
  environmentId: string,
): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const create = pathname.match(/^\/api\/assignments\/([^/]+)\/submission-uploads$/);
  const complete = pathname.match(/^\/api\/submission-uploads\/([^/]+)\/complete$/);
  if (!create && !complete) return null;
  requireSameOrigin(request);
  if (account.role !== "student") throw new HttpError(403, "只有学生可以提交作业");

  if (create && request.method === "POST") {
    const input = readUploadInput(await readJsonObject(request));
    const now = new Date();
    const uploadId = crypto.randomUUID();
    const objectKey = `assignments/${create[1]}/${account.id}/${crypto.randomUUID()}.${extension(input.originalFilename)}`;
    const expiresAt = uploadExpiresAt(now);
    await rpc(db, "submission_create_upload", {
      p_actor_id: account.id,
      p_assignment_id: create[1],
      p_upload_id: uploadId,
      p_object_key: objectKey,
      p_original_filename: input.originalFilename,
      p_declared_size: input.fileSize,
      p_expires_at: expiresAt,
      p_now: now.toISOString(),
    });
    return Response.json({
      uploadId,
      ...await createUploadAuthorization(storage, objectKey),
      expiresAt,
      bucket: BUCKET,
      environmentId,
    }, { status: 201 });
  }

  if (complete && request.method === "POST") {
    const upload = await rpc<{ objectKey: string; declaredSize: number }>(db, "submission_get_upload", {
      p_actor_id: account.id,
      p_upload_id: complete[1],
      p_now: new Date().toISOString(),
    });
    const actual = await objectInfo(storage, upload.objectKey);
    if (actual.size !== upload.declaredSize) throw new HttpError(400, "上传文件大小与声明不一致");
    const result = await rpc<{
      submission: Record<string, unknown>;
      replacedObjectKey: string | null;
    }>(db, "submission_complete", {
      p_actor_id: account.id,
      p_upload_id: complete[1],
      p_actual_size: actual.size,
      p_etag: actual.etag,
      p_now: new Date().toISOString(),
    });
    if (result.replacedObjectKey) {
      try {
        await removeObject(storage, result.replacedObjectKey);
        await rpc(db, "submission_cleanup_complete", { p_object_key: result.replacedObjectKey });
      } catch {
        // object_cleanup keeps the retry durable; the new submission is already committed.
      }
    }
    return Response.json({ submission: result.submission });
  }

  return Response.json({ error: "请求方法无效" }, { status: 405 });
}
