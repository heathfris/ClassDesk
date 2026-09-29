import { describe, expect, it } from "vitest";

import { gcj02ToWgs84, wgs84ToGcj02 } from "./amapCoordinates";

describe("Amap coordinate conversion", () => {
  it("converts a browser WGS84 location to the map coordinate system", () => {
    const converted = wgs84ToGcj02(119.1, 36.7);
    expect(converted.longitude).toBeCloseTo(119.105967, 6);
    expect(converted.latitude).toBeCloseTo(36.700509, 6);
    expect(converted).not.toEqual({ longitude: 119.1, latitude: 36.7 });
  });

  it("round trips map-picked coordinates back to browser WGS84", () => {
    const wgs84 = { longitude: 119.1, latitude: 36.7 };
    const converted = wgs84ToGcj02(wgs84.longitude, wgs84.latitude);
    const restored = gcj02ToWgs84(converted.longitude, converted.latitude);
    expect(restored.longitude).toBeCloseTo(wgs84.longitude, 6);
    expect(restored.latitude).toBeCloseTo(wgs84.latitude, 6);
  });

  it("preserves a saved center through the map display and publish rounding", () => {
    const saved = { longitude: 119.2, latitude: 36.8 };
    const displayed = wgs84ToGcj02(saved.longitude, saved.latitude);
    const picked = gcj02ToWgs84(displayed.longitude, displayed.latitude);
    expect(Number(picked.longitude.toFixed(6))).toBe(saved.longitude);
    expect(Number(picked.latitude.toFixed(6))).toBe(saved.latitude);
  });
});
