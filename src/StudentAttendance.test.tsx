// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import StudentAttendance from "./StudentAttendance";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const task = {
  id: "attendance-session-1", date: "2026-09-28", period: "morning" as const,
  opensAt: "2026-09-28T00:00:00.000Z", closesAt: "2026-09-28T01:00:00.000Z",
  status: "absent" as const, checkedIn: false, markedAt: null, accuracyBucket: null,
  centerLatitude: 36, centerLongitude: 120,
};

describe("StudentAttendance", () => {
  it.each([true, false])("submits a two-digit code with Enter without location (available: %s)", async (locationAvailable) => {
    const watchPosition = vi.fn();
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: locationAvailable ? { watchPosition, clearWatch: vi.fn() } : undefined });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => init?.method === "POST"
      ? Response.json({ checkedIn: true, markedAt: "2026-10-13T00:15:00.000Z" }) : Response.json({ tasks: [{ ...task, mode: "code" }] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StudentAttendance />);
    const input = await screen.findByLabelText("考勤码");
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(input.getAttribute("maxlength")).toBe("2");
    fireEvent.change(input, { target: { value: "42" } });
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByText(/已签到/)).not.toBeNull();
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ code: "42" });
    expect(watchPosition).not.toHaveBeenCalled();
    expect(screen.queryByText(/定位误差|教学楼中心|允许浏览器/)).toBeNull();
  });
  it("disables code submission while sending and never posts twice", async () => {
    let resolve!: (response: Response) => void;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => init?.method === "POST"
      ? new Promise<Response>((done) => { resolve = done; }) : Response.json({ tasks: [{ ...task, mode: "code" }] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StudentAttendance />);
    const input = await screen.findByLabelText("考勤码");
    fireEvent.change(input, { target: { value: "42" } });
    fireEvent.submit(input.closest("form")!);
    fireEvent.submit(input.closest("form")!);
    expect(screen.getByRole("button", { name: "正在签到…" })).toHaveProperty("disabled", true);
    expect(input).toHaveProperty("disabled", true);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    await act(async () => resolve(Response.json({ checkedIn: true, markedAt: "2026-10-13T00:15:00.000Z" })));
    expect(screen.queryByText(/已签到/)).not.toBeNull();
  });
  it("keeps the entered code and shows an inline server error when location is unavailable", async () => {
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: undefined });
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => init?.method === "POST"
      ? Response.json({ error: "考勤码不正确，请重新输入" }, { status: 422 }) : Response.json({ tasks: [{ ...task, mode: "code" }] })));
    render(<StudentAttendance />);
    const input = await screen.findByLabelText("考勤码");
    fireEvent.change(input, { target: { value: "43" } });
    fireEvent.click(screen.getByRole("button", { name: "确认签到" }));
    expect((await screen.findByRole("alert")).textContent).toBe("考勤码不正确，请重新输入");
    expect(input).toHaveProperty("value", "43");
    expect(input.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  });
  it("waits for refinement and submits only once after a precise in-range fix", async () => {
    let onPosition!: PositionCallback;
    const clearWatch = vi.fn();
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
      watchPosition: vi.fn((success: PositionCallback) => { onPosition = success; return 42; }), clearWatch,
    } });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => init?.method === "POST"
      ? Response.json({ markedAt: "2026-09-28T00:15:00.000Z" }) : Response.json({ tasks: [task] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StudentAttendance />);
    const button = await screen.findByRole("button", { name: "定位并签到" });
    vi.useFakeTimers();
    fireEvent.click(button);
    fireEvent.click(button);
    act(() => onPosition({ coords: { latitude: 36, longitude: 120.002, accuracy: 120 } } as GeolocationPosition));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toContain("已等待 5 秒");
    await act(async () => {
      onPosition({ coords: { latitude: 36, longitude: 120, accuracy: 15 } } as GeolocationPosition);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ latitude: 36, longitude: 120, accuracy: 15 });
    act(() => onPosition({ coords: { latitude: 36, longitude: 120, accuracy: 5 } } as GeolocationPosition));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(clearWatch).toHaveBeenCalledWith(42);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("requests location only after the student clicks and shows a successful check-in", async () => {
    const watchPosition = vi.fn((success: PositionCallback) => { success({
      coords: { latitude: 36, longitude: 120, accuracy: 12 } as GeolocationCoordinates,
    } as GeolocationPosition); return 42; });
    const clearWatch = vi.fn();
    Object.defineProperty(globalThis.navigator, "geolocation", { configurable: true, value: { watchPosition, clearWatch } });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input) === "/api/attendance/check-in"
      ? Response.json({ tasks: [task] })
      : init?.method === "POST" ? Response.json({ checkedIn: true, markedAt: "2026-09-28T00:15:00.000Z" })
      : Response.json({ error: "Not found" }, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<StudentAttendance />);
    expect(await screen.findByRole("button", { name: "定位并签到" })).not.toBeNull();
    expect(watchPosition).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "定位并签到" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ latitude: 36, longitude: 120, accuracy: 12 });
    expect(await screen.findByText(/已签到/)).not.toBeNull();
    expect(clearWatch).toHaveBeenCalledWith(42);
  });

  it("shows a retry message when the server rejects the location", async () => {
    const watchPosition = vi.fn((success: PositionCallback) => { success({
      coords: { latitude: 36, longitude: 120, accuracy: 20 } as GeolocationCoordinates,
    } as GeolocationPosition); return 42; });
    Object.defineProperty(globalThis.navigator, "geolocation", { configurable: true, value: { watchPosition, clearWatch: vi.fn() } });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input) === "/api/attendance/check-in"
      ? Response.json({ tasks: [task] })
      : Response.json({ error: "定位精度不足，请重试或联系老师核对" }, { status: 422 })));

    render(<StudentAttendance />);
    fireEvent.click(await screen.findByRole("button", { name: "定位并签到" }));
    expect((await screen.findByRole("alert")).textContent).toContain("定位精度不足");
    expect((screen.getByRole("button", { name: "定位并签到" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not submit a coarse fix and allows retry after fifteen seconds", async () => {
    let onPosition!: PositionCallback;
    const clearWatch = vi.fn();
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
      watchPosition: vi.fn((success: PositionCallback) => { onPosition = success; return 42; }), clearWatch,
    } });
    const fetchMock = vi.fn(async () => Response.json({ tasks: [task] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<StudentAttendance />);
    const button = await screen.findByRole("button", { name: "定位并签到" });
    vi.useFakeTimers();
    fireEvent.click(button);
    act(() => onPosition({ coords: { latitude: 36, longitude: 120, accuracy: 200 } } as GeolocationPosition));
    expect(screen.getByRole("status").textContent).toContain("200 米");
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(screen.getByRole("alert").textContent).toContain("定位误差约 200 米");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: "定位并签到" }) as HTMLButtonElement).disabled).toBe(false);
    expect(clearWatch).toHaveBeenCalledWith(42);
  });

  it("ends a stalled submission after two seconds with an uncertain-result message", async () => {
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
      watchPosition: vi.fn((success: PositionCallback) => {
        success({ coords: { latitude: 36, longitude: 120, accuracy: 12 } } as GeolocationPosition);
        return 42;
      }), clearWatch: vi.fn(),
    } });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/attendance/check-in") return Response.json({ tasks: [task] });
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      });
    }));
    render(<StudentAttendance />);
    const button = await screen.findByRole("button", { name: "定位并签到" });
    vi.useFakeTimers();
    fireEvent.click(button);
    await act(async () => {});
    expect(screen.getByRole("status").textContent).toContain("正在提交");
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.getByRole("alert").textContent).toContain("结果待确认");
    expect((screen.getByRole("button", { name: "定位并签到" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/已签到/)).toBeNull();
  });

  it("stops tracking on leaving the page and ignores later fixes", async () => {
    let onPosition!: PositionCallback;
    const clearWatch = vi.fn();
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
      watchPosition: vi.fn((success: PositionCallback) => { onPosition = success; return 42; }), clearWatch,
    } });
    const fetchMock = vi.fn(async () => Response.json({ tasks: [task] }));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<StudentAttendance />);
    fireEvent.click(await screen.findByRole("button", { name: "定位并签到" }));
    view.unmount();
    await act(async () => {
      onPosition({ coords: { latitude: 36, longitude: 120, accuracy: 10 } } as GeolocationPosition);
    });
    expect(clearWatch).toHaveBeenCalledWith(42);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
