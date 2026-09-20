import { HttpError } from "../http";

export type NonSubmissionReason = "exam_preparation" | "long_term_leave" | "other";

export interface StudentInput {
  name: string;
  studentNumber: string;
  gender: "male" | "female" | "unspecified";
  groupNumber: number;
  isGroupLeader: boolean;
  defaultAssignmentExpected: boolean;
  examPreparation: boolean;
  nonSubmissionReason: NonSubmissionReason | null;
  attendanceOrder: number;
  inCompletionLedger: boolean;
  ledgerBlankFrom: string | null;
}

function requiredString(body: Record<string, unknown>, key: string, message: string): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim()) throw new HttpError(400, message);
  return value.trim();
}

function requiredBoolean(body: Record<string, unknown>, key: string): boolean {
  if (typeof body[key] !== "boolean") throw new HttpError(400, "学生资料格式无效");
  return body[key];
}

function dateOnly(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError(400, "台账空值起始日期无效");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, "台账空值起始日期无效");
  }
  return value;
}

export function readStudentInput(body: Record<string, unknown>): StudentInput {
  const name = requiredString(body, "name", "请填写姓名");
  const studentNumber = requiredString(body, "studentNumber", "请填写学号");
  if (!/^\d+$/.test(studentNumber)) throw new HttpError(400, "学号只能包含数字");
  if (studentNumber.length < 4) throw new HttpError(400, "学号至少需要 4 位数字");
  const gender = body.gender;
  if (gender !== "male" && gender !== "female" && gender !== "unspecified") throw new HttpError(400, "性别格式无效");
  const groupNumber = body.groupNumber;
  if (typeof groupNumber !== "number" || !Number.isInteger(groupNumber) || groupNumber < 1 || groupNumber > 6) throw new HttpError(400, "组别必须在 1 到 6 之间");
  const attendanceOrder = body.attendanceOrder;
  if (typeof attendanceOrder !== "number" || !Number.isInteger(attendanceOrder) || attendanceOrder < 1) throw new HttpError(400, "考勤排列序号必须是正整数");
  const defaultAssignmentExpected = requiredBoolean(body, "defaultAssignmentExpected");
  const examPreparation = requiredBoolean(body, "examPreparation");
  const inCompletionLedger = body.inCompletionLedger === undefined ? false : requiredBoolean(body, "inCompletionLedger");
  const ledgerBlankFrom = dateOnly(body.ledgerBlankFrom);
  if (ledgerBlankFrom && !inCompletionLedger) throw new HttpError(400, "只有进入完成率台账的学生才能设置台账空值起始日期");
  const reason = body.nonSubmissionReason;
  if (reason !== null && reason !== "exam_preparation" && reason !== "long_term_leave" && reason !== "other") throw new HttpError(400, "免交原因格式无效");
  if (!defaultAssignmentExpected && !reason) throw new HttpError(400, "默认不应交时必须填写免交原因");
  if (defaultAssignmentExpected && reason) throw new HttpError(400, "默认应交时不能填写免交原因");
  return {
    name,
    studentNumber,
    gender,
    groupNumber,
    isGroupLeader: requiredBoolean(body, "isGroupLeader"),
    defaultAssignmentExpected,
    examPreparation: reason === "exam_preparation" || examPreparation,
    nonSubmissionReason: reason,
    attendanceOrder,
    inCompletionLedger,
    ledgerBlankFrom,
  };
}
