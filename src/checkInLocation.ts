import { checkInDistanceMeters } from "../shared/checkInDistance";

const LOCATION_WAIT_MS = 15_000;
const TARGET_ACCURACY_METERS = 150;
const HIGH_ACCURACY_METERS = 25;
const CHECKIN_RADIUS_METERS = 75;

export function acquireCheckInLocation(
  geolocation: Geolocation,
  signal: AbortSignal,
  onAccuracy: (meters: number | null, elapsedSeconds: number) => void,
  center?: { latitude: number; longitude: number } | null,
): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    let watchId: number | null = null;
    let best: GeolocationPosition | null = null;
    let done = false;
    let positionUnavailable = false;
    const startedAt = Date.now();

    function reportProgress() {
      onAccuracy(best?.coords.accuracy ?? null, Math.floor((Date.now() - startedAt) / 1000));
    }

    function finish(position: GeolocationPosition | null, error?: unknown) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(progressTimer);
      if (watchId !== null) geolocation.clearWatch(watchId);
      signal.removeEventListener("abort", cancel);
      if (position) resolve(position);
      else reject(error);
    }

    function cancel() { finish(null, signal.reason); }
    function timedOut() {
      if (best && best.coords.accuracy <= TARGET_ACCURACY_METERS) { finish(best); return; }
      finish(null, new Error(best
        ? `定位误差约 ${Math.ceil(best.coords.accuracy)} 米，超过 ${TARGET_ACCURACY_METERS} 米；15 秒内未能获得足够精确的位置，请重新定位或联系老师核对。`
        : positionUnavailable
          ? "设备暂时无法获取位置。请检查系统定位/Wi-Fi 后重试，或联系老师核对。"
          : "15 秒内未能获取位置，请重试并检查系统定位权限，或联系老师核对。"));
    }

    const timer = setTimeout(timedOut, LOCATION_WAIT_MS);
    const progressTimer = setInterval(reportProgress, 1000);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      watchId = geolocation.watchPosition((position) => {
        if (done) return;
        const accuracy = position.coords.accuracy;
        const { latitude, longitude } = position.coords;
        if (!Number.isFinite(accuracy) || accuracy <= 0
          || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
          || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return;
        if (!best || accuracy < best.coords.accuracy) {
          best = position;
          reportProgress();
        }
        if (best === position && accuracy <= HIGH_ACCURACY_METERS && center
          && checkInDistanceMeters(latitude, longitude, center.latitude, center.longitude) <= CHECKIN_RADIUS_METERS) {
          finish(position);
        }
      }, (error) => {
        if (error.code === 1) finish(null, new Error("你拒绝了浏览器定位权限。可在浏览器设置中允许定位后重试，或联系老师核对。"));
        else if (error.code === 2) positionUnavailable = true;
        // Transient provider errors do not end the overall sampling window.
      }, { enableHighAccuracy: true, timeout: LOCATION_WAIT_MS, maximumAge: 0 });
      // Also handles providers that invoke a callback before returning the watch ID.
      if (done) geolocation.clearWatch(watchId);
    } catch (error) {
      finish(null, error);
    }
  });
}
