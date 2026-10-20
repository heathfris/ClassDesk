import { z } from "zod";
import { HttpError } from "../http";
import { taskParams } from "./business";
import { findTask } from "./routes";
import { workflowAccess } from "./workflow-services";

export const assignmentForm = z.object({
  title: z.string().max(80).optional(), assignedOn: z.string().optional(),
  kind: z.enum(["作业", "练习", "测试"]).optional(), dueAt: z.string().optional(),
  note: z.string().max(500).optional(), targetStudentIds: z.array(z.string().min(1).max(100)).max(100).optional(),
}).strict();

// The created ID is taken from the existing atomic business audit, not a model
// answer, a title match or a second write after the transaction.
export async function createdDraft(env: Env, request: Request, workflowId: string) {
  const { task } = await workflowAccess(env, request, workflowId);
  if (task.action !== "assignment.create" || !await env.DB.prepare("SELECT task_id FROM teacher_ai_commits WHERE task_id=?").bind(workflowId).first()) throw new HttpError(409, "请先确认创建草稿");
  const row = await env.DB.prepare(`SELECT a.id,a.title,a.status,a.due_at FROM assignments a JOIN audit_events e ON e.target_id=a.id
    WHERE e.action='assignment.create' AND json_extract(e.metadata_json,'$.teacherAiTask')=? AND a.deleted_at IS NULL`).bind(workflowId).first<{ id: string; title: string; status: string; due_at: string }>();
  if (!row) throw new HttpError(409, "草稿回执无法回查，请在任务管理核对，不要重复创建");
  return row;
}

export async function assignmentCard(env: Env, id: string, ownerId: string) {
  const values = await taskParams(env.DB, await findTask(env, id, ownerId));
  const students = (await env.DB.prepare(`SELECT s.id,a.display_name AS name,s.group_number AS groupNumber,a.is_active AS isActive
    FROM students s JOIN accounts a ON a.id=s.account_id WHERE a.role='student' AND a.is_active=1 ORDER BY s.attendance_order,s.id`).all()).results;
  return { values, options: { students, assignments: [] }, notice: "作业不支持定时开放或提交时间窗。请明确唯一截止时间；布置日期不代表开放时间。只创建草稿，发布还须另一次本人确认。" };
}

export const assignmentKind = (kind: string | null) => kind === "assignment_create" || kind === "assignment_publish";
