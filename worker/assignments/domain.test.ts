import { describe, expect, it } from "vitest";

import {
  assignmentBucket,
  mergeTargetSnapshots,
  sequenceAfterIdentityEdit,
  updateTargetHistory,
  readAssignmentInput,
  recycleUntil,
} from "./domain";

const validInput = {
  title: "9.14练习",
  assignedOn: "2026-09-14",
  kind: "练习",
  dueAt: "2026-09-14T09:00:00.000Z",
  note: "请提交首页压缩包",
  targetStudentIds: ["student-local-001"],
};

describe("assignment domain rules", () => {
  it("accepts the complete minimal task input", () => {
    expect(readAssignmentInput(validInput)).toEqual(validInput);
  });

  it("accepts 测试 as an assignment kind", () => {
    expect(readAssignmentInput({ ...validInput, kind: "测试" }).kind).toBe("测试");
  });

  it("rejects unsupported task kinds and invalid dates", () => {
    expect(() => readAssignmentInput({ ...validInput, kind: "报告" })).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
    expect(() => readAssignmentInput({ ...validInput, assignedOn: "2026-02-31" })).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
    expect(() => readAssignmentInput({ ...validInput, dueAt: "tomorrow" })).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
  });

  it("requires a nonempty list of unique student IDs", () => {
    expect(() => readAssignmentInput({ ...validInput, targetStudentIds: [] })).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
    expect(() => readAssignmentInput({
      ...validInput,
      targetStudentIds: ["student-local-001", "student-local-001"],
    })).toThrowError(expect.objectContaining({ status: 400 }));
  });

  it("trims the optional note and rejects notes over 500 characters", () => {
    expect(readAssignmentInput({ ...validInput, note: "  完成首页  " }).note).toBe("完成首页");
    expect(() => readAssignmentInput({ ...validInput, note: "字".repeat(501) })).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
  });

  it("trims the task title and rejects empty or oversized titles", () => {
    expect(readAssignmentInput({ ...validInput, title: "  首页视觉练习  " }).title).toBe("首页视觉练习");
    expect(() => readAssignmentInput({ ...validInput, title: "   " })).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
    expect(() => readAssignmentInput({ ...validInput, title: "字".repeat(81) })).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
  });

  it("keeps a recycled task for 36 hours from entering the bin even when archiving is delayed", () => {
    expect(recycleUntil(
      "2026-09-10T08:00:00.000Z",
      "2026-09-14T08:00:00.000Z",
    )).toBe("2026-09-15T20:00:00.000Z");
    expect(recycleUntil(
      "2026-09-14T08:00:00.000Z",
      "2026-09-14T09:00:00.000Z",
    )).toBe("2026-09-15T21:00:00.000Z");
  });

  it("keeps an early manually trashed task for 36 hours from entering the bin", () => {
    expect(recycleUntil(
      "2026-09-15T08:00:00.000Z",
      "2026-09-14T08:00:00.000Z",
    )).toBe("2026-09-15T20:00:00.000Z");
  });

  it("separates pending, recent, and expired tasks at exact boundaries", () => {
    const dueAt = "2026-09-14T08:00:00.000Z";
    expect(assignmentBucket(dueAt, new Date("2026-09-14T07:59:59.000Z"))).toBe("pending");
    expect(assignmentBucket(dueAt, new Date("2026-09-16T07:59:59.000Z"))).toBe("recent");
    expect(assignmentBucket(dueAt, new Date("2026-09-16T08:00:00.000Z"))).toBe("expired");
  });

  it("preserves published snapshots and only snapshots newly added students", () => {
    expect(mergeTargetSnapshots(
      ["existing", "new"],
      [{ id: "existing", name: "发布时姓名", groupNumber: 1, isExpected: true }],
      [{ id: "new", name: "新增学生", groupNumber: 2, isExpected: true }],
    )).toEqual([
      { id: "existing", name: "发布时姓名", groupNumber: 1, isExpected: true },
      { id: "new", name: "新增学生", groupNumber: 2, isExpected: true },
    ]);
  });

  it("retains removed published targets and restores their original snapshot", () => {
    const existing = [
      { id: "kept", name: "原姓名甲", groupNumber: 1, isExpected: true },
      { id: "removed", name: "原姓名乙", groupNumber: 1, isExpected: true },
    ];
    expect(updateTargetHistory(["kept"], existing, [])).toEqual([
      { ...existing[0], isExpected: true },
      { ...existing[1], isExpected: false },
    ]);
    expect(updateTargetHistory(["removed"], existing, [])).toContainEqual({
      id: "removed",
      name: "原姓名乙",
      groupNumber: 1,
      isExpected: true,
    });
  });

  it("keeps the number for deadline edits and resequences date or kind edits", () => {
    expect(sequenceAfterIdentityEdit(2, "2026-09-14", "练习", "2026-09-14", "练习", 8)).toBe(2);
    expect(sequenceAfterIdentityEdit(2, "2026-09-14", "练习", "2026-09-15", "练习", 3)).toBe(4);
    expect(sequenceAfterIdentityEdit(2, "2026-09-14", "练习", "2026-09-14", "作业", 0)).toBe(1);
  });
});
