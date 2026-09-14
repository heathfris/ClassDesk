// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import Assignments from "./Assignments";

const student = {
  id: "student-local-001",
  name: "学生甲",
  studentNumber: "20230001",
  groupNumber: 1,
  defaultExpected: true,
};

function mockApi(status: "draft" | "published" | "trashed" = "draft") {
  const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    requests.push({
      url,
      method,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    if (url.endsWith("/api/assignment-options")) return Response.json({ students: [student] });
    if (url.endsWith("/api/assignments") && method === "GET") {
      return Response.json({ assignments: [{
        id: "assignment-local",
        assignedOn: "2026-09-14",
        kind: "练习",
        dueAt: "2026-09-15T09:00:00.000Z",
        status,
        expectedCount: 1,
        bucket: "pending",
      }] });
    }
    if (url.endsWith("/api/assignments") && method === "POST") {
      return Response.json({ assignment: { id: "new-assignment", status: "draft" } }, { status: 201 });
    }
    if (url.includes("/api/assignments/")) {
      return Response.json({ assignment: { id: "assignment-local", status } });
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  }));
  return requests;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("assignment screens", () => {
  it("checks students who are expected by default", async () => {
    mockApi();
    render(<Assignments role="owner" />);
    expect(await screen.findByRole("checkbox", { name: /学生甲/ })).toHaveProperty("checked", true);
  });

  it("saves the selected student IDs in a draft", async () => {
    const requests = mockApi();
    render(<Assignments role="owner" />);
    await screen.findByRole("checkbox", { name: /学生甲/ });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));

    await waitFor(() => expect(requests.some((request) =>
      request.method === "POST" &&
      request.url.endsWith("/api/assignments") &&
      JSON.stringify(request.body?.targetStudentIds) === JSON.stringify(["student-local-001"]),
    )).toBe(true));
  });

  it("shows draft actions and the recycled restore action", async () => {
    mockApi("draft");
    const { unmount } = render(<Assignments role="owner" />);
    expect(await screen.findByRole("button", { name: "编辑" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "发布" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "移入回收站" })).not.toBeNull();
    unmount();

    mockApi("trashed");
    render(<Assignments role="owner" />);
    expect(await screen.findByRole("button", { name: "恢复" })).not.toBeNull();
  });

  it("shows targeted tasks to students without administrator controls", async () => {
    mockApi("published");
    render(<Assignments role="student" />);
    expect(await screen.findByText("待提交任务")).not.toBeNull();
    expect(screen.getByText("9.14练习")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "保存草稿" })).toBeNull();
    expect(screen.queryByText("应交名单")).toBeNull();
  });
});
