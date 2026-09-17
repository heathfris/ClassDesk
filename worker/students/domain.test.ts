import { describe, expect, it } from "vitest";

import { readStudentInput } from "./domain";

const validInput = {
  name: "学生甲",
  studentNumber: "20230001",
  gender: "female",
  groupNumber: 1,
  isGroupLeader: false,
  defaultAssignmentExpected: false,
  examPreparation: false,
  nonSubmissionReason: "exam_preparation",
  attendanceOrder: 1,
};

describe("student management input", () => {
  it("normalizes exam-preparation exemption as an exam-preparation student", () => {
    expect(readStudentInput(validInput)).toMatchObject({
      defaultAssignmentExpected: false,
      examPreparation: true,
      nonSubmissionReason: "exam_preparation",
    });
  });

  it("allows the other two exemption reasons", () => {
    expect(readStudentInput({ ...validInput, nonSubmissionReason: "long_term_leave" }).nonSubmissionReason).toBe("long_term_leave");
    expect(readStudentInput({ ...validInput, nonSubmissionReason: "other" }).nonSubmissionReason).toBe("other");
  });

  it("rejects a missing reason for a student who is not expected to submit", () => {
    expect(() => readStudentInput({ ...validInput, nonSubmissionReason: null })).toThrow("默认不应交时必须填写免交原因");
  });

  it("rejects an exemption reason for a student who is expected to submit", () => {
    expect(() => readStudentInput({ ...validInput, defaultAssignmentExpected: true })).toThrow("默认应交时不能填写免交原因");
  });

  it("rejects invalid group numbers and attendance orders", () => {
    expect(() => readStudentInput({ ...validInput, groupNumber: 7 })).toThrow("组别必须在 1 到 6 之间");
    expect(() => readStudentInput({ ...validInput, attendanceOrder: 0 })).toThrow("考勤排列序号必须是正整数");
  });

  it("validates every boolean field even when the reason implies exam preparation", () => {
    expect(() => readStudentInput({ ...validInput, examPreparation: "yes" })).toThrow("学生资料格式无效");
  });

  it("requires a student number with at least four digits", () => {
    expect(() => readStudentInput({ ...validInput, studentNumber: "123" })).toThrow("学号至少需要 4 位数字");
  });
});
