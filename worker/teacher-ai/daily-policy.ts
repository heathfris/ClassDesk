import { z } from "zod";
import { HttpError } from "../http";
import { actions } from "./types";

export const policyVersion = "daily-v1";
export const dailyTools = ["attendance_details", "assignment_missing", "student_completion", "attendance_excel", "ledger_excel"] as const;
export type DailyTool = typeof dailyTools[number];
export const policies = [
  ...dailyTools.map((name) => ({ name, version: "1", access: name.endsWith("_excel") ? "export" : "read", scope: name === "assignment_missing" ? "assignment" : name === "student_completion" ? "student" : "class", confirmation: false })),
  ...actions.filter((name) => name !== "query").map((name) => ({ name, version: "1", access: "write", scope: name.startsWith("student.") ? "student" : "class", confirmation: true })),
];
export function policyFor(name: string) {
  const value = policies.find((item) => item.name === name);
  if (!value) throw new HttpError(403, "未注册的工具或权限声明，已拒绝执行");
  return value;
}
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const dailyParams = z.object({ from: day.optional(), to: day.optional(), period: z.enum(["morning", "afternoon"]).optional(), objectCode: z.string().regex(/^[ST]\d+$/).optional() }).strict();
export type DailyParams = z.infer<typeof dailyParams>;
// Only a human parameter card can explicitly clear a period; the model schema stays unchanged.
export const dailyResolutionParams = dailyParams.extend({ period: z.enum(["morning", "afternoon"]).nullable().optional() });
export type DailyResolutionParams = z.infer<typeof dailyResolutionParams>;
export const turnInput = z.object({ message: z.string().trim().min(1).max(2000), revision: z.number().int().nonnegative() }).strict();
export function parsed<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "参数无效；不能提供工具权限或未注册字段");
  return result.data;
}
