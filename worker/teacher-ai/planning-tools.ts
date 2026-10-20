import { z } from "zod";
import { workflowParams, type WorkflowKind } from "./workflow-types";

export const planningVersion = z.string().regex(/^[a-f0-9]{64}$/).optional();

// Model-facing contracts. Workflow storage and human resolution cards retain
// their existing domain schema; that schema is not a model tool declaration.
export function planningSchema(kind: WorkflowKind, page: boolean) {
  if (kind === "assignment_create") return z.object({}).strict();
  if (kind === "assignment_publish") return workflowParams.pick({ objectCode: true }).strict();
  if (["summary", "summary_export", "attendance_export"].includes(kind)) {
    return workflowParams.pick({ from: true, to: true, period: true }).extend({
      period: page ? z.enum(["morning", "afternoon"]).nullable().optional() : workflowParams.shape.period,
    }).strict();
  }
  const assignment = workflowParams.pick({ objectCode: true });
  const selection = page ? { objectSelection: z.enum(["bound", "ask"]).optional() } : {};
  return kind === "missing"
    ? assignment.extend(selection).strict()
    : assignment.extend({ ...selection, parameterVersion: planningVersion }).strict();
}

export function planningDescription(kind: WorkflowKind) {
  if (kind === "assignment_create") return "创建任务草稿（含发布新任务前的草稿阶段）。参数必须为空；标题、日期、类型、备注、应交名单由本人的私密卡片填写，先确认创建草稿，再另行确认发布。不支持定时开放。";
  if (kind === "assignment_publish") return "发布已有草稿，只引用服务端已确定的草稿代号；不是创建新任务，不得传标题、日期、名单。发布仍须本人确认。没有已存在草稿的发布新任务请求应先创建草稿。";
  if (["summary", "summary_export", "attendance_export"].includes(kind)) return `选择${kind}；只引用已确定的查询日期范围和时段，不接受作业或改期字段；缺失范围留给补参。`;
  if (kind === "missing") return "查询指定作业未交名单，只引用作业代号；不接收截止时间、日期范围或时段。";
  return `选择${kind}；${kind === "missing_reschedule" ? "先查询同一作业未交，再" : "仅"}提出改期意图。只引用context的作业代号与parameterVersion；省略表示本次固定引用，缺参由本人补卡。不接收日期、查询范围或时段，不执行修改。`;
}
