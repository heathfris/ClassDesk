import { readAssignmentInput } from "../worker/assignments/domain";
import { errorResponse, HttpError, readJsonObject, requireSameOrigin } from "../worker/http";
import type { CloudBaseDatabase, LoginAccount } from "./database";

async function rpc<T>(
  db: CloudBaseDatabase,
  name: string,
  parameters: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await db.rpc<T>(name, parameters);
  if (error) throw error;
  return data as T;
}

function requireAdministrator(account: LoginAccount): void {
  if (account.role !== "owner" && account.role !== "teacher") {
    throw new HttpError(403, "没有权限执行此操作");
  }
}

export async function handleAssignmentRequest(
  request: Request,
  db: CloudBaseDatabase,
  account: LoginAccount,
): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const match = pathname.match(/^\/api\/assignments\/([^/]+)\/(publish)$/);
  const known = pathname === "/api/assignments"
    || pathname === "/api/assignment-options"
    || pathname === "/api/assignment-submissions"
    || pathname === "/api/group-submissions"
    || Boolean(match);
  if (!known) return null;

  try {
    if (request.method !== "GET") requireSameOrigin(request);

    if (pathname === "/api/assignments" && request.method === "GET") {
      return Response.json(await rpc(db, "assignment_list", {
        p_account_id: account.id,
        p_now: new Date().toISOString(),
      }));
    }
    if (pathname === "/api/assignments" && request.method === "POST") {
      requireAdministrator(account);
      const input = readAssignmentInput(await readJsonObject(request));
      const assignment = await rpc(db, "assignment_create", {
        p_actor_id: account.id,
        p_assignment_id: crypto.randomUUID(),
        p_title: input.title,
        p_assigned_on: input.assignedOn,
        p_kind: input.kind,
        p_due_at: input.dueAt,
        p_note: input.note,
        p_target_student_ids: input.targetStudentIds,
      });
      return Response.json({ assignment }, { status: 201 });
    }
    if (pathname === "/api/assignment-options" && request.method === "GET") {
      requireAdministrator(account);
      return Response.json(await rpc(db, "assignment_options", {}));
    }
    if (pathname === "/api/assignment-submissions" && request.method === "GET") {
      requireAdministrator(account);
      return Response.json(await rpc(db, "assignment_submission_status", {
        p_account_id: account.id,
        p_now: new Date().toISOString(),
      }));
    }
    if (pathname === "/api/group-submissions" && request.method === "GET") {
      if (account.role !== "student" || !account.isGroupLeader) {
        throw new HttpError(403, "只有组长可以查看本组提交情况");
      }
      return Response.json(await rpc(db, "assignment_submission_status", {
        p_account_id: account.id,
        p_now: new Date().toISOString(),
      }));
    }
    if (match && request.method === "POST") {
      requireAdministrator(account);
      const assignment = await rpc(db, "assignment_publish", {
        p_actor_id: account.id,
        p_assignment_id: decodeURIComponent(match[1]),
        p_now: new Date().toISOString(),
      });
      return Response.json({ assignment });
    }
    return Response.json({ error: "请求方法无效" }, { status: 405 });
  } catch (error) {
    return errorResponse(error);
  }
}
