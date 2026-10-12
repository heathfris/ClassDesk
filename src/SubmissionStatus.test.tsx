// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SubmissionStatus from "./SubmissionStatus";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("preview submission overview", () => {
  it("allows switching tasks while denying downloads and ZIP export", async () => {
    const task = (id: string, title: string) => ({ id, title, dueAt: "2099-10-12T09:00:00.000Z", groups: [{ groupNumber: 1, members: [{
      studentId: "preview-student", name: "张**", submittedAt: "2026-10-12T09:00:00.000Z", submissionId: "preview-file",
    }] }] });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ assignments: [task("one", "第一项"), task("two", "第二项")] })));
    render(<SubmissionStatus readOnly />);
    expect(await screen.findByText("张**")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "下载" })).toBeNull();
    expect(screen.queryByRole("button", { name: "导出 ZIP" })).toBeNull();
    fireEvent.change(screen.getByLabelText("选择任务"), { target: { value: "two" } });
    expect(screen.getByLabelText("选择任务")).toHaveProperty("value", "two");
    expect(screen.getByText("已交")).not.toBeNull();
  });
});
