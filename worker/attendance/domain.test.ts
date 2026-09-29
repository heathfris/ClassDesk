import { describe, expect, it } from "vitest";

import migration from "../../migrations/0008_attendance.sql?raw";
import geoMigration from "../../migrations/0012_attendance_geolocation.sql?raw";
import {
  ATTENDANCE_EXCLUSION_START,
  isAttendanceExcluded,
  parseAttendanceStatus,
  checkInDistanceMeters,
  validateCheckInLocation,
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

  it("stores location check-in mode and privacy-preserving result fields", () => {
    expect(geoMigration).toContain("mode TEXT NOT NULL DEFAULT 'manual'");
    expect(geoMigration).toContain("checkin_radius_m");
    expect(geoMigration).toContain("checkin_source");
    expect(geoMigration).toContain("'system', 'manual', 'geolocation'");
    expect(geoMigration).not.toContain("student_latitude");
    expect(geoMigration).not.toContain("student_longitude");
  });

  it("calculates distance and accepts only valid in-range locations with usable accuracy", () => {
    expect(checkInDistanceMeters(36, 120, 36, 120)).toBe(0);
    expect(checkInDistanceMeters(36, 120, 36, 120.0001)).toBeGreaterThan(8);
    expect(validateCheckInLocation({ latitude: 36, longitude: 120, accuracy: 20 }, { latitude: 36, longitude: 120 })).toMatchObject({ accepted: true, accuracyBucket: "high" });
    expect(validateCheckInLocation({ latitude: 36, longitude: 120.0007, accuracy: 30 }, { latitude: 36, longitude: 120 })).toMatchObject({ accepted: true, accuracyBucket: "acceptable" });
    expect(validateCheckInLocation({ latitude: 36, longitude: 120.001, accuracy: 20 }, { latitude: 36, longitude: 120 })).toMatchObject({ accepted: false, reason: "outside_range" });
    expect(validateCheckInLocation({ latitude: 36, longitude: 120, accuracy: 150 }, { latitude: 36, longitude: 120 })).toMatchObject({ accepted: true, accuracyBucket: "acceptable" });
    expect(validateCheckInLocation({ latitude: 36, longitude: 120, accuracy: 151 }, { latitude: 36, longitude: 120 })).toMatchObject({ accepted: false, reason: "accuracy_too_low" });
    expect(() => validateCheckInLocation({ latitude: 91, longitude: 120, accuracy: 10 }, { latitude: 36, longitude: 120 })).toThrow("定位信息无效");
  });
  it("excludes exam-preparation students from September 14 onward", () => {
    expect(ATTENDANCE_EXCLUSION_START).toBe("2026-09-14");
    expect(isAttendanceExcluded({ examPreparation: true }, "2026-09-14")).toBe(true);
    expect(isAttendanceExcluded({ examPreparation: true }, "2026-09-13")).toBe(false);
    expect(isAttendanceExcluded({ examPreparation: false }, "2026-09-14")).toBe(false);
  });
});
