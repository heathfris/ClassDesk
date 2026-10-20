import { publicationCountKind } from "./query-language";
import { HttpError } from "../http";
import { z } from "zod";
import { workflowKinds, type WorkflowKind, type WorkflowParams } from "./workflow-types";
import type { ModelCall } from "./model";
import { planningSchema } from "./planning-tools";

export class PlanningError extends HttpError {
  constructor(readonly code: string) { super(502, `${code === "request_intent_conflict" || code === "request_parameter_conflict" ? "改期要求存在冲突，请明确是否改期及唯一截止日期和时间" : code === "incomplete_request" ? "规划未覆盖明确的查询和改期要求，请纠正后继续" : "规划校验失败"}（${code}），未执行新增步骤；请纠正需求后继续`); }
}
const reject = (code: string): never => { throw new PlanningError(code); };
export const planningToolName = (name: string) => name === "decline_workflow" || workflowKinds.some(kind => name === `plan_${kind}`) ? name : "unregistered";

// Bounded public request grammar, after privacy projection. A date in context
// alone is never permission to write; negation and conflicting requests win.
function requiresMissingReschedule(request: string, previousKind: WorkflowKind | null) {
  if (!/未交|漏交/.test(request) && previousKind !== "missing_reschedule") return false;
  const actions = [...request.matchAll(/改期|改到|修改(?:截止|期限)(?:时间|日期)?|(?:截止|期限)(?:时间|日期)?(?:提前|延后)|(?:提前|延后)(?:截止|期限)(?:时间|日期)?/g)];
  if (!actions.length) return previousKind === "missing_reschedule" && /^(?:换成|改成)\s*\[T\d+(?:\/T\d+)*\][。\s]*$/.test(request);
  let positive = false, negative = false, end = 0;
  for (const action of actions) {
    const prefix = request.slice(end, action.index);
    if (/(?:不要|不能|不|别|取消)(?:再|去|用|进行|把(?:截止|期限)(?:时间|日期)?)?\s*$/.test(prefix)) negative = true;
    else positive = true;
    end = action.index + action[0].length;
  }
  if (!positive) return false;
  if (negative || /能否|是否/.test(request)) reject("request_intent_conflict");
  const dates = new Set(request.match(/\d{4}-\d{2}-\d{2}|今天|明天|后天|(?:下周|本周|周|星期)[一二三四五六日天]/g));
  const clocks = new Set(request.replace(/[+-]\d{2}:\d{2}/g, "").match(/(?:[01]?\d|2[0-3]):[0-5]\d|(?:晚上|下午|上午|早上)?[\d零一二三四五六七八九十]+点(?:[\d零一二三四五六七八九十]+分|半)?/g));
  if (dates.size > 1 || clocks.size > 1) reject("request_parameter_conflict");
  return true;
}

