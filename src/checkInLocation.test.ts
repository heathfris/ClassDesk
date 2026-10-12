import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireCheckInLocation } from "./checkInLocation";

afterEach(() => vi.useRealTimers());
const center = { latitude: 36, longitude: 120 };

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
  const emit = (accuracy: number, longitude = 120) => success({ coords: { latitude: 36, longitude, accuracy } } as GeolocationPosition);
  return { geolocation, controller, onAccuracy, emit, fail: (code: number) => failure({ code } as GeolocationPositionError) };
}

describe("acquireCheckInLocation", () => {
  it("waits through acceptable coarse fixes until a precise in-range fix arrives", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy, center);
    f.emit(300);
    f.emit(500);
    expect(f.onAccuracy).toHaveBeenCalledTimes(1);
    f.emit(150);
    expect(f.geolocation.clearWatch).not.toHaveBeenCalled();
    f.emit(15);
    expect((await pending).coords.accuracy).toBe(15);
    expect(f.geolocation.clearWatch).toHaveBeenCalledWith(42);
    f.emit(10);
    expect(f.onAccuracy).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    expect(f.geolocation.watchPosition).toHaveBeenCalledWith(expect.any(Function), expect.any(Function), {
      enableHighAccuracy: true, maximumAge: 0, timeout: 15000,
    });
  });

  it("reports the smallest observed error at fifteen seconds and clears tracking", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy);
    const rejection = expect(pending).rejects.toThrow("定位误差约 180 米");
    f.emit(300);
    f.emit(180);
    f.emit(500);
    await vi.advanceTimersByTimeAsync(15000);
    await rejection;
    expect(f.geolocation.clearWatch).toHaveBeenCalledWith(42);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("times out even if the browser never calls back", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy);
    const rejection = expect(pending).rejects.toThrow("15 秒内未能获取位置");
    await vi.advanceTimersByTimeAsync(15000);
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

  it("waits for the deadline if an older task response has no center", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy);
    f.emit(10);
    expect(f.geolocation.clearWatch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15000);
    expect((await pending).coords.accuracy).toBe(10);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps waiting for a more accurate fix when a precise fix is outside", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy, center);
    f.emit(20, 120.002);
    expect(f.geolocation.clearWatch).not.toHaveBeenCalled();
    f.emit(10);
    expect((await pending).coords.longitude).toBe(120);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses the most accurate fix at the deadline rather than the nearest or last fix", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy, center);
    f.emit(30, 120.002);
    f.emit(40);
    f.emit(80, 120.003);
    await vi.advanceTimersByTimeAsync(14999);
    expect(f.geolocation.clearWatch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).coords).toMatchObject({ longitude: 120.002, accuracy: 30 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not finish early using a less accurate in-range fix", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy, center);
    f.emit(10, 120.002);
    f.emit(20);
    expect(f.geolocation.clearWatch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15000);
    expect((await pending).coords.longitude).toBe(120.002);
  });

  it("accepts a usable 150-metre fix at the deadline", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy, center);
    f.emit(150);
    await vi.advanceTimersByTimeAsync(15000);
    expect((await pending).coords.accuracy).toBe(150);
  });

  it("recovers from temporary provider errors within the wait window", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy, center);
    f.fail(2);
    f.fail(3);
    expect(f.geolocation.clearWatch).not.toHaveBeenCalled();
    f.emit(12);
    expect((await pending).coords.accuracy).toBe(12);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("explains unavailable positioning after the full wait", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy, center);
    const rejection = expect(pending).rejects.toThrow("设备暂时无法获取位置");
    f.fail(2);
    expect(f.geolocation.clearWatch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15000);
    await rejection;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports elapsed seconds and the best observed accuracy", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = acquireCheckInLocation(f.geolocation, f.controller.signal, f.onAccuracy, center);
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.onAccuracy).toHaveBeenLastCalledWith(null, 1);
    f.emit(80);
    await vi.advanceTimersByTimeAsync(4000);
    expect(f.onAccuracy).toHaveBeenLastCalledWith(80, 5);
    f.emit(15);
    await pending;
    expect(vi.getTimerCount()).toBe(0);
  });
});
