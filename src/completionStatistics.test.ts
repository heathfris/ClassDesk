import { describe, expect, it } from "vitest";
import { buildStudentSummaries, buildCompletionTrend, selectCompletionStudents, type CompletionAssignment, type CompletionData } from "./completionStatistics";

const data: CompletionData = {
  generatedAt: "2026-10-13T04:00:00.000Z",
  students: [
    { studentId: "s1", name: "学生甲", groupNumber: 1, attendanceOrder: 1, defaultExpected: true },
    { studentId: "s2", name: "学生乙", groupNumber: 2, attendanceOrder: 2, defaultExpected: false },
    { studentId: "s3", name: "学生丙", groupNumber: 1, attendanceOrder: 3, defaultExpected: true },
  ],
  assignments: [
    { id: "h1", status: "trashed", title: "作业一", kind: "作业", assignedOn: "2026-10-10", publishedAt: "2026-10-10T01:00:00Z", dueAt: "2026-10-11T09:00:00Z", deletedAt: "2026-10-12T01:00:00Z", targets: [
      { studentId: "s1", name: "学生甲", groupNumber: 1, submittedAt: "2026-10-10T16:30:00Z" },
      { studentId: "s2", name: "学生乙", groupNumber: 2, submittedAt: null },
    ] },
    { id: "h2", status: "published", title: "作业二", kind: "作业", assignedOn: "2026-10-10", publishedAt: "2026-10-10T02:00:00Z", dueAt: "2026-10-11T09:00:00Z", deletedAt: null, targets: [
      { studentId: "s1", name: "学生甲", groupNumber: 1, submittedAt: "2026-10-11T01:00:00Z" },
    ] },
    { id: "t1", status: "published", title: "测试一", kind: "测试", assignedOn: "2026-10-11", publishedAt: "2026-10-11T01:00:00Z", dueAt: "2026-10-14T09:00:00Z", deletedAt: null, targets: [
      { studentId: "s1", name: "学生甲", groupNumber: 1, submittedAt: null },
    ] },
  ],
};

describe("student completion summaries", () => {
  it("counts individual task obligations including same-day tasks and cleaned history", () => {
    const summaries = buildStudentSummaries(data.assignments, data.students, data.generatedAt);
    expect(summaries[0]).toMatchObject({
      studentId: "s1", 作业: { submitted: 2, expected: 2 }, 测试: { submitted: 0, expected: 1 },
      total: { submitted: 2, expected: 3 }, overdue: 0, pending: 1,
    });
    expect(summaries[1]).toMatchObject({ total: { submitted: 0, expected: 1 }, overdue: 1, pending: 0 });
    expect(summaries[2]).toMatchObject({ total: { submitted: 0, expected: 0 }, rate: null });
  });
  it("uses current expectation only for visibility, not historical obligations", () => {
    expect(selectCompletionStudents(data, false).map((s) => s.studentId)).toEqual(["s1", "s3"]);
    expect(selectCompletionStudents(data, true).map((s) => s.studentId)).toEqual(["s1", "s2", "s3"]);
    const historical = buildStudentSummaries(data.assignments, selectCompletionStudents(data, true), data.generatedAt);
    expect(historical.find((s) => s.studentId === "s2")?.total.expected).toBe(1);
  });
  it("does not count early trashed or deleted tasks as still submittable", () => {
    for (const patch of [{ status: "trashed" as const }, { deletedAt: data.generatedAt }]) {
      const tasks = [{ ...data.assignments[2], ...patch }];
      expect(buildStudentSummaries(tasks, data.students, data.generatedAt)[0]).toMatchObject({
        total: { expected: 1, submitted: 0 }, pending: 0, overdue: 1,
      });
    }
  });
});

describe("completion date trends", () => {
  it("counts ledger marks while keeping unknown submission dates out of actual-time trends", () => {
    const history: CompletionAssignment = { id: "history", title: "9.7作业", kind: "作业", source: "ledger", status: "historical", assignedOn: "2026-09-07", publishedAt: null, dueAt: null, deletedAt: null, targets: [
      { studentId: "s1", name: "学生甲", groupNumber: 1, submittedAt: null, ledgerSubmitted: true },
      { studentId: "s2", name: "学生乙", groupNumber: 2, submittedAt: null, ledgerSubmitted: false },
    ] };
    const rows = buildStudentSummaries([history], data.students, data.generatedAt);
    expect(rows[0]).toMatchObject({ total: { submitted: 1, expected: 1 }, pending: 0, overdue: 0 });
    expect(rows[1]).toMatchObject({ total: { submitted: 0, expected: 1 }, pending: 0, overdue: 1 });
    const days = buildCompletionTrend([history, { ...history, id: "practice", kind: "练习" }], data.students, "recorded", "2026-09-07", "2026-09-07");
    expect(days[0]).toMatchObject({ submitted: 2, expected: 4, rate: .5 });
    expect(days[0].people).toEqual([{ studentId: "s1", name: "学生甲" }]);
    for (const axis of ["submitted", "published"] as const) {
      expect(buildCompletionTrend([history], data.students, axis, "2026-09-07", "2026-09-07")[0]).toMatchObject({ submitted: 0, expected: 0 });
    }
  });
  it("uses Beijing last-submission date, deduplicates people and fills zero days", () => {
    const days = buildCompletionTrend(data.assignments, data.students, "submitted", "2026-10-10", "2026-10-12");
    expect(days.map((d) => [d.date, d.people.length, d.submitted])).toEqual([
      ["2026-10-10", 0, 0], ["2026-10-11", 1, 2], ["2026-10-12", 0, 0],
    ]);
    expect(days[1].entries.map((e) => e.assignmentId)).toEqual(["h1", "h2"]);
  });
  it("uses publish date and sums per-task denominators rather than distinct students", () => {
    const days = buildCompletionTrend(data.assignments, data.students, "published", "2026-10-10", "2026-10-12");
    expect(days[0]).toMatchObject({ submitted: 2, expected: 3, rate: 2 / 3 });
    expect(days[0].people).toHaveLength(1);
    expect(days[1]).toMatchObject({ submitted: 0, expected: 1, rate: 0 });
    expect(days[2].rate).toBeNull();
  });
  it("keeps group/type selection consistent for people, copies and denominators", () => {
    const days = buildCompletionTrend(data.assignments.filter((a) => a.kind === "作业"), [data.students[1]], "published", "2026-10-10", "2026-10-10");
    expect(days[0]).toMatchObject({ submitted: 0, expected: 1, people: [], rate: 0 });
  });
  it("moves the distribution to the final submission date without adding a completed task", () => {
    const updated = [{ ...data.assignments[0], targets: [{ ...data.assignments[0].targets[0], submittedAt: "2026-10-12T01:00:00Z" }] }];
    const days = buildCompletionTrend(updated, data.students, "submitted", "2026-10-11", "2026-10-12");
    expect(days.map((d) => d.submitted)).toEqual([0, 1]);
    expect(buildStudentSummaries(updated, data.students, data.generatedAt)[0].total).toEqual({ submitted: 1, expected: 1 });
  });
  it("returns no points for invalid or reversed date ranges", () => {
    expect(buildCompletionTrend([], [], "submitted", "2026-10-13", "2026-10-12")).toEqual([]);
    expect(buildCompletionTrend([], [], "submitted", "", "2026-10-12")).toEqual([]);
    expect(buildCompletionTrend([], [], "submitted", "2026-02-30", "2026-03-01")).toEqual([]);
    expect(buildCompletionTrend([], [], "submitted", "0001-01-01", "2026-10-13").length).toBe(0);
  });
});
