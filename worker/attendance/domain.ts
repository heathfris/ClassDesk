import { HttpError } from "../http";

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

export function checkInDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = radians(lat2 - lat1);
  const longitudeDelta = radians(lon2 - lon1);
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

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
