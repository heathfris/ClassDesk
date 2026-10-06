import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireCheckInLocation } from "./checkInLocation";

afterEach(() => vi.useRealTimers());

function fixture() {
  let success!: PositionCallback;
  let failure!: PositionErrorCallback;
  const geolocation = {
    watchPosition: vi.fn((onSuccess: PositionCallback, onError?: PositionErrorCallback | null) => {
      success = onSuccess;
      failure = onError!;
      return 42;
    }),
    clearWatch: vi.fn(),
  } as unknown as Geolocation;
  const controller = new AbortController();
  const onAccuracy = vi.fn();
  const emit = (accuracy: number) => success({ coords: { latitude: 36, longitude: 120, accuracy } } as GeolocationPosition);
  return { geolocation, controller, onAccuracy, emit, fail: (code: number) => failure({ code } as GeolocationPositionError) };
}

describe("acquireCheckInLocation", () => {
  it("waits through coarse fixes and stops immediately at an acceptable fresh fix", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy);
    f.emit(300);
    f.emit(500);
    expect(f.onAccuracy).toHaveBeenCalledTimes(1);
    f.emit(150);
    expect((await pending).coords.accuracy).toBe(150);
    expect(f.geolocation.clearWatch).toHaveBeenCalledWith(42);
    f.emit(10);
    expect(f.onAccuracy).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    expect(f.geolocation.watchPosition).toHaveBeenCalledWith(expect.any(Function), expect.any(Function), {
      enableHighAccuracy: true, maximumAge: 0, timeout: 8000,
    });
  });

  it("reports the smallest observed error at eight seconds and clears tracking", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy);
    const rejection = expect(pending).rejects.toThrow("定位误差约 180 米");
    f.emit(300);
    f.emit(180);
    f.emit(500);
    await vi.advanceTimersByTimeAsync(8000);
    await rejection;
    expect(f.geolocation.clearWatch).toHaveBeenCalledWith(42);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("times out even if the browser never calls back", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy);
    const rejection = expect(pending).rejects.toThrow("8 秒内未能获取位置");
    await vi.advanceTimersByTimeAsync(8000);
    await rejection;
    expect(f.geolocation.clearWatch).toHaveBeenCalledWith(42);
  });

  it("cancels and stops tracking when the caller leaves", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy);
    f.controller.abort();
    await expect(pending).rejects.toHaveProperty("name", "AbortError");
    expect(f.geolocation.clearWatch).toHaveBeenCalledWith(42);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops immediately when permission is denied", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy);
    f.fail(1);
    await expect(pending).rejects.toThrow("拒绝了浏览器定位权限");
    expect(f.geolocation.clearWatch).toHaveBeenCalledWith(42);
    expect(vi.getTimerCount()).toBe(0);
  });
});
