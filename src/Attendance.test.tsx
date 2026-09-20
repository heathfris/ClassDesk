// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import Attendance from "./Attendance";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Attendance", () => {
  it("automatically creates a missing weekday session", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/attendance?") && init?.method === undefined) {
        const requestDate = new URL(`https://classdesk.test${url}`).searchParams.get("date");
        const calls = fetchMock.mock.calls.filter(([request]) => String(request).includes(`date=${requestDate}`));
        if (calls.length === 1) return Response.json({ error: "该考勤场次尚未创建" }, { status: 404 });
        return Response.json({
          session: { id: "weekday-session", date: "2026-09-17", period: "morning", status: "open", completedAt: null, completedBy: null },
          students: [],
        });
      }
      if (url === "/api/attendance/sessions" && init?.method === "POST") return Response.json({ ok: true }, { status: 201 });
      return Response.json({ error: "Not found" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<Attendance />);
    fireEvent.change(await screen.findByLabelText("日期"), { target: { value: "2026-09-17" } });

    await waitFor(() => expect(fetchMock.mock.calls.some(([input, init]) => String(input) === "/api/attendance/sessions" && init?.method === "POST")).toBe(true));
    expect(await screen.findByText("今日点名")).not.toBeNull();
  });

  it("loads the roster, keeps excluded students read-only, and saves a completed roll call", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/attendance?") && !url.includes("2026-09-18")) {
        return Response.json({ error: "该考勤场次尚未创建" }, { status: 404 });
      }
      if (url.startsWith("/api/attendance?") || url === "/api/attendance/attendance-session-1") {
        return Response.json({
          session: { id: "attendance-session-1", date: "2026-09-18", period: "morning", status: "open", completedAt: null, completedBy: null },
          students: [
            { id: "student-1", name: "学生甲", studentNumber: "20230001", groupNumber: 1, attendanceOrder: 1, excluded: false, status: "present", markedAt: null },
            { id: "student-2", name: "学生乙", studentNumber: "20230002", groupNumber: 6, attendanceOrder: 2, excluded: true, status: null, markedAt: null },
          ],
        });
      }
      if (url === "/api/attendance/sessions" && init?.method === "POST") {
        return Response.json({ session: { id: "attendance-session-1", date: "2026-09-18", period: "morning", status: "open", completedAt: null, completedBy: null } }, { status: 201 });
      }
      if (url === "/api/attendance/attendance-session-1" && init?.method === "PUT") return Response.json({ ok: true });
      return Response.json({ error: "Not found" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<Attendance />);
    fireEvent.change(await screen.findByLabelText("日期"), { target: { value: "2026-09-18" } });

    expect(await screen.findByText("学生甲")).not.toBeNull();
    expect(screen.getByText("不计考勤")).not.toBeNull();
    expect(screen.queryByLabelText("学生乙考勤状态")).toBeNull();

    fireEvent.change(screen.getByLabelText("学生甲考勤状态"), { target: { value: "leave" } });
    fireEvent.click(screen.getByRole("button", { name: "完成点名" }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([input, init]) => String(input) === "/api/attendance/attendance-session-1" && init?.method === "PUT");
      expect(call).toBeDefined();
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ completed: true, records: [{ studentId: "student-1", status: "leave" }] });
    });
  });
});
