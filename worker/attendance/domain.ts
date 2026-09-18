import { HttpError } from "../http";

export const ATTENDANCE_EXCLUSION_START = "2026-09-14";

export type AttendanceStatus = "present" | "absent" | "leave";

export function parseAttendanceStatus(value: unknown): AttendanceStatus {
  if (value === "present" || value === "absent" || value === "leave") return value;
  throw new HttpError(400, "考勤状态无效");
}

export function isAttendanceExcluded(
  student: { examPreparation: boolean },
  date: string,
): boolean {
  return student.examPreparation && date >= ATTENDANCE_EXCLUSION_START;
}
