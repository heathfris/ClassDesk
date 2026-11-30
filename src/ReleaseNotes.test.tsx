// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ReleaseNotes from "./ReleaseNotes";
import { version } from "../package.json";

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.setAttribute("open", ""); } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.removeAttribute("open"); } });
});
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

it("shows a new release as unread without sharing the read state between accounts", () => {
  localStorage.setItem("classdesk:release-notes:student-a", "0.3.6");
  const view = render(<ReleaseNotes accountId="student-a" />);
  expect(screen.getByRole("status", { name: "有未读更新公告" })).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "更新公告" }));
  const [latest, previous] = screen.getAllByRole("article");
  expect(latest.textContent).toMatch(/^v0\.3\.7\s*2026-11-30\s*解决了已知的问题$/);
  expect(previous.textContent).toContain("v0.3.6");
  expect(screen.getByText("新增学生完成详情")).not.toBeNull();
  expect(screen.getByText("班长和教师可查看学生的作业、练习、测试及共计完成情况，展开任务明细与提交名单。")).not.toBeNull();
  expect(screen.getByText("支持折线图、柱状图和面积图，按人数、份数或完成率查看趋势。")).not.toBeNull();
  expect(screen.getByText("新增考勤码签到")).not.toBeNull();
  expect(screen.getByText("管理员创建考勤时，可选择地理位置签到或考勤码签到。")).not.toBeNull();
  expect(screen.getByText("系统自动生成两位考勤码，学生输入正确码即可签到，无需定位。")).not.toBeNull();
  expect(screen.getByText("优化签到定位")).not.toBeNull();
  expect(localStorage.getItem("classdesk:release-notes:student-a")).toBe(version);
  view.unmount();
  render(<ReleaseNotes accountId="student-b" />);
  expect(screen.getByRole("status", { name: "有未读更新公告" })).not.toBeNull();
});

it("closes with Escape and the backdrop and restores page scrolling", () => {
  render(<ReleaseNotes accountId="student" />);
  const button = screen.getByRole("button", { name: "更新公告" });
  button.focus();
  fireEvent.click(button);
  expect(document.body.style.overflow).toBe("hidden");
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { bubbles: false, cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.body.style.overflow).toBe("");
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  fireEvent.click(screen.getByRole("dialog"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("can read and dismiss announcements when browser storage is blocked", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
  render(<ReleaseNotes accountId="student" />);
  fireEvent.click(screen.getByRole("button", { name: "更新公告" }));
  expect(screen.getByRole("dialog", { name: "更新公告" })).not.toBeNull();
  expect(screen.queryByRole("status", { name: "有未读更新公告" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "关闭更新公告" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
