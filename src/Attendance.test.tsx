// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import Attendance from "./Attendance";

vi.mock("./AttendanceMap", () => ({
  default: ({ onSelect, readOnly }: { onSelect?: (center: { latitude: number; longitude: number }, label: string) => void; readOnly?: boolean }) => <div data-testid="attendance-map">
    {readOnly ? <span>已发布地图预览</span> : <button type="button" onClick={() => onSelect?.({ latitude: 36.123456, longitude: 120.123456 }, "教学楼签到点")}>选择测试地点</button>}
  </div>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function session(mode: "manual" | "geolocation" = "manual") {
  return {
    id: "attendance-session-1", date: "2026-09-18", period: "morning", status: "open",
    completedAt: null, completedBy: null, mode, checkInOpensAt: null, checkInClosesAt: null,
    centerLatitude: null, centerLongitude: null, centerLabel: null, radiusMeters: 75,
  };
}

describe("Attendance", () => {
  it("chooses a code mode, publishes only a time window and displays the persisted code", async () => {
    let created = false;
    const codeSession = { ...session(), mode: "code", checkInCode: "42", checkInOpensAt: "2026-10-13T00:00:00.000Z", checkInClosesAt: "2026-10-13T00:30:00.000Z" };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") { created = true; return Response.json({ session: codeSession }, { status: 201 }); }
      return created ? Response.json({ session: codeSession, students: [] }) : Response.json({ error: "该考勤场次尚未创建" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Attendance />);
    fireEvent.click(await screen.findByRole("radio", { name: /考勤码签到/ }));
    expect(screen.getByRole("radio", { name: /考勤码签到/ }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: /地理位置签到/ })).not.toBeNull();
    expect(screen.queryByTestId("attendance-map")).toBeNull();
    fireEvent.change(screen.getByLabelText("日期"), { target: { value: "2026-10-13" } });
    fireEvent.click(await screen.findByRole("radio", { name: /考勤码签到/ }));
    fireEvent.change(screen.getByLabelText("签到开放时间"), { target: { value: "2026-10-13T08:00" } });
    fireEvent.change(screen.getByLabelText("签到截止时间"), { target: { value: "2026-10-13T08:30" } });
    fireEvent.click(screen.getByRole("button", { name: "发布考勤码签到" }));
    expect(await screen.findByText("42")).not.toBeNull();
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ date: "2026-10-13", period: "morning", mode: "code", opensAt: "2026-10-13T00:00:00.000Z", closesAt: "2026-10-13T00:30:00.000Z" });
    expect(screen.queryByRole("radio")).toBeNull();
  });
  it("does not render a code value or code controls for a read-only preview", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ session: { ...session(), mode: "code", checkInCode: "42" }, students: [] })));
    render(<Attendance readOnly />);
    expect(await screen.findByText("签到名单核对")).not.toBeNull();
    expect(screen.queryByText("42")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button", { name: "发布考勤码签到" })).toBeNull();
  });
  it("previews actual attendance status without editing or exporting", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ session: session("geolocation"), students: [{
      id: "preview-student", name: "张**", studentNumber: "2099******", attendanceOrder: 1,
      groupNumber: 1, status: null, excluded: false,
    }] })));
    render(<Attendance readOnly />);
    expect(await screen.findByText("张**")).not.toBeNull();
    expect(screen.getByText("未记录")).not.toBeNull();
    expect(screen.getByLabelText("日期")).not.toBeNull();
    for (const label of ["删除本次考勤", "保存点名", "完成点名", "导出 Excel"]) expect(screen.queryByRole("button", { name: label })).toBeNull();
    expect(screen.queryByLabelText("张**考勤状态")).toBeNull();
  });
  it("does not offer creation when a previewed attendance session is absent", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "该考勤场次尚未创建" }, { status: 404 })));
    render(<Attendance readOnly />);
    expect(await screen.findByText("请选择已有考勤场次的日期和时段。")).not.toBeNull();
    for (const label of ["创建手动点名", "配置定位签到"]) expect(screen.queryByRole("button", { name: label })).toBeNull();
  });
  it("allows saving corrections on an archived session without offering completion again", async () => {
    const fetchMock = vi.fn(async () => Response.json({ session: { ...session("geolocation"), status: "completed" }, students: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Attendance />);
    expect(await screen.findByText("已完成点名")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "完成点名" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "保存点名" }));
    expect(await screen.findByText("考勤已保存")).not.toBeNull();
    expect(screen.getByText("已完成点名")).not.toBeNull();
  });

  it("publishes new check-ins at the classroom default without manual map selection", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return Response.json({ error: "Stop after verifying request" }, { status: 400 });
      return Response.json({ error: "该考勤场次尚未创建" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Attendance />);
    fireEvent.change(await screen.findByLabelText("日期"), { target: { value: "2026-10-09" } });
    fireEvent.click(await screen.findByRole("radio", { name: /地理位置签到/ }));
    expect(screen.getByLabelText("签到地点名称")).toHaveProperty("value", "潍坊学院天一楼教室签到点");
    fireEvent.click(screen.getByRole("button", { name: "发布地理位置签到" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const request = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({
      mode: "geolocation", centerLatitude: 36.713892, centerLongitude: 119.1778,
      centerLabel: "潍坊学院天一楼教室签到点",
    });
  });

  it("deletes the current session only after confirmation and returns to creation", async () => {
    let deleted = false;
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        deleted = true;
        return Response.json({ ok: true });
      }
      return deleted
        ? Response.json({ error: "该考勤场次尚未创建" }, { status: 404 })
        : Response.json({ session: session(), students: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Attendance />);
    fireEvent.click(await screen.findByRole("button", { name: "删除本次考勤" }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("2026-09-18 上午"));
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "删除本次考勤" }));
    expect(await screen.findByRole("button", { name: "创建手动点名" })).not.toBeNull();
    expect(fetchMock.mock.calls.find(([, init]) => init?.method === "DELETE")?.[0]).toBe("/api/attendance/attendance-session-1");
    expect(await screen.findByText("本次考勤及关联记录已删除")).not.toBeNull();
  });

  it("does not create a missing session until the manager chooses a mode", async () => {
    let created = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/attendance?") && !created) return Response.json({ error: "该考勤场次尚未创建" }, { status: 404 });
      if (url === "/api/attendance/sessions" && init?.method === "POST") {
        created = true;
        return Response.json({ session: session("manual") }, { status: 201 });
      }
      if (url.startsWith("/api/attendance?")) return Response.json({ session: session("manual"), students: [] });
      return Response.json({ error: "Not found" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<Attendance />);
    fireEvent.change(await screen.findByLabelText("日期"), { target: { value: "2026-09-18" } });
    expect(await screen.findByRole("button", { name: "创建手动点名" })).not.toBeNull();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "创建手动点名" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    expect(await screen.findByText("今日点名")).not.toBeNull();
  });

  it("publishes a location check-in session with the configured radius and time window", async () => {
    let created = false;
    const publishedSession = {
      ...session("geolocation"), centerLatitude: 36.123456, centerLongitude: 120.123456,
      centerLabel: "教学楼签到点", checkInOpensAt: "2026-09-18T00:00:00.000Z", checkInClosesAt: "2026-09-18T00:30:00.000Z",
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/attendance?") && !created) return Response.json({ error: "该考勤场次尚未创建" }, { status: 404 });
      if (url === "/api/attendance/sessions" && init?.method === "POST") {
        created = true;
        return Response.json({ session: session("geolocation") }, { status: 201 });
      }
      if (url.startsWith("/api/attendance?")) return Response.json({ session: publishedSession, students: [] });
      return Response.json({ error: "Not found" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<Attendance />);
    fireEvent.change(await screen.findByLabelText("日期"), { target: { value: "2026-09-18" } });
    fireEvent.click(await screen.findByRole("radio", { name: /地理位置签到/ }));
    fireEvent.click(screen.getByRole("button", { name: "选择测试地点" }));
    fireEvent.change(screen.getByLabelText("签到地点名称"), { target: { value: "教学楼签到点" } });
    fireEvent.change(screen.getByLabelText("签到开放时间"), { target: { value: "2026-09-18T08:00" } });
    fireEvent.change(screen.getByLabelText("签到截止时间"), { target: { value: "2026-09-18T08:30" } });
    fireEvent.click(screen.getByRole("button", { name: "发布地理位置签到" }));

    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const request = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/attendance/sessions" && init?.method === "POST");
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({ mode: "geolocation", centerLatitude: 36.123456, centerLongitude: 120.123456, centerLabel: "教学楼签到点" });
    expect(await screen.findByText("签到名单核对")).not.toBeNull();
    expect(await screen.findByText("教学楼签到点")).not.toBeNull();
    expect(screen.getByText("已发布地图预览")).not.toBeNull();
  });

  it("offers to convert an untouched legacy manual session", async () => {
    let converted = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/attendance/sessions" && init?.method === "POST") {
        converted = true;
        return Response.json({ session: session("geolocation") }, { status: 200 });
      }
      if (url.startsWith("/api/attendance?")) return Response.json({
        session: session(converted ? "geolocation" : "manual"), students: [],
      });
      return Response.json({ error: "Not found" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<Attendance />);
    fireEvent.change(await screen.findByLabelText("日期"), { target: { value: "2026-09-18" } });
    fireEvent.click(await screen.findByRole("button", { name: "将本场切换为定位签到" }));
    fireEvent.click(screen.getByRole("button", { name: "选择测试地点" }));
    fireEvent.click(screen.getByRole("button", { name: "发布地理位置签到" }));

    await waitFor(() => expect(converted).toBe(true));
    expect(await screen.findByText("签到名单核对")).not.toBeNull();
  });
});
