// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AttendanceMap from "./AttendanceMap";

class FakeMap {
  clickListener: ((event: { lnglat: { getLng(): number; getLat(): number } }) => void) | null = null;
  on = vi.fn((_type: string, listener: typeof this.clickListener) => { this.clickListener = listener; });
  off = vi.fn(() => { this.clickListener = null; });
  setCenter = vi.fn();
  setZoomAndCenter = vi.fn();
  destroy = vi.fn();
  constructor(_element: HTMLElement, _options: unknown) { maps.push(this); }
  click(longitude: number, latitude: number) {
    this.clickListener?.({ lnglat: { getLng: () => longitude, getLat: () => latitude } });
  }
}

let overlays: Array<Record<string, unknown>>;
let maps: FakeMap[];
let overlayInstances: FakeOverlay[];
let getLocation: ReturnType<typeof vi.fn>;

class FakeOverlay {
  options: Record<string, unknown>;
  setPosition = vi.fn();
  setCenter = vi.fn();
  setMap = vi.fn();
  constructor(options: Record<string, unknown>) { this.options = options; overlays.push(options); overlayInstances.push(this); }
}

class FakeGeocoder {
  getLocation = getLocation;
  constructor(_options: unknown) {}
}

beforeEach(() => {
  overlays = [];
  maps = [];
  overlayInstances = [];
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

    updatePosition?.({ coords: { longitude: 119.1, latitude: 36.7, accuracy: 320 } } as GeolocationPosition);
    expect(await screen.findByText("当前位置标记会随设备移动；点击地图设置签到中心")).not.toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByText(/设备定位误差约 320 米/)).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "停止实时定位" }));
    expect(clearWatch).toHaveBeenCalledWith(7);
  });

  it("keeps the published center preview read-only", async () => {
    render(<AttendanceMap center={{ longitude: 119.1, latitude: 36.7 }} readOnly />);
    expect(await screen.findByText("半径 75 米")).not.toBeNull();
    expect(screen.queryByLabelText("搜索签到地点")).toBeNull();
    await waitFor(() => expect(overlays.some((options) => options.radius === 75)).toBe(true));
  });

  it("attaches the range circle and recenters when the published session changes", async () => {
    const view = render(<AttendanceMap center={{ longitude: 119.1, latitude: 36.7 }} readOnly />);
    await waitFor(() => expect(overlays.some((options) => options.radius === 75)).toBe(true));
    const circle = overlayInstances.find((overlay) => overlay.options.radius === 75)!;
    expect(circle.setMap).toHaveBeenCalledWith(maps[0]);
    view.rerender(<AttendanceMap center={{ longitude: 119.2, latitude: 36.8 }} readOnly />);
    const latestCircle = overlayInstances.filter((overlay) => overlay.options.radius === 75).at(-1)!;
    expect(maps[0].setZoomAndCenter).toHaveBeenLastCalledWith(17, latestCircle.options.center);
    expect(circle.setMap).toHaveBeenCalledWith(null);
    maps[0].setZoomAndCenter.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "查看签到范围" }));
    expect(maps[0].setZoomAndCenter).toHaveBeenCalledWith(17, latestCircle.options.center);
  });

  it("zooms to a clicked center and clears its range when there is no selected session", async () => {
    const onSelect = vi.fn();
    const view = render(<AttendanceMap onSelect={onSelect} />);
    await waitFor(() => expect(maps[0]?.clickListener).toBeTypeOf("function"));
    act(() => maps[0].click(119.10596707834871, 36.70050949065172));
    expect(maps[0].setZoomAndCenter).toHaveBeenLastCalledWith(17, [119.10596707834871, 36.70050949065172]);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ longitude: expect.closeTo(119.1, 6), latitude: expect.closeTo(36.7, 6) }), "地图选点");
    view.rerender(<AttendanceMap center={{ longitude: 119.1, latitude: 36.7 }} onSelect={onSelect} />);
    const circle = overlayInstances.filter((overlay) => overlay.options.radius === 75).at(-1)!;
    view.rerender(<AttendanceMap center={null} onSelect={onSelect} />);
    expect(circle.setMap).toHaveBeenCalledWith(null);
    expect((screen.getByRole("button", { name: "查看签到范围" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
