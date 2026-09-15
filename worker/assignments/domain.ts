import { HttpError } from "../http";

export type AssignmentKind = "练习" | "作业";

export interface AssignmentInput {
  title: string;
  assignedOn: string;
  kind: AssignmentKind;
  dueAt: string;
  note: string;
  targetStudentIds: string[];
}

export interface TargetSnapshot {
  id: string;
  name: string;
  groupNumber: number;
  isExpected: boolean;
}

function validDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function readAssignmentInput(body: Record<string, unknown>): AssignmentInput {
  const { assignedOn, kind, dueAt, targetStudentIds } = body;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title || title.length > 80) throw new HttpError(400, "任务名称必须为 1 到 80 个字符");
  if (!validDateOnly(assignedOn)) throw new HttpError(400, "布置日期无效");
  if (kind !== "练习" && kind !== "作业") throw new HttpError(400, "任务类型无效");

  const due = typeof dueAt === "string" ? new Date(dueAt) : new Date(Number.NaN);
  if (Number.isNaN(due.getTime())) throw new HttpError(400, "截止时间无效");

  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 500) throw new HttpError(400, "备注不能超过 500 个字符");

  if (!Array.isArray(targetStudentIds) || targetStudentIds.length === 0) {
    throw new HttpError(400, "应交名单不能为空");
  }
  const targets = targetStudentIds.map((id) => typeof id === "string" ? id.trim() : "");
  if (targets.some((id) => !id) || new Set(targets).size !== targets.length) {
    throw new HttpError(400, "应交名单包含无效或重复学生");
  }

  return { title, assignedOn, kind, dueAt: due.toISOString(), note, targetStudentIds: targets };
}

export function recycleUntil(dueAt: string, trashedAt: string): string {
  const dueRetention = new Date(dueAt).getTime() + 7 * 24 * 60 * 60 * 1000;
  const trashRetention = new Date(trashedAt).getTime() + 5 * 24 * 60 * 60 * 1000;
  return new Date(Math.max(dueRetention, trashRetention)).toISOString();
}

export function assignmentBucket(
  dueAt: string,
  now = new Date(),
): "pending" | "recent" | "expired" {
  const due = new Date(dueAt).getTime();
  if (now.getTime() <= due) return "pending";
  return now.getTime() < due + 7 * 24 * 60 * 60 * 1000 ? "recent" : "expired";
}

export function mergeTargetSnapshots(
  requestedIds: string[],
  existing: TargetSnapshot[],
  added: TargetSnapshot[],
): TargetSnapshot[] {
  const available = new Map([...existing, ...added].map((target) => [target.id, target]));
  const merged = requestedIds.map((id) => available.get(id));
  if (merged.some((target) => !target)) throw new HttpError(400, "应交名单包含无效学生");
  return merged as TargetSnapshot[];
}

export function updateTargetHistory(
  requestedIds: string[],
  existing: TargetSnapshot[],
  added: TargetSnapshot[],
): TargetSnapshot[] {
  const requested = new Set(requestedIds);
  const history = existing.map((target) => ({ ...target, isExpected: requested.has(target.id) }));
  const known = new Set(existing.map((target) => target.id));
  history.push(...added.filter((target) => !known.has(target.id)).map((target) => ({
    ...target,
    isExpected: requested.has(target.id),
  })));
  if (requestedIds.some((id) => !history.some((target) => target.id === id))) {
    throw new HttpError(400, "应交名单包含无效学生");
  }
  return history;
}

export function sequenceAfterIdentityEdit(
  current: number,
  previousDate: string,
  previousKind: AssignmentKind,
  nextDate: string,
  nextKind: AssignmentKind,
  destinationMaximum: number,
): number {
  return previousDate === nextDate && previousKind === nextKind
    ? current
    : destinationMaximum + 1;
}
