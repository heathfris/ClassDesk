// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import StudentManagement from "./StudentManagement";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("student management", () => {
  it("keeps preview roster filters while hiding account mutations", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ students: [{
      id: "preview-student", name: "张**", studentNumber: "2099******", groupNumber: 1,
      isActive: true, isGroupLeader: false, defaultAssignmentExpected: true,
    }] })));
    render(<StudentManagement readOnly />);
    expect(await screen.findByText("张**")).not.toBeNull();
    expect(screen.getByText("2099******")).not.toBeNull();
    expect(screen.getByLabelText("组别筛选")).not.toBeNull();
    for (const label of ["保存学生", "编辑", "重置密码", "停用", "启用"]) expect(screen.queryByRole("button", { name: label })).toBeNull();
    expect(screen.queryByLabelText("姓名")).toBeNull();
    fireEvent.change(screen.getByLabelText("组别筛选"), { target: { value: "2" } });
    expect(screen.queryByText("张**")).toBeNull();
  });
  it("filters the teacher-visible roster by group", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ students: [{
      id: "student-1", name: "学生甲", studentNumber: "20230001", gender: "female", groupNumber: 1,
      isGroupLeader: true, defaultAssignmentExpected: true, examPreparation: false,
      nonSubmissionReason: null, attendanceOrder: 1, isActive: true,
    }, {
      id: "student-2", name: "学生乙", studentNumber: "20230002", gender: "male", groupNumber: 2,
      isGroupLeader: false, defaultAssignmentExpected: false, examPreparation: false,
      nonSubmissionReason: "long_term_leave", attendanceOrder: 2, isActive: true,
    }] })));
    render(<StudentManagement />);

    expect(await screen.findByText("学生甲")).not.toBeNull();
    fireEvent.change(screen.getByLabelText("组别筛选"), { target: { value: "2" } });
    expect(screen.queryByText("学生甲")).toBeNull();
    expect(screen.getByText("学生乙")).not.toBeNull();
  });

  it("requires an exemption reason before saving a non-submitting student", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ students: [] })));
    render(<StudentManagement />);
    await screen.findByText("学生管理");

    fireEvent.change(screen.getByLabelText("姓名"), { target: { value: "学生甲" } });
    fireEvent.change(screen.getByLabelText("学号"), { target: { value: "20230001" } });
    fireEvent.change(screen.getByLabelText("默认是否应交"), { target: { value: "no" } });
    fireEvent.click(screen.getByRole("button", { name: "保存学生" }));

    expect((await screen.findByRole("alert")).textContent).toContain("默认不应交时必须填写免交原因");
  });
});
