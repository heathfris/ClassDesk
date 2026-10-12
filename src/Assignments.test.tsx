// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import Assignments from "./Assignments";

const student = {
  id: "student-local-001",
  name: "学生甲",
  studentNumber: "20230001",
  groupNumber: 1,
  defaultExpected: true,
};

const groupTwoStudent = {
  id: "student-local-002",
  name: "学生乙",
  studentNumber: "20230002",
  groupNumber: 2,
  defaultExpected: true,
};

function mockApi(
  status: "draft" | "published" | "trashed" = "draft",
  dueAt = "2026-09-15T09:00:00.000Z",
  options = [student],
) {
  const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    requests.push({
      url,
      method,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    if (url.endsWith("/api/assignment-options")) return Response.json({ students: options });
    if (url.endsWith("/api/assignments") && method === "GET") {
      return Response.json({ assignments: [{
        id: "assignment-local",
        title: "9.14练习",
        assignedOn: "2026-09-14",
        kind: "练习",
        note: "请提交首页压缩包",
        dueAt,
        status,
        recycleUntil: status === "trashed" ? "2026-09-20T09:00:00.000Z" : null,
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("assignment screens", () => {
  it("allows inspecting task details and targets in preview without editable controls", async () => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    const task = { id: "preview-task", title: "预览作业", assignedOn: "2026-10-12", kind: "作业",
      dueAt: "2099-10-12T09:00:00.000Z", status: "published", expectedCount: 1, targetStudentIds: ["preview-student"] };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/assignment-options") return Response.json({ students: [{ ...student, id: "preview-student", name: "张**", studentNumber: "2099******" }] });
      if (path === "/api/assignments") return Response.json({ assignments: [task] });
      return Response.json({ assignment: task });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Assignments role="owner" readOnly />);
    fireEvent.click(await screen.findByRole("button", { name: "查看" }));
    expect(await screen.findByRole("heading", { name: "查看任务" })).not.toBeNull();
    expect(screen.getByText("张**")).not.toBeNull();
    expect(screen.getByDisplayValue("预览作业").closest("fieldset")!.disabled).toBe(true);
    for (const label of ["保存修改", "保存草稿", "发布", "永久删除", "移入回收站"]) expect(screen.queryByRole("button", { name: label })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "关闭详情" }));
    expect(screen.queryByRole("heading", { name: "查看任务" })).toBeNull();
    expect(fetchMock.mock.calls.every(([, init]: [RequestInfo | URL, RequestInit?]) => !init?.method || init.method === "GET")).toBe(true);
  });
  it("checks students who are expected by default", async () => {
    mockApi();
    render(<Assignments role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "展开1组名单" }));
    expect(await screen.findByRole("checkbox", { name: /学生甲/ })).toHaveProperty("checked", true);
  });

  it("groups the expected roster before listing students", async () => {
    mockApi("draft", "2026-09-15T09:00:00.000Z", [student, groupTwoStudent]);
    render(<Assignments role="owner" />);

    const groupOne = await screen.findByRole("group", { name: "1组应交名单" });
    const groupTwo = screen.getByRole("group", { name: "2组应交名单" });
    fireEvent.click(within(groupOne).getByRole("button", { name: "展开1组名单" }));
    fireEvent.click(within(groupTwo).getByRole("button", { name: "展开2组名单" }));
    expect(within(groupOne).getByRole("checkbox", { name: /学生甲/ })).not.toBeNull();
    expect(within(groupTwo).getByRole("checkbox", { name: /学生乙/ })).not.toBeNull();
  });

  it("selects a group independently and keeps selection when folded", async () => {
    mockApi("draft", "2026-09-15T09:00:00.000Z", [student, groupTwoStudent]);
    render(<Assignments role="owner" />);
    const all = await screen.findByRole("checkbox", { name: "全选1组" });
    fireEvent.click(all);
    fireEvent.click(screen.getByRole("button", { name: "展开1组名单" }));
    expect(screen.getByRole("checkbox", { name: /学生甲/ })).toHaveProperty("checked", false);
    fireEvent.click(all);
    fireEvent.click(screen.getByRole("button", { name: "收起1组名单" }));
    fireEvent.click(screen.getByRole("button", { name: "展开1组名单" }));
    expect(screen.getByRole("checkbox", { name: /学生甲/ })).toHaveProperty("checked", true);
    expect(screen.getByRole("checkbox", { name: "全选2组" })).toHaveProperty("checked", true);
  });

  it("selects five members and shows the partial group checkbox state", async () => {
    const members = Array.from({ length: 5 }, (_, i) => ({ ...student, id: `member-${i}`, name: `模拟成员${i}`, defaultExpected: false }));
    mockApi("draft", "2026-09-15T09:00:00.000Z", members);
    render(<Assignments role="owner" />);
    const all = await screen.findByRole("checkbox", { name: "全选1组" });
    fireEvent.click(all);
    fireEvent.click(screen.getByRole("button", { name: "展开1组名单" }));
    for (const member of members) expect(screen.getByRole("checkbox", { name: new RegExp(member.name) })).toHaveProperty("checked", true);
    fireEvent.click(screen.getByRole("checkbox", { name: /模拟成员0/ }));
    expect(all).toHaveProperty("checked", false);
    expect(all).toHaveProperty("indeterminate", true);
    fireEvent.click(all);
    expect(all).toHaveProperty("checked", true);
    expect(all).toHaveProperty("indeterminate", false);
  });

  it("saves the selected student IDs in a draft", async () => {
    const requests = mockApi();
    render(<Assignments role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "展开1组名单" }));
    await screen.findByRole("checkbox", { name: /学生甲/ });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));

    await waitFor(() => expect(requests.some((request) =>
      request.method === "POST" &&
      request.url.endsWith("/api/assignments") &&
      JSON.stringify(request.body?.targetStudentIds) === JSON.stringify(["student-local-001"]),
    )).toBe(true));
  });

  it("shows draft actions and the recycled edit action", async () => {
    mockApi("draft");
    const { unmount } = render(<Assignments role="owner" />);
    expect(await screen.findByRole("button", { name: "编辑" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "发布" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "移入回收站" })).not.toBeNull();
    unmount();

    mockApi("trashed");
    render(<Assignments role="owner" />);
    fireEvent.click(await screen.findByRole("tab", { name: /回收站/ }));
    expect(await screen.findByRole("button", { name: "编辑" })).not.toBeNull();
  });

  it("lets an administrator customize the task name", async () => {
    const requests = mockApi();
    render(<Assignments role="owner" />);
    const input = await screen.findByLabelText("任务名称");
    fireEvent.change(input, { target: { value: "首页视觉练习" } });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));

    await waitFor(() => expect(requests.some((request) =>
      request.method === "POST" && request.body?.title === "首页视觉练习",
    )).toBe(true));
  });

  it("lets an administrator create a test task with an independent default title", async () => {
    vi.setSystemTime(new Date("2026-09-15T12:00:00"));
    const requests = mockApi();
    render(<Assignments role="owner" />);

    expect(await screen.findByRole("option", { name: "测试" })).not.toBeNull();
    fireEvent.change(screen.getByLabelText("类型标签"), { target: { value: "测试" } });
    expect(screen.getByLabelText("任务名称")).toHaveProperty("value", "9.15测试");
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));

    await waitFor(() => expect(requests.some((request) =>
      request.method === "POST" && request.body?.kind === "测试" && request.body?.title === "9.15测试",
    )).toBe(true));
  });

  it("continues the highest existing default task number", async () => {
    vi.setSystemTime(new Date("2026-09-15T12:00:00"));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => input.toString().endsWith("/api/assignment-options")
      ? Response.json({ students: [student] })
      : Response.json({ assignments: [
          { id: "a3", title: "9.15练习3", assignedOn: "2026-09-15", kind: "练习", exportSequence: 3 },
          { id: "a5", title: "9.15练习5", assignedOn: "2026-09-15", kind: "练习", exportSequence: 5 },
        ] })),
    );
    render(<Assignments role="owner" />);

    expect(await screen.findByLabelText("任务名称")).toHaveProperty("value", "9.15练习6");
  });

  it("labels task state and shows the recycle recovery deadline", async () => {
    mockApi("trashed");
    render(<Assignments role="owner" />);

    fireEvent.click(await screen.findByRole("tab", { name: /回收站/ }));
    expect(await screen.findByText("回收站")).not.toBeNull();
    expect(screen.getByText(/可恢复至/).textContent).toContain("2026");
  });

  it("marks a published task after its deadline as closed", async () => {
    mockApi("published", "2000-01-01T00:00:00.000Z");
    render(<Assignments role="owner" />);

    expect(await screen.findByText("已发布")).not.toBeNull();
    expect(screen.getByText("已截止")).not.toBeNull();
  });

  it("keeps recycled tasks in a separate tab and can permanently delete them", async () => {
    const requests = mockApi("trashed");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<Assignments role="owner" />);

    fireEvent.click(await screen.findByRole("tab", { name: /回收站/ }));
    expect(screen.getByText("请提交首页压缩包")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "永久删除" }));

    await waitFor(() => expect(requests.some((request) =>
      request.method === "DELETE" && request.url.endsWith("/api/assignments/assignment-local"),
    )).toBe(true));
  });

  it("shows targeted tasks to students without administrator controls", async () => {
    mockApi("published");
    render(<Assignments role="student" />);
    expect(await screen.findByText("当前任务")).not.toBeNull();
    expect(screen.getByText("9.14练习")).not.toBeNull();
    expect(screen.getByText("请提交首页压缩包")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "保存草稿" })).toBeNull();
    expect(screen.queryByText("应交名单")).toBeNull();
  });

  it("summarizes submitted work inside the current task list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ assignments: [{
      id: "assignment-local", assignedOn: "2026-09-14", kind: "练习",
      title: "9.14练习",
      dueAt: "2099-09-15T09:00:00.000Z", status: "published",
      expectedCount: 1, bucket: "pending",
      submission: { originalFilename: "作品.zip", fileSize: 3, submittedAt: "2026-09-14T01:00:00.000Z" },
    }] })));

    render(<Assignments role="student" />);

    expect(await screen.findByText("1 项 · 1 已交")).not.toBeNull();
  });

  it("uploads an allowed archive directly to R2 and then completes it", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    let listed = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      calls.push({ url, init });
      if (url === "/api/assignments") {
        listed += 1;
        return Response.json({ assignments: [{
          id: "assignment-local", assignedOn: "2026-09-14", kind: "练习",
          title: "9.14练习",
          dueAt: "2099-09-15T09:00:00.000Z", status: "published",
          expectedCount: 1, bucket: "pending",
          submission: listed > 1 ? {
            originalFilename: "作品.zip", fileSize: 3,
            submittedAt: "2026-09-14T01:00:00.000Z",
          } : null,
        }] });
      }
      if (url === "/api/assignments/assignment-local/submission-uploads") {
        return Response.json({ uploadId: "upload-1", uploadUrl: "https://r2.test/object", expiresAt: "2099-01-01" }, { status: 201 });
      }
      if (url === "https://r2.test/object") return new Response(null, { status: 200 });
      if (url === "/api/submission-uploads/upload-1/complete") {
        return Response.json({ submission: { originalFilename: "作品.zip", fileSize: 3, submittedAt: "2026-09-14T01:00:00.000Z" } });
      }
      return Response.json({ error: "Not found" }, { status: 404 });
    }));

    render(<Assignments role="student" />);
    const input = await screen.findByLabelText("选择压缩包");
    const file = new File(["zip"], "作品.zip", { type: "application/zip" });
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByText(/作品\.zip/)).not.toBeNull();
    const createIndex = calls.findIndex(({ url }) => url.endsWith("/submission-uploads"));
    const putIndex = calls.findIndex(({ url }) => url === "https://r2.test/object");
    const completeIndex = calls.findIndex(({ url }) => url.endsWith("/complete"));
    expect(createIndex).toBeLessThan(putIndex);
    expect(putIndex).toBeLessThan(completeIndex);
    expect(calls[putIndex].init).toMatchObject({ method: "PUT", body: file });
    expect(screen.queryByRole("link", { name: /下载/ })).toBeNull();
  });

  it("rejects an invalid file before making an upload request", async () => {
    mockApi("published");
    render(<Assignments role="student" />);
    const input = await screen.findByLabelText("选择压缩包");
    fireEvent.change(input, { target: { files: [new File(["x"], "作品.psd")] } });

    expect((await screen.findByRole("alert")).textContent).toContain("仅支持");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("accepts a 200 MiB archive before requesting an upload ticket", async () => {
    const calls = mockApi("published");
    render(<Assignments role="student" />);
    const input = await screen.findByLabelText("选择压缩包");
    const file = new File(["zip"], "作品.zip");
    Object.defineProperty(file, "size", { value: 200 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(calls).toContainEqual(expect.objectContaining({
      url: "/api/assignments/assignment-local/submission-uploads",
      body: { originalFilename: "作品.zip", fileSize: 209715200 },
    })));
  });

  it("rejects an archive one byte above 200 MiB without requesting a ticket", async () => {
    mockApi("published");
    render(<Assignments role="student" />);
    const input = await screen.findByLabelText("选择压缩包");
    const file = new File(["zip"], "作品.zip");
    Object.defineProperty(file, "size", { value: 200 * 1024 * 1024 + 1 });
    fireEvent.change(input, { target: { files: [file] } });

    expect((await screen.findByRole("alert")).textContent).toContain("200 MiB");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
