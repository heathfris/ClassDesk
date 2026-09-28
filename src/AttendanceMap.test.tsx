// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AttendanceMap from "./AttendanceMap";

class FakeMap {
  clickListener: ((event: { lnglat: { getLng(): number; getLat(): number } }) => void) | null = null;
  on = vi.fn((_type: string, listener: typeof this.clickListener) => { this.clickListener = listener; });
  off = vi.fn(() => { this.clickListener = null; });
  setCenter = vi.fn();
  setZoomAndCenter = vi.fn();
  destroy = vi.fn();
  constructor(_element: HTMLElement, _options: unknown) {}
  click(longitude: number, latitude: number) {
    this.clickListener?.({ lnglat: { getLng: () => longitude, getLat: () => latitude } });
  }
}

let overlays: Array<Record<string, unknown>>;
let getLocation: ReturnType<typeof vi.fn>;

class FakeOverlay {
  options: Record<string, unknown>;
  setPosition = vi.fn();
  setCenter = vi.fn();
  setMap = vi.fn();
  constructor(options: Record<string, unknown>) { this.options = options; overlays.push(options); }
}

class FakeGeocoder {
  getLocation = getLocation;
  constructor(_options: unknown) {}
}

beforeEach(() => {
  overlays = [];
  getLocation = vi.fn((_address: string, callback: (status: string, result: unknown) => void) => callback("complete", {
    geocodes: [{ location: { getLng: () => 119.10596707834871, getLat: () => 36.70050949065172 } }],
  }));
  window.AMap = {
    Map: FakeMap,
    Marker: FakeOverlay,
    Circle: FakeOverlay,
    Geocoder: FakeGeocoder,
    plugin: (_name: string, callback: () => void) => callback(),
  } as unknown as AMapNamespace;
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ key: "public-key", serviceHost: "https://classdesk.test/_AMapService" })));
});

afterEach(() => {
  cleanup();
  delete window.AMap;
  delete window._AMapSecurityConfig;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AttendanceMap", () => {
  it("searches a place, selects it, and draws the 75 meter radius", async () => {
    const onSelect = vi.fn();
    render(<AttendanceMap onSelect={onSelect} />);

    fireEvent.change(await screen.findByLabelText("搜索签到地点"), { target: { value: "潍坊学院" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ longitude: expect.closeTo(119.1, 6), latitude: expect.closeTo(36.7, 6) }),
      "潍坊学院",
    ));
    expect(getLocation).toHaveBeenCalledWith("潍坊学院", expect.any(Function));
    expect(overlays.some((options) => options.radius === 75)).toBe(true);
  });

  it("lets the manager see a moving current-location marker without changing the selected center", async () => {
    let updatePosition: PositionCallback | undefined;
    const clearWatch = vi.fn();
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
      watchPosition: vi.fn((success: PositionCallback) => { updatePosition = success; return 7; }),
      clearWatch,
    } });
    const onSelect = vi.fn();
    render(<AttendanceMap onSelect={onSelect} />);
    fireEvent.click(await screen.findByRole("button", { name: "实时显示当前位置" }));

    updatePosition?.({ coords: { longitude: 119.1, latitude: 36.7 } } as GeolocationPosition);
    expect(await screen.findByText("当前位置标记会随设备移动；点击地图设置签到中心")).not.toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "停止实时定位" }));
    expect(clearWatch).toHaveBeenCalledWith(7);
  });

  it("keeps the published center preview read-only", async () => {
    render(<AttendanceMap center={{ longitude: 119.1, latitude: 36.7 }} readOnly />);
    expect(await screen.findByText("半径 75 米")).not.toBeNull();
    expect(screen.queryByLabelText("搜索签到地点")).toBeNull();
    await waitFor(() => expect(overlays.some((options) => options.radius === 75)).toBe(true));
  });
});
