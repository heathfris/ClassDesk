// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import Result from "./Result";
afterEach(cleanup);
it("shows the model answer, statistical basis and missing-data limitations with the actual tables", () => {
  render(<Result actionLabel="查询分析" value={{ summary: "快照应交2份，不能用台账推断文件。", basis: "应交分母取发布快照。", limitations: ["本区间没有考勤记录。"], assignments: [{ code: "A1", date: "2098-10-16", kind: "作业", status: "published", expected: 2, submitted: 0 }], attendance: [], historicalLedger: [] }} />);
  expect(screen.getByText("快照应交2份，不能用台账推断文件。")).toBeDefined();
  expect(screen.getByText("应交分母取发布快照。")).toBeDefined();
  expect(screen.getByRole("list", { name: "数据局限" }).textContent).toContain("本区间没有考勤记录。");
  expect(screen.getByRole("table", { name: "任务提交" })).toBeDefined();
});
