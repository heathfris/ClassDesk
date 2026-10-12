// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import CompletionLedger from "./CompletionLedger";
import { buildLedgerWorkbook } from "./ledgerExcel";

vi.mock("./ledgerExcel", () => ({
  buildLedgerWorkbook: vi.fn(async () => new ArrayBuffer(8)),
}));

function mockLedger(overrides: Record<string, unknown> = {}) {
  const body = {
    header: "23 数媒春 班 教员：张老师 班主任： 李老师",
    settings: {
      template: "{className} 班 教员：{teacher} 班主任： {headTeacher}",
      values: { className: "23 数媒春", timeRange: "08：00-18：00", teacher: "张老师", headTeacher: "李老师" },
    },
    filename: "23 数媒春-学术指标作业完成率.xlsx",
    columns: [
      { studentId: "s1", name: "学生甲", attendanceOrder: 1 },
      { studentId: "s2", name: "学生乙", attendanceOrder: 2 },
    ],
    blocks: [{
      ledgerOn: "2026-09-15",
      marks: {
        练习: { s1: "submitted", s2: "null" },
        作业: {},
      },
    }],
    ...overrides,
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
  return body;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CompletionLedger", () => {
  it("shows preview ledger records without settings or export controls", async () => {
    mockLedger({ columns: [{ studentId: "s1", name: "张**", attendanceOrder: 1 }] });
    render(<CompletionLedger readOnly />);
    expect(await screen.findByText("张**")).not.toBeNull();
    expect(screen.getByText("√")).not.toBeNull();
    for (const label of ["表头设置", "导出 Excel", "保存表头"]) expect(screen.queryByRole("button", { name: label })).toBeNull();
  });
  it("renders the header, student columns, and both kinds of marks", async () => {
    mockLedger();
    render(<CompletionLedger />);

    expect(await screen.findByText("23 数媒春 班 教员：张老师 班主任： 李老师")).not.toBeNull();
    expect(screen.getByText("学生甲")).not.toBeNull();
    expect(screen.getByText("学生乙")).not.toBeNull();
    expect(screen.getByText("9月15")).not.toBeNull();
    expect(screen.getAllByText("课堂练习").length).toBe(1);
    expect(screen.getByText("√")).not.toBeNull();
    expect(screen.getByText("null")).not.toBeNull();
    expect(screen.getByText("总计")).not.toBeNull();
    expect(screen.getByText("完成率")).not.toBeNull();
  });

  it("shows an empty state before any task has expired", async () => {
    mockLedger({ columns: [], blocks: [] });
    render(<CompletionLedger />);

    expect(await screen.findByText("暂无台账记录")).not.toBeNull();
  });

  it("saves the header settings", async () => {
    const body = mockLedger();
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/api/completion-ledger/settings") && init?.method === "PUT") {
        return Response.json({
          settings: {
            template: "{className} 班 教员：{teacher} 班主任： {headTeacher}",
            values: { className: "23 数媒春", timeRange: "08：00-18：00", teacher: "王老师", headTeacher: "李老师" },
          },
          header: "23 数媒春 班 教员：王老师 班主任： 李老师",
        });
      }
      return Response.json(body);
    });
    render(<CompletionLedger />);

    fireEvent.click(await screen.findByRole("button", { name: "表头设置" }));
    fireEvent.change(screen.getByLabelText("教员"), { target: { value: "王老师" } });
    fireEvent.click(screen.getByRole("button", { name: "保存表头" }));

    await waitFor(() => expect(screen.getByText("表头已保存")).not.toBeNull());
    expect(screen.getByText("23 数媒春 班 教员：王老师 班主任： 李老师")).not.toBeNull();
  });

  it("records the export and triggers a download with the template filename", async () => {
    mockLedger();
    const createObjectURL = vi.fn(() => "blob:ledger");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    const click = vi.fn();
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      const element = originalCreateElement(tag) as HTMLElement & { click: () => void };
      if (tag === "a") element.click = click;
      return element;
    }) as unknown as typeof document.createElement);
    render(<CompletionLedger />);

    fireEvent.click(await screen.findByRole("button", { name: "导出 Excel" }));

    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) =>
      String(input).endsWith("/api/completion-ledger/export"),
    )).toBe(true));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(vi.mocked(buildLedgerWorkbook)).toHaveBeenCalledWith(expect.objectContaining({
      fileName: "23 数媒春-学术指标作业完成率.xlsx",
      columns: [{ studentId: "s1", name: "学生甲", attendanceOrder: 1 }, { studentId: "s2", name: "学生乙", attendanceOrder: 2 }],
    }));
  });
});
