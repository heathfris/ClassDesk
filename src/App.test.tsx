// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "./App";

type TestAccount = {
  id: string;
  role: "owner" | "teacher" | "student";
  identifier: string;
  displayName: string;
};

function mockApi(initialAccount: TestAccount | null, logoutFails = false) {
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
      return Response.json({ error: "Not found" }, { status: 404 });
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ClassDesk role-aware shell", () => {
  it("shows an accessible login form when signed out", async () => {
    mockApi(null);
    render(<App />);

    expect(await screen.findByLabelText("学号或邮箱")).not.toBeNull();
    expect(screen.getByLabelText("密码")).not.toBeNull();
    expect(screen.getByRole("button", { name: "登录" })).not.toBeNull();
  });

  it("shows the four administrator entry cards to the owner", async () => {
    mockApi({
      id: "account-owner-local",
      role: "owner",
      identifier: "owner@classdesk.test",
      displayName: "本地班长",
    });
    render(<App />);

    expect(await screen.findByText("今日考勤")).not.toBeNull();
    expect(screen.getByText("进行中的任务")).not.toBeNull();
    expect(screen.getByText("快捷布置")).not.toBeNull();
    expect(screen.getByText("最近请假")).not.toBeNull();
  });

  it("shows the student task sections", async () => {
    mockApi({
      id: "account-student-local",
      role: "student",
      identifier: "20230001",
      displayName: "学生甲",
    });
    render(<App />);

    expect(await screen.findByText("待提交")).not.toBeNull();
    expect(screen.getByText("已提交")).not.toBeNull();
    expect(screen.getByText("最近7天内已截止")).not.toBeNull();
    expect(screen.getByText("修改密码")).not.toBeNull();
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
    expect(screen.getByText("今日考勤")).not.toBeNull();
  });
});
