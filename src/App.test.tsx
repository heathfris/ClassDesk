// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "./App";

type TestAccount = {
  id: string;
  role: "owner" | "teacher" | "student";
  identifier: string;
  displayName: string;
  groupNumber?: number;
  isGroupLeader?: boolean;
  readOnly?: boolean;
};

function mockApi(initialAccount: TestAccount | null, logoutFails = false, assignments: Array<Record<string, unknown>> = []) {
  let account = initialAccount;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/auth/me")) {
        return account
          ? Response.json({ account })
          : Response.json({ error: "请先登录" }, { status: 401 });
      }
      if (url.endsWith("/api/auth/logout")) {
        if (logoutFails) {
          return Response.json({ error: "退出失败，请重试" }, { status: 503 });
        }
        account = null;
        return Response.json({ ok: true });
      }
      if (url.endsWith("/api/auth/change-password")) return Response.json({ ok: true });
      if (url.endsWith("/api/assignments")) {
        return Response.json({ assignments });
      }
      if (/\/api\/assignments\/[^/]+$/.test(url)) {
        const id = url.split("/").at(-1);
        return Response.json({ assignment: assignments.find((assignment) => assignment.id === id) });
      }
      if (url.endsWith("/api/assignment-options")) {
        return Response.json({ students: [] });
      }
      if (url.endsWith("/api/student-completion")) {
        return Response.json({ students: [], assignments: [], generatedAt: "2026-10-13T04:00:00Z" });
      }
      if (url.endsWith("/api/group-submissions")) {
        return Response.json({
          groupNumber: 1,
          assignments: [{
            id: "assignment-1", assignedOn: "2026-09-14", kind: "练习",
            title: "9.14练习2",
            dueAt: "2099-09-15T09:00:00.000Z",
            members: [
              { studentId: "student-1", name: "学生甲", submittedAt: "2026-09-14T01:00:00.000Z" },
              { studentId: "student-2", name: "学生乙", submittedAt: null },
            ],
          }, {
            id: "assignment-2", assignedOn: "2026-09-16", kind: "作业",
            title: "9.16作业",
            dueAt: "2099-09-16T09:00:00.000Z",
            members: [
              { studentId: "student-1", name: "学生甲", submittedAt: null },
              { studentId: "student-2", name: "学生乙", submittedAt: null },
            ],
          }, {
            id: "assignment-3", assignedOn: "2026-09-17", kind: "练习",
            title: "9.16练习3",
            dueAt: "2099-09-17T09:00:00.000Z",
            members: [
              { studentId: "student-1", name: "学生甲", submittedAt: null },
              { studentId: "student-2", name: "学生乙", submittedAt: null },
            ],
          }, {
            id: "assignment-4", assignedOn: "2026-09-18", kind: "测试",
            title: "9.18测试",
            dueAt: "2099-09-18T09:00:00.000Z",
            members: [
              { studentId: "student-1", name: "学生甲", submittedAt: null },
              { studentId: "student-2", name: "学生乙", submittedAt: null },
            ],
          }],
        });
      }
      if (url.endsWith("/api/attendance/check-in")) return Response.json({ tasks: [] });
      if (url.endsWith("/api/completion-ledger")) {
        return Response.json({
          header: "23 数媒春 班 教员：张老师 班主任： 李老师",
          settings: {
            template: "{className} 班 教员：{teacher} 班主任： {headTeacher}",
            values: { className: "23 数媒春", timeRange: "08：00-18：00", teacher: "张老师", headTeacher: "李老师" },
          },
          filename: "23 数媒春-学术指标作业完成率.xlsx",
          columns: [{ studentId: "student-1", name: "学生甲", attendanceOrder: 1 }],
          blocks: [{ ledgerOn: "2026-09-15", marks: { 练习: { "student-1": "submitted" }, 作业: {} } }],
        });
      }
      if (url.endsWith("/api/assignment-submissions")) {
        return Response.json({ assignments: [{
          id: "assignment-1", assignedOn: "2026-09-14", kind: "练习",
          title: "9.14练习2",
          dueAt: "2099-09-15T09:00:00.000Z",
          groups: [{ groupNumber: 1, members: [
            { studentId: "student-1", name: "学生甲", submittedAt: "2026-09-14T01:00:00.000Z" },
            { studentId: "student-2", name: "学生乙", submittedAt: null },
          ] }],
        }] });
      }
      return Response.json({ error: "Not found" }, { status: 404 });
    }),
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ClassDesk role-aware shell", () => {
  it("shows the owner navigation in preview mode without write actions", async () => {
    mockApi({ id: "classdesk-preview", role: "owner", identifier: "classdesk.preview@001", displayName: "预览账号", readOnly: true }, false, [{
      id: "preview-task", title: "预览任务", assignedOn: "2026-10-12", kind: "作业",
      dueAt: "2099-10-12T09:00:00.000Z", status: "draft", expectedCount: 1,
    }]);
    render(<App />);
    expect(await screen.findByText(/只读预览/)).not.toBeNull();
    expect(await screen.findByText("预览任务")).not.toBeNull();
    for (const label of ["提交情况", "今日考勤", "完成率台账", "学生管理", "退出登录"]) {
      expect(screen.getByRole("button", { name: label })).not.toBeNull();
    }
    for (const label of ["修改密码", "问题反馈", "保存草稿", "编辑", "发布", "移入回收站"]) {
      expect(screen.queryByRole("button", { name: label })).toBeNull();
    }
  });
  it("opens release notes from the brand and remembers that this account has read them", async () => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.setAttribute("open", ""); } });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.removeAttribute("open"); } });
    mockApi({ id: "teacher-notes", role: "teacher", identifier: "teacher@test", displayName: "老师" });
    const view = render(<App />);
    const button = await screen.findByRole("button", { name: "更新公告" });
    expect(screen.getByRole("status", { name: "有未读更新公告" })).not.toBeNull();
    fireEvent.click(button);
    expect(await screen.findByRole("dialog", { name: "更新公告" })).not.toBeNull();
    expect(screen.getByText(/200 MiB/)).not.toBeNull();
    expect(screen.getByText(/36 小时/)).not.toBeNull();
    expect(screen.queryByRole("status", { name: "有未读更新公告" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "关闭更新公告" }));
    view.unmount();
    render(<App />);
    await screen.findByRole("button", { name: "更新公告" });
    expect(screen.queryByRole("status", { name: "有未读更新公告" })).toBeNull();
  });

  it("shows an accessible login form when signed out", async () => {
    mockApi(null);
    render(<App />);

    expect(await screen.findByLabelText("学号或邮箱")).not.toBeNull();
    expect(screen.getByLabelText("密码")).not.toBeNull();
    expect(screen.getByRole("button", { name: "登录" })).not.toBeNull();
  });

  it("shows the owner workspace navigation", async () => {
    mockApi({
      id: "account-owner-local",
      role: "owner",
      identifier: "owner@classdesk.test",
      displayName: "本地班长",
    });
    render(<App />);

    expect(await screen.findByRole("button", { name: "任务管理" })).not.toBeNull();
    expect(screen.getByText("提交情况")).not.toBeNull();
    expect(screen.getByText("今日考勤")).not.toBeNull();
    expect(screen.queryByText("操作日志")).toBeNull();
    expect(screen.queryByText("批量导出")).toBeNull();
  });

  it.each(["owner", "teacher"] as const)("opens student completion for %s", async (role) => {
    mockApi({ id: "completion-admin", role, identifier: "admin@test", displayName: "合成管理员" });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "学生完成详情" }));
    expect(await screen.findByRole("heading", { name: "学生完成详情" })).not.toBeNull();
    expect(await screen.findByText("暂无已发布任务记录")).not.toBeNull();
  });

  it("does not show student completion to group leaders", async () => {
    mockApi({ id: "completion-student", role: "student", identifier: "20990001", displayName: "合成组长", isGroupLeader: true });
    render(<App />);
    await screen.findByRole("button", { name: "考勤签到" });
    expect(screen.queryByRole("button", { name: "学生完成详情" })).toBeNull();
  });

  it("shows the self-service attendance entry to students", async () => {
    mockApi({
      id: "account-student-local",
      role: "student",
      identifier: "20230001",
      displayName: "本地学生",
    });
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "考勤签到" }));
    expect(await screen.findByText("当前没有开放的签到")).not.toBeNull();
  });

  it("enables the administrator's daily attendance workspace", async () => {
    mockApi({
      id: "account-owner-local",
      role: "owner",
      identifier: "owner@classdesk.test",
      displayName: "本地班长",
    });
    render(<App />);

    expect(await screen.findByRole("button", { name: "今日考勤" })).not.toBeNull();
  });

  it("opens the administrator's completion ledger", async () => {
    mockApi({
      id: "account-owner-local",
      role: "owner",
      identifier: "owner@classdesk.test",
      displayName: "本地班长",
    });
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "完成率台账" }));
    expect(await screen.findByText("23 数媒春 班 教员：张老师 班主任： 李老师")).not.toBeNull();
    expect(screen.getByRole("button", { name: "导出 Excel" })).not.toBeNull();
  });

  it("gives teachers access to student management without owner-only logs", async () => {
    mockApi({
      id: "account-teacher-local",
      role: "teacher",
      identifier: "teacher@classdesk.test",
      displayName: "本地老师",
    });
    render(<App />);

    expect(await screen.findByRole("button", { name: "学生管理" })).not.toBeNull();
    expect(screen.queryByText("操作日志")).toBeNull();
  });

  it("lets an administrator inspect assignment submissions by snapshot group", async () => {
    mockApi({
      id: "account-owner-local",
      role: "owner",
      identifier: "owner@classdesk.test",
      displayName: "本地班长",
    });
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "提交情况" }));
    expect(await screen.findByText("一组")).not.toBeNull();
    expect(screen.getByRole("option", { name: "9.14练习2" })).not.toBeNull();
    expect(screen.getByText("学生乙")).not.toBeNull();
    expect(screen.getAllByText("未交").length).toBeGreaterThan(0);
  });

  it("lets a student switch between exercise, homework, and test workspaces", async () => {
    mockApi({
      id: "account-student-local",
      role: "student",
      identifier: "20230001",
      displayName: "学生甲",
    });
    render(<App />);

    expect(await screen.findByRole("heading", { name: "练习" })).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^作业/ }));
    expect(await screen.findByRole("heading", { name: "作业" })).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "测试" }));
    expect(await screen.findByRole("heading", { name: "测试" })).not.toBeNull();
    expect(screen.getAllByText("当前任务").length).toBeGreaterThan(0);
    expect(screen.queryByText("任务管理")).toBeNull();
  });

  it("keeps student task cards mounted while changing workspaces", async () => {
    mockApi({
      id: "account-student-local",
      role: "student",
      identifier: "20230001",
      displayName: "学生甲",
    }, false, [{
      id: "practice-task", title: "练习中任务", assignedOn: "2026-09-17", kind: "练习",
      note: "", dueAt: "2099-09-18T10:00:00.000Z", status: "published", expectedCount: 1, bucket: "pending",
    }, {
      id: "homework-task", title: "作业中任务", assignedOn: "2026-09-17", kind: "作业",
      note: "", dueAt: "2099-09-18T10:00:00.000Z", status: "published", expectedCount: 1, bucket: "pending",
    }]);
    render(<App />);

    expect(await screen.findByText("练习中任务")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^作业/ }));

    expect(await screen.findByText("作业中任务")).not.toBeNull();
    expect(screen.queryByText("练习中任务")).not.toBeNull();
  });

  it("gives a group leader a read-only group submission workspace", async () => {
    mockApi({
      id: "account-leader-local",
      role: "student",
      identifier: "20230001",
      displayName: "组长甲",
      groupNumber: 1,
      isGroupLeader: true,
    });
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "本组提交情况" }));
    const homeworkTab = await screen.findByRole("tab", { name: "作业提交情况" });
    expect(homeworkTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("9.16作业")).not.toBeNull();
    expect(screen.queryByText("9.14练习2")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "练习提交情况" }));
    expect(screen.getByRole("tab", { name: "练习提交情况" }).getAttribute("aria-selected")).toBe("true");
    expect((await screen.findAllByText("学生乙")).length).toBeGreaterThan(0);
    expect(screen.getByText("9.14练习2")).not.toBeNull();
    expect(screen.getByText("9.16练习3").compareDocumentPosition(screen.getByText("9.14练习2")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "测试提交情况" }));
    expect(screen.getByText("9.18测试")).not.toBeNull();
    expect(screen.queryByText("9.14练习2")).toBeNull();
    expect(screen.getAllByText("未交").length).toBeGreaterThan(0);
    expect(screen.queryByText(/\.zip|\.rar|\.7z/)).toBeNull();
  });

  it("lets a signed-in account change its password", async () => {
    mockApi({
      id: "account-student-local",
      role: "student",
      identifier: "20230001",
      displayName: "学生甲",
    });
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "修改密码" }));
    fireEvent.change(screen.getByLabelText("当前密码"), { target: { value: "1234" } });
    fireEvent.change(screen.getByLabelText("新密码（至少 8 位）"), { target: { value: "56781234" } });
    fireEvent.click(screen.getByRole("button", { name: "保存新密码" }));

    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input, init]) =>
      String(input).endsWith("/api/auth/change-password")
      && typeof init?.body === "string"
      && init.body.includes("56781234"),
    )).toBe(true));
  });

  it("opens a recycled task in the normal edit form", async () => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    mockApi({
      id: "account-owner-local",
      role: "owner",
      identifier: "owner@classdesk.test",
      displayName: "本地班长",
    }, false, [{
      id: "assignment-trashed", title: "补交练习", assignedOn: "2026-09-16", kind: "练习",
      note: "延长提交", dueAt: "2099-09-18T10:00:00.000Z", status: "trashed",
      expectedCount: 1, recycleUntil: "2099-09-19T10:00:00.000Z", targetStudentIds: [],
    }]);
    render(<App />);

    fireEvent.click(await screen.findByRole("tab", { name: /回收站 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));

    expect(await screen.findByDisplayValue("补交练习")).not.toBeNull();
    expect(screen.getByRole("button", { name: "保存修改" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "恢复" })).toBeNull();
  });

  it("returns to login after logout", async () => {
    mockApi({
      id: "account-owner-local",
      role: "owner",
      identifier: "owner@classdesk.test",
      displayName: "本地班长",
    });
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "退出登录" }));

    expect(await screen.findByLabelText("学号或邮箱")).not.toBeNull();
  });

  it("keeps the signed-in view when server logout fails", async () => {
    mockApi({
      id: "account-owner-local",
      role: "owner",
      identifier: "owner@classdesk.test",
      displayName: "本地班长",
    }, true);
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "退出登录" }));

    expect((await screen.findByRole("alert")).textContent).toBe("退出失败，请重试");
    expect(screen.getByRole("heading", { name: "任务管理" })).not.toBeNull();
  });
});
