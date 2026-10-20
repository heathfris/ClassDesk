// Observed tool names only; original provider arguments were not retained.
// Dates and object codes below are synthetic, never a claimed raw GLM response.
export const summaryExportReplay = [
  { name: "plan_summary", args: { from: "2098-10-15", to: "2098-10-17" } },
  { name: "plan_attendance_export", args: { from: "2098-10-15", to: "2098-10-17" } },
];
export const missingRescheduleReplay = [
  { name: "plan_missing", args: { objectCode: "T1" } },
  { name: "plan_reschedule", args: { objectCode: "T1", dueAt: "2098-10-23T12:00:00.000Z" } },
];
