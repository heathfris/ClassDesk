// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import StudentCompletion from "./StudentCompletion";
import type { CompletionAssignment, CompletionData } from "./completionStatistics";

const data: CompletionData = {
  generatedAt: "2026-10-13T04:00:00Z",
  students: [
    { studentId: "s1", name: "学生甲", groupNumber: 1, attendanceOrder: 1, defaultExpected: true },
    { studentId: "s2", name: "学生乙", groupNumber: 2, attendanceOrder: 2, defaultExpected: false },
  ],
  assignments: [
    { id: "h1", status: "trashed", title: "合成作业一", kind: "作业", assignedOn: "2026-10-10", publishedAt: "2026-10-10T01:00:00Z", dueAt: "2026-10-11T09:00:00Z", deletedAt: "2026-10-12T09:00:00Z", targets: [
      { studentId: "s1", name: "学生甲", groupNumber: 3, submittedAt: "2026-10-11T01:00:00Z" },
      { studentId: "s2", name: "学生乙", groupNumber: 2, submittedAt: null },
    ] },
    { id: "t1", status: "published", title: "合成测试一", kind: "测试", assignedOn: "2026-10-12", publishedAt: "2026-10-12T01:00:00Z", dueAt: "2026-10-14T09:00:00Z", deletedAt: null, targets: [
      { studentId: "s1", name: "学生甲", groupNumber: 1, submittedAt: null },
    ] },
  ],
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function mockData(body = data) { vi.stubGlobal("fetch", vi.fn(async () => Response.json(body))); }

describe("StudentCompletion", () => {
  it("includes ledger history in counts, lists and recorded-date trends without inventing timestamps", async () => {
    const history: CompletionAssignment = { id: "ledger-9-7", title: "9.7作业", kind: "作业", source: "ledger", status: "historical", assignedOn: "2026-09-07", publishedAt: null, dueAt: null, deletedAt: null,
      targets: [{ studentId: "s1", name: "学生甲", groupNumber: 1, submittedAt: null, ledgerSubmitted: true }] };
    mockData({ ...data, assignments: [history, ...data.assignments] }); render(<StudentCompletion />);
    const statistics = await screen.findByRole("table", { name: "学生完成统计" });
    expect(within(statistics).getByRole("button", { name: "查看学生甲共计详情" }).textContent).toBe("2/3");
    expect((screen.getByLabelText("日期依据") as HTMLSelectElement).value).toBe("recorded");
    expect(screen.getByRole("button", { name: "2026-09-07：提交人数 1" })).not.toBeNull();
    const results = screen.getByRole("table", { name: "任务提交结果" });
    const rows = within(results).getAllByRole("row").slice(1);
    expect(rows.at(-1)!.textContent).toContain("9.7作业台账历史作业2026-09-07");
    expect(rows.at(-1)!.textContent).toContain("1/1");
    fireEvent.click(screen.getByRole("button", { name: "查看学生甲共计详情" }));
    const details = screen.getByRole("region", { name: "学生甲任务明细" });
    const historyRow = within(details).getAllByRole("row").at(-1)!;
    expect(historyRow.textContent).toContain("台账已交");
    expect(historyRow.textContent).toContain("未记录");
    expect(historyRow.querySelectorAll("td")[4].textContent).toBe("—");
    fireEvent.click(within(details).getByRole("button", { name: "9.7作业" }));
    const roster = screen.getByRole("region", { name: "9.7作业提交名单" });
    expect(within(roster).getByText("已交（1 人）")).not.toBeNull();
    expect(within(roster).getByText("学生甲")).not.toBeNull();
    fireEvent.change(screen.getByLabelText("日期依据"), { target: { value: "submitted" } });
    fireEvent.change(screen.getByLabelText("趋势日期范围"), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText("趋势开始日期"), { target: { value: "2026-09-07" } });
    fireEvent.change(screen.getByLabelText("趋势结束日期"), { target: { value: "2026-09-07" } });
    expect(screen.getByRole("button", { name: "2026-09-07：提交人数 0" })).not.toBeNull();
  });
  it("shows classified counts and drills into a student's historical tasks", async () => {
    mockData(); render(<StudentCompletion />);
    const table = await screen.findByRole("table", { name: "学生完成统计" });
    expect(within(table).getByText("学生甲")).not.toBeNull();
    expect(within(table).queryByText("学生乙")).toBeNull();
    expect(within(table).getByRole("button", { name: "查看学生甲共计详情" }).textContent).toBe("1/2");
    fireEvent.click(within(table).getByRole("button", { name: "查看学生甲共计详情" }));
    const details = screen.getByRole("region", { name: "学生甲任务明细" });
    expect(within(details).getByText("合成作业一")).not.toBeNull();
    expect(within(details).getByText("合成测试一")).not.toBeNull();
    expect(within(details).getByText("未截止待交")).not.toBeNull();
    expect(within(details).getByText("已交")).not.toBeNull();
    expect(within(details).getByText("发布时组别")).not.toBeNull();
    expect(within(details).getByText("3组")).not.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/api/student-completion", expect.objectContaining({ credentials: "same-origin" }));
  });
  it("includes historical responsibility and shows task submitted/missing names", async () => {
    mockData(); render(<StudentCompletion />);
    await screen.findByRole("table", { name: "学生完成统计" });
    fireEvent.click(screen.getByLabelText("包含历史曾应交学生"));
    expect(within(screen.getByRole("table", { name: "学生完成统计" })).getByText("学生乙")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "查看合成作业一提交名单" }));
    const roster = screen.getByRole("region", { name: "合成作业一提交名单" });
    expect(within(roster).getByText("学生甲")).not.toBeNull();
    expect(within(roster).getByText("学生乙")).not.toBeNull();
    expect(within(roster).getByRole("heading", { name: "合成作业一 · 最终结果" })).not.toBeNull();
  });
  it("lists task results and personal details newest first", async () => {
    mockData(); render(<StudentCompletion />);
    const results = await screen.findByRole("table", { name: "任务提交结果" });
    const rows = within(results).getAllByRole("row").slice(1);
    expect(rows.map(row => within(row).getByRole("rowheader").textContent)).toEqual(["合成测试一", "合成作业一历史记录"]);
    fireEvent.click(screen.getByRole("button", { name: "查看学生甲共计详情" }));
    const personal = screen.getByRole("region", { name: "学生甲任务明细" });
    expect(within(personal).getAllByRole("row").slice(1).map(row => row.querySelector("td")!.textContent)).toEqual(["合成测试一", "合成作业一历史记录"]);
  });
  it("switches three charts, selects a day, and offers publish completion rate", async () => {
    mockData(); render(<StudentCompletion />);
    await screen.findByRole("table", { name: "学生完成统计" });
    for (const style of ["柱状图", "面积图", "折线图"]) {
      fireEvent.click(screen.getByRole("button", { name: style }));
      expect(screen.getByRole("group", { name: `每日提交趋势：${style}` })).not.toBeNull();
    }
    fireEvent.click(screen.getByRole("button", { name: "2026-10-11：提交人数 1" }));
    expect(within(screen.getByRole("region", { name: "日期提交明细" })).getByText("学生甲")).not.toBeNull();
    fireEvent.keyDown(screen.getByRole("button", { name: "2026-10-12：提交人数 0" }), { key: "Enter" });
    expect(within(screen.getByRole("region", { name: "日期提交明细" })).getByText("2026-10-12")).not.toBeNull();
    fireEvent.keyDown(screen.getByRole("button", { name: "2026-10-11：提交人数 1" }), { key: " " });
    expect(within(screen.getByRole("region", { name: "日期提交明细" })).getByText("学生甲")).not.toBeNull();
    fireEvent.change(screen.getByLabelText("日期依据"), { target: { value: "published" } });
    fireEvent.change(screen.getByLabelText("图表指标"), { target: { value: "rate" } });
    expect(screen.getByRole("button", { name: "2026-10-10：完成率 100%" })).not.toBeNull();
    fireEvent.change(screen.getByLabelText("日期依据"), { target: { value: "submitted" } });
    expect((screen.getByLabelText("图表指标") as HTMLSelectElement).value).toBe("people");
    expect(screen.getByText(/按最后一次成功提交时间统计/)).not.toBeNull();
  });
  it("filters names and task dates without fetching other modules", async () => {
    mockData(); render(<StudentCompletion />);
    await screen.findByRole("table", { name: "学生完成统计" });
    fireEvent.change(screen.getByLabelText("布置开始日期"), { target: { value: "2026-10-12" } });
    expect(screen.getByRole("button", { name: "查看学生甲共计详情" }).textContent).toBe("0/1");
    fireEvent.change(screen.getByLabelText("搜索姓名"), { target: { value: "无匹配" } });
    expect(screen.getByText("没有符合筛选条件的学生")).not.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("shows no-task counts without claiming full completion", async () => {
    mockData({ ...data, assignments: [] }); render(<StudentCompletion />);
    const table = await screen.findByRole("table", { name: "学生完成统计" });
    expect(within(table).getByRole("button", { name: "查看学生甲共计详情" }).textContent).toBe("0/0");
    expect(screen.getByText("暂无已发布任务记录")).not.toBeNull();
    expect(within(table).getByText("—")).not.toBeNull();
  });
  it("retries a failed request", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ error: "暂时不可用" }, { status: 503 })).mockResolvedValueOnce(Response.json(data)));
    render(<StudentCompletion />);
    expect(await screen.findByRole("alert")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("table", { name: "学生完成统计" })).not.toBeNull();
  });
  it("explains oversized date ranges without rendering hundreds of thousands of days", async () => {
    mockData(); render(<StudentCompletion />);
    await screen.findByRole("table", { name: "学生完成统计" });
    fireEvent.change(screen.getByLabelText("趋势日期范围"), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText("趋势开始日期"), { target: { value: "0001-01-01" } });
    expect(screen.getByText("图表一次最多查看 366 天，请缩小日期范围")).not.toBeNull();
    expect(screen.queryByRole("group", { name: "每日提交趋势：折线图" })).toBeNull();
  });
});
