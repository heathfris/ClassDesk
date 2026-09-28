// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import StudentAttendance from "./StudentAttendance";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const task = {
  id: "attendance-session-1", date: "2026-09-28", period: "morning" as const,
  opensAt: "2026-09-28T00:00:00.000Z", closesAt: "2026-09-28T01:00:00.000Z",
  status: "absent" as const, checkedIn: false, markedAt: null, accuracyBucket: null,
};

describe("StudentAttendance", () => {
  it("requests location only after the student clicks and shows a successful check-in", async () => {
    const getCurrentPosition = vi.fn((success: PositionCallback) => success({
      coords: { latitude: 36, longitude: 120, accuracy: 12 } as GeolocationCoordinates,
    } as GeolocationPosition));
    Object.defineProperty(globalThis.navigator, "geolocation", { configurable: true, value: { getCurrentPosition } });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input) === "/api/attendance/check-in"
      ? Response.json({ tasks: [task] })
      : init?.method === "POST" ? Response.json({ checkedIn: true, markedAt: "2026-09-28T00:15:00.000Z" })
      : Response.json({ error: "Not found" }, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<StudentAttendance />);
    expect(await screen.findByRole("button", { name: "定位并签到" })).not.toBeNull();
    expect(getCurrentPosition).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "定位并签到" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ latitude: 36, longitude: 120, accuracy: 12 });
    expect(await screen.findByText(/已签到/)).not.toBeNull();
  });

  it("shows a retry message when the server rejects an imprecise location", async () => {
    const getCurrentPosition = vi.fn((success: PositionCallback) => success({
      coords: { latitude: 36, longitude: 120, accuracy: 100 } as GeolocationCoordinates,
    } as GeolocationPosition));
    Object.defineProperty(globalThis.navigator, "geolocation", { configurable: true, value: { getCurrentPosition } });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input) === "/api/attendance/check-in"
      ? Response.json({ tasks: [task] })
      : Response.json({ error: "定位精度不足，请重试或联系老师核对" }, { status: 422 })));

    render(<StudentAttendance />);
    fireEvent.click(await screen.findByRole("button", { name: "定位并签到" }));
    expect((await screen.findByRole("alert")).textContent).toContain("定位精度不足");
    expect((screen.getByRole("button", { name: "定位并签到" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
