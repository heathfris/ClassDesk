import { describe, expect, it } from "vitest";

import {
  beijingDay,
  buildBlockMarks,
  defaultLedgerSettings,
  isLedgerEligible,
  ledgerDateLabel,
  ledgerFilename,
  readLedgerSettings,
  renderLedgerHeader,
  resolveMark,
  type LedgerStudent,
  type LedgerSubmissionFact,
} from "./domain";

const students: LedgerStudent[] = [
  { studentId: "s1", name: "学生甲", attendanceOrder: 1, ledgerBlankFrom: null },
  { studentId: "s2", name: "学生乙", attendanceOrder: 2, ledgerBlankFrom: "2026-09-15" },
  { studentId: "s3", name: "学生丙", attendanceOrder: 3, ledgerBlankFrom: null },
];

describe("completion ledger domain", () => {
  it("labels a ledger date without leading zeros", () => {
    expect(ledgerDateLabel("2026-09-07")).toBe("9月7");
    expect(ledgerDateLabel("2026-09-18")).toBe("9月18");
  });

  it("marks a submitted student and leaves missing students blank", () => {
    const facts: LedgerSubmissionFact[] = [
      { studentId: "s1", assignedOn: "2026-09-14", kind: "练习" },
    ];
    expect(resolveMark("2026-09-14", "练习", students[0], facts)).toBe("submitted");
    expect(resolveMark("2026-09-14", "练习", students[2], facts)).toBeNull();
  });

  it("ignores a submission from the other kind on the same day", () => {
    const facts: LedgerSubmissionFact[] = [
      { studentId: "s1", assignedOn: "2026-09-14", kind: "作业" },
    ];
    expect(resolveMark("2026-09-14", "练习", students[0], facts)).toBeNull();
    expect(resolveMark("2026-09-14", "作业", students[0], facts)).toBe("submitted");
  });

  it("writes null instead of a tick from the blank date onward", () => {
    const facts: LedgerSubmissionFact[] = [
      { studentId: "s2", assignedOn: "2026-09-15", kind: "练习" },
    ];
    expect(resolveMark("2026-09-15", "练习", students[1], facts)).toBe("null");
    expect(resolveMark("2026-09-18", "作业", students[1], facts)).toBe("null");
  });

  it("still ticks the blank student before the blank date", () => {
    const facts: LedgerSubmissionFact[] = [
      { studentId: "s2", assignedOn: "2026-09-14", kind: "练习" },
    ];
    expect(resolveMark("2026-09-14", "练习", students[1], facts)).toBe("submitted");
  });

  it("builds marks only for students with a non-empty value", () => {
    const facts: LedgerSubmissionFact[] = [
      { studentId: "s1", assignedOn: "2026-09-15", kind: "练习" },
    ];
    expect(buildBlockMarks(students, facts, "2026-09-15", "练习")).toEqual({
      s1: "submitted",
      s2: "null",
    });
  });

  it("renders the header template with configured values", () => {
    const header = renderLedgerHeader({
      template: "{className} 班 教员：{teacher} 班主任： {headTeacher}",
      values: { className: "23 数媒春", timeRange: "08：00-18：00", teacher: "张老师", headTeacher: "李老师" },
    });
    expect(header).toBe("23 数媒春 班 教员：张老师 班主任： 李老师");
  });

  it("keeps unknown placeholders untouched", () => {
    const header = renderLedgerHeader({
      template: "A {missing} B",
      values: { className: "x", timeRange: "x", teacher: "x", headTeacher: "x" },
    });
    expect(header).toBe("A {missing} B");
  });

  it("rejects an invalid settings payload", () => {
    expect(() => readLedgerSettings([])).toThrow();
    expect(() => readLedgerSettings({ template: "" })).toThrow();
    expect(() => readLedgerSettings({ values: { className: 4 } })).toThrow();
  });

  it("fills missing settings fields with defaults", () => {
    const settings = readLedgerSettings({ values: { teacher: "张老师" } });
    expect(settings.template).toBe(defaultLedgerSettings().template);
    expect(settings.values.teacher).toBe("张老师");
    expect(settings.values.className).toBe("23 数媒春");
  });

  it("names the export after the class", () => {
    expect(ledgerFilename("23 数媒春")).toBe("23 数媒春-学术指标作业完成率.xlsx");
  });

  it("reads the due instant in Beijing time", () => {
    expect(beijingDay("2026-09-18T10:00:00.000Z")).toBe("2026-09-18");
    expect(beijingDay("2026-09-18T16:00:00.000Z")).toBe("2026-09-19");
  });

  it("excludes a task whose due date is before its assigned date", () => {
    expect(isLedgerEligible("2026-09-20", "2026-09-18T10:00:00.000Z")).toBe(false);
  });

  it("keeps a task due on or after its assigned date", () => {
    expect(isLedgerEligible("2026-09-18", "2026-09-18T10:00:00.000Z")).toBe(true);
    expect(isLedgerEligible("2026-09-18", "2026-09-18T16:00:00.000Z")).toBe(true);
    expect(isLedgerEligible("2026-09-15", "2026-09-18T10:00:00.000Z")).toBe(true);
  });
});