// This validates proposals only. It never dispatches a model-supplied tool list.
export function normalizeWorkflowPlan(calls: ModelCall[], invalid: boolean, request: string, context: WorkflowParams, objectCodes: string[], previousKind: WorkflowKind | null, parameterVersion?: string): ModelCall {
  if (invalid) reject("invalid_arguments");
  if (!calls.length || calls.length > 2) reject("intent_count");
  const checked = calls.map(call => {
    if (planningToolName(call.name) === "unregistered") reject("unregistered_tool");
    if (call.name === "decline_workflow") {
      if (!z.object({}).strict().safeParse(call.args).success) reject("invalid_arguments");
      return { name: call.name, args: {} as WorkflowParams };
    }
    const parsed = planningSchema(call.name.slice(5) as WorkflowKind, false).safeParse(call.args);
    if (!parsed.success) return reject("invalid_arguments");
    const { parameterVersion: reference, ...params } = parsed.data as WorkflowParams & { parameterVersion?: string };
    if (reference !== undefined && reference !== parameterVersion) reject("local_parameter_conflict");
    for (const key of ["objectCode", "from", "to"] as const) {
      const local = context[key], value = (params as WorkflowParams)[key];
      if (value !== undefined && local !== undefined && value !== local) reject("local_parameter_conflict");
    }
    return { name: call.name, args: params as WorkflowParams };
  });
  const assignmentRequest = /作业|练习|测试|任务|草稿/.test(request);
  const newAssignment = assignmentRequest && /创建|新建|新增/.test(request) && !/(?:不要|不|别|取消)(?:再)?(?:创建|新建|新增)/.test(request);
  const publishAssignment = assignmentRequest && /(?<!已|未)发布/.test(request) && !/(?:不要|不|别|取消)(?:再)?发布/.test(request);
  if (newAssignment || publishAssignment) {
    const expected = newAssignment || !context.objectCode && !/草稿/.test(request) ? "plan_assignment_create" : "plan_assignment_publish";
    if (checked.length !== 1 || checked[0].name !== expected) reject("incomplete_request");
  }
  // New writes have one responsibility each; never combine or infer a commit.
  if (checked.some(c => /plan_assignment_(create|publish)$/.test(c.name))) {
    if (checked.length !== 1) reject("unsupported_combination");
    const create = checked[0].name === "plan_assignment_create";
    if (create ? /(?:不要|不|别|取消)(?:再)?(?:创建|新建|新增)/.test(request) : /(?:不要|不|别|取消)(?:再)?发布/.test(request)) reject("unrequested_write");
    if (!(create ? /创建|新建|新增|发布/.test(request) || previousKind === "assignment_create" : /发布/.test(request) || previousKind === "assignment_publish")) reject("unrequested_write");
    return checked[0];
  }
  if (/查询累计已发布(?:作业|练习|测试|任务)次数/.test(request) && (!publicationCountKind(request) || checked.length !== 1 || checked[0].name !== "plan_summary")) reject("unrequested_intent");
  const required = requiresMissingReschedule(request, previousKind);
  const completingSingle = checked.length === 1 && required;
  if (checked.length === 1 && !required) return checked[0];
  if (completingSingle && !["plan_missing", "plan_reschedule", "plan_missing_reschedule"].includes(checked[0].name)) reject("incomplete_request");
  if (!completingSingle && checked[0].name === checked[1].name) reject("duplicate_intent");
  const names = new Set(checked.map(call => call.name));
  const summary = names.has("plan_summary") && names.has("plan_attendance_export");
  const missing = completingSingle || names.has("plan_missing") && names.has("plan_reschedule");
  if (!summary && !missing) reject("unsupported_combination");
  if (/创建|新增|添加|录入|新建|编辑|停用|恢复|重置|(?<!已|未)发布/.test(request)) reject("extra_write_intent");
  if (summary && (!/总结|分析|汇总|完成情况/.test(request) || !/导出|下载/.test(request) || /(?:不|别|取消)[^，,。；;]*(?:导出|下载)/.test(request))) reject("unrequested_intent");
  const rescheduleIntent = required || /改期|改到|修改截止|(?:截止|期限)(?:时间|日期)?(?:提前|延后)|(?:提前|延后)(?:截止|期限)(?:时间|日期)?/.test(request);
  if (missing && ((!/未交|漏交/.test(request) && previousKind !== "missing_reschedule") || !rescheduleIntent || /(?:不|别|取消)[^，,。；;]*(?:改期|修改|改到|改截止|改期限|提前|延后)/.test(request))) reject("unrequested_write");
  const args: Record<string, unknown> = {};
  for (const call of checked) for (const [key, raw] of Object.entries(call.args)) {
    if (summary ? !["from", "to", "period"].includes(key) : key !== "objectCode") reject("irrelevant_parameter");
    const value = raw;
    if (key === "objectCode" && !objectCodes.includes(String(value))) reject("unknown_object");
    if (args[key] !== undefined && args[key] !== value) reject("parameter_conflict");
    const local = context[key as keyof WorkflowParams];
    if (local !== undefined && local !== value) reject("local_parameter_conflict");
    args[key] = value;
  }
  return { name: summary ? "plan_summary_export" : "plan_missing_reschedule", args };
}
