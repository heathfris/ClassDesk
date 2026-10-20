import { publicationCountKind, unboundedPublicationCount } from "./query-language";
import { z } from "zod";
import { HttpError, readJsonObject } from "../http";
import { authorize, nowISO, projectInput } from "./security";
import { references, type References } from "./daily-data";
import { eventStatement, recordEvent, scopeFor, setScope } from "./daily-audit";
import { parsed } from "./daily-policy";
import { attendancePeriod, queryRange } from "./temporal";
import { workflowDue, workflowInstant } from "./workflow-time";
import { resolutionParams, type Workflow, type WorkflowParams } from "./workflow-types";
import { confirm, findTask } from "./routes";
import { loadWorkflow, workflowAccess, workflowView } from "./workflow-services";
import { runWorkflowGraph } from "./workflow-graph";
import { pageContext, pageParameters, syntheticCopilot, syntheticCopilotText } from "./copilot";
import { assignmentForm, createdDraft } from "./workflow-assignment";
import { splitParams, taskParams, validatePlan } from "./business";

const revision = z.number().int().nonnegative();
const message = z.string().trim().min(1).max(2000);
const reply = (plan: unknown, status = 200) => Response.json({ plan }, { status, headers: { "Cache-Control": "private, no-store" } });
const hasCommit = (env: Env, id: string) => env.DB.prepare("SELECT task_id FROM teacher_ai_commits WHERE task_id=?").bind(id).first();
function invalidate(env: Env, id: string) {
  return env.DB.prepare("UPDATE teacher_ai_exports SET status='invalidated' WHERE task_id IN(SELECT artifact_task_id FROM teacher_ai_workflow_steps WHERE workflow_id=?) AND status NOT IN('invalidated','expired')").bind(id);
}
async function interpret(env: Env, raw: string, refs: References, previous: WorkflowParams = {}, copilot = false) {
  const synthetic = copilot && await syntheticCopilot(env);
  const input = synthetic ? { text: await syntheticCopilotText(env, raw, refs), privateInputRequired: false, requiresPrivateForm: false } : await projectInput(raw, env.DB);
  if (input.privateInputRequired || input.requiresPrivateForm || !input.text) throw new HttpError(400, "这段表述包含未知私密内容，请改用对象选择与日期卡，或分步描述班务");
  const fresh = await references(env.DB), map = new Map(Object.entries(fresh).map(([code, ref]) => [code, Object.keys(refs).find(k => refs[k].kind === ref.kind && refs[k].id === ref.id)!]));
  const text = synthetic ? input.text : input.text.replace(/\[([ST]\d+(?:\/[ST]\d+)*)\]/g, (_, codes: string) => `[${codes.split("/").map(code => map.get(code) ?? code).join("/")}]`);
  const params = { ...previous }, candidates = [...new Set([...text.matchAll(/\[(T\d+(?:\/T\d+)*)\]/g)].flatMap(m => m[1].split("/")))];
  if (candidates.length === 1) params.objectCode = candidates[0];
  if (candidates.length > 1) delete params.objectCode;
  // A deadline is a separate parameter: never use it to change a query range.
  if ((!copilot || !params.objectCode) && (!/截止|改期|改到/.test(text) || /考勤|总结|完成情况/.test(text))) Object.assign(params, queryRange(text) ?? {});
  if (publicationCountKind(text)) {
    delete params.period; delete params.objectCode; delete params.dueAt;
    if (unboundedPublicationCount(text)) { delete params.from; delete params.to; }
  }
  const conflictingDates = new Set(text.match(/\d{4}-\d{2}-\d{2}|今天|明天|后天|(?:下周|本周|周|星期)[一二三四五六日天]/g)).size > 1;
  const dueAt = copilot && conflictingDates ? undefined : workflowDue(text);
  const deadlineUnresolved = !dueAt && /(?:[01]?\d|2[0-3]):[0-5]\d|[\d零一二三四五六七八九十]+点/.test(text);
  if (dueAt) params.dueAt = dueAt;
  else if (copilot || deadlineUnresolved || /截止|改期|改到/.test(text)) delete params.dueAt;
  const period = attendancePeriod(text);
  if (period === null || period === "ask") delete params.period;
  else if (period) params.period = period;
  return { text, params, needs: period === "ask" ? ["period"] : [], deadlineUnresolved };
}
function checkBudget(task: { model_calls: number; active_ms: number }) {
  if (task.model_calls >= 8 || task.active_ms >= 120000) throw new HttpError(409, "本任务达到执行上限，请分步创建新任务");
}
async function cancel(env: Env, request: Request, w: Workflow, expected: number) {
  const { task } = await workflowAccess(env, request, w.id);
  if (await hasCommit(env, w.id) || ["executing", "uncertain", "succeeded"].includes(task.status)) throw new HttpError(409, "请先回查；已完成的操作不能取消或撤销");
  if (task.revision !== expected) throw new HttpError(409, "计划已变化，请刷新");
  const results = await env.DB.batch([
    env.DB.prepare("UPDATE teacher_ai_tasks SET status='cancelled',revision=revision+1,confirmation_token=NULL,confirmation_digest=NULL,confirmation_expires=NULL,lease_until=CASE WHEN status='planning' THEN lease_until ELSE NULL END WHERE id=? AND revision=? AND status NOT IN('executing','succeeded','uncertain')").bind(w.id, expected),
    invalidate(env, w.id), eventStatement(env, request, { event: "workflow.cancelled", status: "cancelled" }),
  ]);
  if (results[0].meta.changes !== 1) throw new HttpError(409, "计划已变化，请刷新");
}
export async function handleWorkflowRoute(request: Request, env: Env, owner: { id: string }) {
  if (!await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='teacher_ai_workflows'").first()) throw new HttpError(503, "教师办事入口尚未应用本地迁移0021");
  const path = new URL(request.url).pathname.slice("/api/teacher-ai/workflows".length);
  if (path === "" && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT id FROM teacher_ai_workflows WHERE owner_id=? AND session_id=? ORDER BY created_at DESC,rowid DESC LIMIT 50").bind(owner.id, scopeFor(request).sessionId!).all<{ id: string }>();
    return Response.json({ plans: await Promise.all(rows.results.map(r => workflowView(env, request, r.id))) }, { headers: { "Cache-Control": "private, no-store" } });
  }
  if (path === "" && request.method === "POST") {
    const body = parsed(z.object({ message, contextRef: z.string().optional(), draftFrom: z.string().optional() }).strict(), await readJsonObject(request));
    if (body.draftFrom && body.contextRef) throw new HttpError(400, "发布草稿不能同时换绑页面");
    const draft = body.draftFrom ? await createdDraft(env, request, body.draftFrom) : undefined;
    if (draft && draft.status !== "draft") throw new HttpError(409, "该草稿已发布或状态改变，请在任务管理回查");
    const page = body.contextRef ? await pageContext(env, request, body.contextRef) : undefined;
    const refs = await references(env.DB), input = await interpret(env, body.message, refs, page ? pageParameters(page, refs) : {}, !!page), id = crypto.randomUUID(), now = nowISO();
    if (draft) input.params.objectCode = Object.keys(refs).find(code => refs[code].kind === "assignment" && refs[code].id === draft.id);
    const active = await env.DB.prepare("SELECT id FROM teacher_ai_tasks WHERE owner_id=? AND status IN('planning','executing')").bind(owner.id).all<{ id: string }>();
    for (const row of active.results) await findTask(env, row.id, owner.id);
    setScope(request, { taskId: id });
    try { await env.DB.batch([
      env.DB.prepare("INSERT INTO teacher_ai_tasks(id,owner_id,status,lease_until,attempt,created_at,updated_at) SELECT ?,?,'planning',?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE owner_id=? AND status='cancelled' AND lease_until>?)").bind(id, owner.id, new Date(Date.now() + 120000).toISOString(), crypto.randomUUID(), now, now, owner.id, now),
      env.DB.prepare(`INSERT INTO teacher_ai_workflows(id,owner_id,session_id,graph_thread_id,request_safe,params_json,refs_json,needs_json,created_at,updated_at${page ? ",copilot_context_id" : ""}) VALUES (?,?,?,?,?,?,?,?,?,?${page ? ",?" : ""})`).bind(id, owner.id, scopeFor(request).sessionId!, id, input.text, JSON.stringify(input.params), JSON.stringify(refs), JSON.stringify(input.needs), now, now, ...(page ? [page.id] : [])),
      ...(body.draftFrom ? [env.DB.prepare("INSERT INTO teacher_ai_workflow_steps(id,workflow_id,generation,ordinal,tool,label,status,cache_key,params_json,result_json,artifact_task_id,created_at,updated_at) VALUES (?,?,0,5,'draft_origin','草稿创建回执','succeeded','draft-origin','{}','{}',?,?,?)").bind(crypto.randomUUID(), id, body.draftFrom, now, now)] : []),
      eventStatement(env, request, { event: "workflow.created", status: "planning", params: input.params }),
    ]); } catch { throw new HttpError(409, "本账号已有执行中任务，请先回查"); }
    await runWorkflowGraph(env, request, await loadWorkflow(env, id), "start");
    return reply(await workflowView(env, request, id), 201);
  }
  const match = path.match(/^\/([^/]+)(?:\/(continue|confirm|cancel|resume))?$/);
  if (!match) throw new HttpError(404, "办事入口地址无效");
  const { w, task } = await workflowAccess(env, request, match[1]);
  if (!match[2] && request.method === "GET") {
    await recordEvent(env, request, { event: "workflow.restored", status: task.status, receiptId: await hasCommit(env, w.id) ? w.id : undefined });
    return reply(await workflowView(env, request, w.id));
  }
  if (request.method !== "POST") throw new HttpError(405, "请求方法无效");
  if (match[2] === "confirm") {
    const body = parsed(z.object({ revision, token: z.string(), digest: z.string() }).strict(), await readJsonObject(request));
    if (w.copilot_context_id && !await hasCommit(env, w.id)) await pageContext(env, request, w.copilot_context_id);
    const final = await confirm(env, request, task, body);
    if (final.status !== "succeeded") throw new HttpError(409, "执行失败，业务与审计未提交；请回查后恢复未完成步骤");
    if (await hasCommit(env, w.id)) await runWorkflowGraph(env, request, w, "confirmed");
    return reply(await workflowView(env, request, w.id));
  }
  if (match[2] === "cancel") {
    const body = parsed(z.object({ revision }).strict(), await readJsonObject(request)); await cancel(env, request, w, body.revision);
    return reply(await workflowView(env, request, w.id));
  }
  const isContinue = match[2] === "continue";
  const raw = await readJsonObject(request);
  const body = isContinue ? parsed(z.object({ revision, message: message.optional(), params: resolutionParams.optional(), form: assignmentForm.optional(), contextRef: z.string().optional() }).strict().refine(b => [b.message, b.params, b.form].filter(Boolean).length === 1), raw) : { ...parsed(z.object({ revision }).strict(), raw), message: undefined, params: undefined, form: undefined, contextRef: undefined };
  if (task.revision !== body.revision) throw new HttpError(409, "计划已变化，请刷新后补充");
  if (await hasCommit(env, w.id)) { if (!isContinue) return reply(await workflowView(env, request, w.id)); throw new HttpError(409, "已执行的步骤不能修改或撤销，请新建需求"); }
  if (!isContinue && task.status === "succeeded") return reply(await workflowView(env, request, w.id));
  if (["planning", "executing", "cancelled"].includes(task.status)) throw new HttpError(409, "计划正在执行或已经取消，请回查");
  if (!isContinue && task.status === "needs_input") return reply(await workflowView(env, request, w.id));
  let params: WorkflowParams = JSON.parse(w.params_json), text = w.request_safe, needs: string[] = JSON.parse(w.needs_json);
  const contextId = body.contextRef ?? w.copilot_context_id;
  const page = contextId ? await pageContext(env, request, contextId) : undefined;
  if (body.contextRef && page) {
    // Only an explicit reference changes the bound page. Never carry a prior
    // object's deadline or range across a rebind.
    params = pageParameters(page, JSON.parse(w.refs_json));
    needs = [];
    if (!body.message) text = page.page === "assignment" ? "查询作业未交名单" : "查询考勤";
  }
  const oldNeeds = [...needs]; let pureParameters = false;
  let privateForm: ReturnType<typeof splitParams> | undefined;
  if (body.form) {
    if (w.kind !== "assignment_create" || body.contextRef) throw new HttpError(400, "此流程不接收草稿私密表单");
    const current = await taskParams(env.DB, task);
    const values = { ...current, ...body.form };
    if (values.dueAt && !workflowInstant(String(values.dueAt))) throw new HttpError(400, "请填写明确日期、时间和时区");
    if (values.dueAt) { values.dueAt = workflowInstant(String(values.dueAt))!; params.dueAt = String(values.dueAt); }
    const valid = await validatePlan(env.DB, "assignment.create", values);
    privateForm = splitParams(valid.params);
    pureParameters = task.status === "needs_input";
  }
  if ("message" in body && body.message) {
    const input = await interpret(env, body.message, JSON.parse(w.refs_json), params, !!contextId);
    if (/^(?:算了[，,。\s]*)?(?:不要改了|取消|算了)[。\s]*$/.test(input.text)) { await cancel(env, request, w, task.revision); return reply(await workflowView(env, request, w.id)); }
    text = input.text; params = input.params; needs = input.needs;
    if (w.kind === "assignment_create" && input.deadlineUnresolved) {
      const values = await taskParams(env.DB, task); delete values.dueAt;
      privateForm = splitParams(values);
    }
  }
  if ("params" in body && body.params) {
    const values = body.params;
    if (values.objectCode && JSON.parse(w.refs_json)[values.objectCode]?.kind !== "assignment") throw new HttpError(400, "请选择已有任务");
    if (values.dueAt && !workflowInstant(values.dueAt)) throw new HttpError(400, "请填写明确日期、时间和时区");
    params = { ...params, ...values, ...(values.dueAt ? { dueAt: workflowInstant(values.dueAt)! } : {}) } as WorkflowParams;
    if (values.period === null) delete params.period;
    needs = needs.filter(key => !(key in values));
    pureParameters = !body.contextRef && task.status === "needs_input" && Object.keys(values).every(key => oldNeeds.includes(key));
  }
  checkBudget(task);
  const retry = !isContinue && task.status === "failed" && !task.confirmation_token;
  const reuse = pureParameters || retry, thread = reuse ? w.graph_thread_id : crypto.randomUUID(), generation = w.generation + (reuse ? 0 : 1), now = nowISO(), nonce = crypto.randomUUID();
  await authorize(request, env);
  try {
    // The CHECK gate rolls back invalidation and graph creation if another request won.
    const updates = await env.DB.batch([
      env.DB.prepare("UPDATE teacher_ai_tasks SET status='planning',revision=revision+1,confirmation_token=NULL,confirmation_digest=NULL,confirmation_expires=NULL,error=NULL,attempt=?,lease_until=?,updated_at=? WHERE id=? AND revision=? AND status=? AND NOT EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE owner_id=? AND status='cancelled' AND lease_until>?)").bind(nonce, new Date(Date.now() + 120000 - task.active_ms).toISOString(), now, w.id, task.revision, task.status, owner.id, now),
      env.DB.prepare("INSERT INTO teacher_ai_transaction_gate(nonce,ok) VALUES (?,(SELECT count(*) FROM teacher_ai_tasks WHERE id=? AND attempt=?))").bind(nonce, w.id, nonce),
      ...(!reuse ? [env.DB.prepare("INSERT INTO teacher_ai_tasks(id,owner_id,status,action,created_at,updated_at) VALUES (?,?,'succeeded','query',?,?)").bind(thread, owner.id, now, now)] : []),
      env.DB.prepare("UPDATE teacher_ai_workflows SET generation=?,graph_thread_id=?,request_safe=?,params_json=?,needs_json=?,updated_at=? WHERE id=?").bind(generation, thread, text, JSON.stringify(params), JSON.stringify(needs), now, w.id),
      ...(privateForm ? [
        env.DB.prepare("UPDATE teacher_ai_tasks SET params_json=? WHERE id=?").bind(JSON.stringify(privateForm.safe), w.id),
        env.DB.prepare("INSERT INTO teacher_ai_forms(task_id,owner_id,form_json) VALUES (?,?,?) ON CONFLICT(task_id) DO UPDATE SET form_json=excluded.form_json").bind(w.id, owner.id, JSON.stringify(privateForm.private)),
      ] : []),
      ...(contextId ? [env.DB.prepare(`UPDATE teacher_ai_workflows SET copilot_context_id=?${body.contextRef ? ",kind=NULL" : ""} WHERE id=?`).bind(contextId, w.id)] : []),
      invalidate(env, w.id),
      eventStatement(env, request, { event: isContinue ? "workflow.corrected" : "workflow.resumed", status: "planning", params, revision: task.revision + 1 }),
      env.DB.prepare("DELETE FROM teacher_ai_transaction_gate WHERE nonce=?").bind(nonce),
    ]);
    if (updates[0].meta.changes !== 1) throw new HttpError(409, "计划已变化，请回查");
  } catch { throw new HttpError(409, "本账号已有执行中任务或计划已变化，请回查"); }
  await runWorkflowGraph(env, request, await loadWorkflow(env, w.id), pureParameters ? "parameters" : retry ? "retry" : "start");
  return reply(await workflowView(env, request, w.id));
}
