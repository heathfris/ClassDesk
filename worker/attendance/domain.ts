import { HttpError } from "../http";
import { checkInDistanceMeters } from "../../shared/checkInDistance";
export { checkInDistanceMeters } from "../../shared/checkInDistance";

export const ATTENDANCE_EXCLUSION_START = "2026-09-14";

export type AttendanceStatus = "present" | "absent" | "leave";

export interface CheckInLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export type CheckInLocationResult =
  | { accepted: true; distanceMeters: number; accuracyBucket: "high" | "acceptable" }
  | { accepted: false; reason: "outside_range" | "accuracy_too_low"; distanceMeters: number };

export const CHECKIN_RADIUS_METERS = 75;
export const CHECKIN_MAX_ACCURACY_METERS = 150;
export const CHECKIN_HIGH_ACCURACY_METERS = 25;

export function validateCheckInLocation(
  location: CheckInLocation,
  center: { latitude: number; longitude: number },
): CheckInLocationResult {
  const coordinates = [location.latitude, location.longitude, location.accuracy, center.latitude, center.longitude];
  if (
    coordinates.some((value) => typeof value !== "number" || !Number.isFinite(value))
    || location.latitude < -90 || location.latitude > 90
    || center.latitude < -90 || center.latitude > 90
    || location.longitude < -180 || location.longitude > 180
    || center.longitude < -180 || center.longitude > 180
    || location.accuracy <= 0
  ) {
    throw new HttpError(400, "定位信息无效");
  }
  const distanceMeters = checkInDistanceMeters(location.latitude, location.longitude, center.latitude, center.longitude);
  if (distanceMeters > CHECKIN_RADIUS_METERS) return { accepted: false, reason: "outside_range", distanceMeters };
  if (location.accuracy > CHECKIN_MAX_ACCURACY_METERS) return { accepted: false, reason: "accuracy_too_low", distanceMeters };
  return {
    accepted: true,
    distanceMeters,
    accuracyBucket: location.accuracy <= CHECKIN_HIGH_ACCURACY_METERS ? "high" : "acceptable",
  };
}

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
