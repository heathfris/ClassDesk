import { describe, expect, it } from "vitest";

import migration from "../../migrations/0008_attendance.sql?raw";
import {
  ATTENDANCE_EXCLUSION_START,
  isAttendanceExcluded,
  parseAttendanceStatus,
} from "./domain";

describe("attendance domain", () => {
  it("defines unique attendance sessions and per-student status records", () => {
    expect(migration).toContain("CREATE TABLE attendance_sessions");
    expect(migration).toContain("UNIQUE (attendance_date, period)");
    expect(migration).toContain("CREATE TABLE attendance_records");
    expect(migration).toContain("PRIMARY KEY (session_id, student_id)");
  });

  it("accepts only the three attendance statuses", () => {
    expect(parseAttendanceStatus("present")).toBe("present");
    expect(parseAttendanceStatus("absent")).toBe("absent");
    expect(parseAttendanceStatus("leave")).toBe("leave");
    expect(() => parseAttendanceStatus("unknown")).toThrow("考勤状态无效");
  });

  it("excludes exam-preparation students from September 14 onward", () => {
    expect(ATTENDANCE_EXCLUSION_START).toBe("2026-09-14");
    expect(isAttendanceExcluded({ examPreparation: true }, "2026-09-14")).toBe(true);
    expect(isAttendanceExcluded({ examPreparation: true }, "2026-09-13")).toBe(false);
    expect(isAttendanceExcluded({ examPreparation: false }, "2026-09-14")).toBe(false);
  });
});
