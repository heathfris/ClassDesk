import { HttpError } from "../http";
import { authorize, nowISO, projectInput } from "./security";
import { attendancePeriod, queryRange, shanghaiToday } from "./temporal";
import { dailyParams, parsed, policyFor, type DailyParams, type DailyResolutionParams, type DailyTool } from "./daily-policy";
import { choices, readDaily, references, validRange, type References } from "./daily-data";
import { eventStatement, recordEvent, setScope } from "./daily-audit";
import type { Conversation } from "./daily-routes";

export type Step = { id: string; conversation_id: string; task_id: string; revision: number; tool: DailyTool | null; status: string; params_json: string; result_json: string | null; created_at: string; updated_at: string };
type Context = DailyParams & { tool?: DailyTool };
type Pending = { allowedCodes?: string[]; needs: string[] };
const safeResult = (result: Record<string, unknown>) => Object.fromEntries(Object.entries(result).filter(([key]) => ["from", "to", "period", "objectCode", "people", "sessions", "expected", "submitted", "live", "history", "missingDates"].includes(key)));
async function scopeStep(env: Env, request: Request, step: Step) {
  await authorize(request, env); setScope(request, { taskId: step.task_id, stepId: step.id });
}
export async function stepsJson(env: Env, request: Request, row: Conversation) {
  const { findTask } = await import("./routes");
  const { results } = await env.DB.prepare("SELECT * FROM teacher_ai_daily_steps WHERE conversation_id=? ORDER BY created_at,rowid").bind(row.id).all<Step>();
  const refs: References = JSON.parse(row.references_json), steps = [];
  for (const step of results) {
    const current = await findTask(env, step.task_id, row.owner_id);
    if (step.status === "planning" && current.status === "failed") {
      await env.DB.prepare("UPDATE teacher_ai_daily_steps SET status='failed' WHERE id=? AND status='planning'").bind(step.id).run(); step.status = "failed";
    }
    const params: DailyParams = JSON.parse(step.params_json), pending = JSON.parse(step.result_json ?? "{}") as Pending;
    const task = await env.DB.prepare("SELECT model_calls,tokens,error FROM teacher_ai_tasks WHERE id=?").bind(step.task_id).first<{ model_calls: number; tokens: number; error: string | null }>();
    const card = await env.DB.prepare("SELECT id,status,params_json,expires_at FROM teacher_ai_exports WHERE step_id=?").bind(step.id).first<{ id: string; status: string; params_json: string; expires_at: string }>();
    let result: Record<string, unknown> | undefined;
    if (step.status === "succeeded" && step.tool) {
      try { result = { ...await readDaily(env, request, step.tool, params, refs), originalSummary: JSON.parse(step.result_json ?? "{}"), readAt: nowISO() }; }
      catch (error) {
        if (!(error instanceof HttpError) || error.status !== 404) throw error;
        result = { ...JSON.parse(step.result_json ?? "{}"), detailUnavailable: true, definition: "原对象已不可查询；仅保留当时聚合回执，未重新推断个人详情。" };
      }
    }
    steps.push({ id: step.id, taskId: step.task_id, revision: step.revision, tool: step.tool, status: step.status, params, createdAt: step.created_at, modelCalls: task?.model_calls ?? 0, tokens: task?.tokens ?? 0, error: task?.error,
      ...(step.status === "needs_input" ? { needs: pending.needs, choices: step.tool === "assignment_missing" || step.tool === "student_completion" ? await choices(env.DB, refs, step.tool === "assignment_missing" ? "assignment" : "student", pending.allowedCodes) : [] } : {}),
      ...(result ? { result } : {}),
      ...(card ? { export: { id: card.id, status: card.status, params: JSON.parse(card.params_json), expiresAt: card.expires_at } } : {}),
    });
  }
  return steps;
}
async function completeStep(env: Env, request: Request, row: Conversation, step: Step, params: DailyParams) {
  await scopeStep(env, request, step); policyFor(step.tool!);
  const refs: References = JSON.parse(row.references_json), result = await readDaily(env, request, step.tool!, params, refs);
  await authorize(request, env);
  if (!await env.DB.prepare("SELECT id FROM teacher_ai_conversations WHERE id=? AND revision=?").bind(row.id, step.revision).first()) throw new HttpError(409, "范围已变化，请继续最新步骤");
  // The interrupt resumes with only validated public parameters. No result rows enter a checkpoint.
  const { resumeDailyPlan } = await import("./daily-graph");
  await resumeDailyPlan(env, request, step.task_id, row.owner_id, params);
  const now = nowISO(), context: Context = { ...params, tool: step.tool! };
  const guard = "EXISTS(SELECT 1 FROM teacher_ai_conversations WHERE id=? AND revision=?)";
  const resultStatements = [
    env.DB.prepare(`UPDATE teacher_ai_daily_steps SET status='succeeded',params_json=?,result_json=?,updated_at=? WHERE id=? AND status='planning' AND ${guard} AND EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE id=? AND status='planning' AND lease_until>?)`).bind(JSON.stringify(params), JSON.stringify(safeResult(result)), now, step.id, row.id, step.revision, step.task_id, now),
    env.DB.prepare("UPDATE teacher_ai_tasks SET status='succeeded',params_json=?,result_json=?,lease_until=NULL,updated_at=? WHERE id=? AND EXISTS(SELECT 1 FROM teacher_ai_daily_steps WHERE id=? AND status='succeeded')").bind(JSON.stringify(params), JSON.stringify(safeResult(result)), now, step.task_id, step.id),
    env.DB.prepare("UPDATE teacher_ai_conversations SET context_json=?,updated_at=? WHERE id=? AND revision=? AND EXISTS(SELECT 1 FROM teacher_ai_daily_steps WHERE id=? AND status='succeeded')").bind(JSON.stringify(context), now, row.id, step.revision, step.id),
    eventStatement(env, request, { event: step.tool!.endsWith("_excel") ? "export.prepared" : "query.succeeded", tool: step.tool!, params, revision: step.revision }, { sql: `${guard} AND EXISTS(SELECT 1 FROM teacher_ai_daily_steps WHERE id=? AND status='succeeded')`, args: [row.id, step.revision, step.id] }),
  ];
  if (step.tool!.endsWith("_excel")) resultStatements.push(env.DB.prepare(`INSERT INTO teacher_ai_exports(id,conversation_id,step_id,task_id,revision,tool,params_json,status,created_at,expires_at) SELECT ?,?,?,?,?,?,?,'prepared',?,? WHERE ${guard} AND EXISTS(SELECT 1 FROM teacher_ai_daily_steps WHERE id=? AND status='succeeded')`).bind(crypto.randomUUID(), row.id, step.id, step.task_id, step.revision, step.tool!, JSON.stringify(params), now, new Date(Date.now() + 600000).toISOString(), row.id, step.revision, step.id));
  const changed = await env.DB.batch(resultStatements);
  if (changed[0].meta.changes !== 1) throw new HttpError(409, "步骤已变化，请回查");
}
export async function executeTurn(env: Env, request: Request, row: Conversation, message: string, revision: number) {
  if (revision !== row.revision) throw new HttpError(409, "会话版本已变化，请刷新");
  const projection = await projectInput(message, env.DB);
  if (projection.requiresPrivateForm || projection.privateInputRequired || /\[不可信指令\]/.test(projection.text)) throw new HttpError(400, "这段表述包含未知私密内容，请改用对象选择与日期卡，或分步描述班务");
  const refs = await references(env.DB, JSON.parse(row.references_json));
  const freshRefs = await references(env.DB);
  const convert = (code: string) => Object.keys(refs).find(k => refs[k].kind === freshRefs[code]?.kind && refs[k].id === freshRefs[code]?.id);
  const objects = projection.entities.flatMap(e => { const code = convert(e.code); return code ? [{ code, type: e.type }] : []; });
  const intent = projection.text.replace(/\[(S\d+|T\d+)(?:\/(?:S\d+|T\d+))*\]/g, value => `[${value.slice(1, -1).split("/").map(c => convert(c) ?? c).join("/")}]`);
  const id = crypto.randomUUID(), taskId = crypto.randomUUID(), attempt = crypto.randomUUID(), now = nowISO(), nextRevision = revision + 1;
  const { findTask } = await import("./routes");
  const active = await env.DB.prepare("SELECT id FROM teacher_ai_tasks WHERE owner_id=? AND status IN ('planning','executing')").bind(row.owner_id).all<{ id: string }>();
  for (const task of active.results) await findTask(env, task.id, row.owner_id);
  setScope(request, { taskId, stepId: id, attemptId: attempt });
  try {
    await env.DB.batch([
      // A failed CAS violates the existing nonnegative revision constraint and rolls back the whole batch.
      env.DB.prepare("UPDATE teacher_ai_conversations SET revision=CASE WHEN revision=? THEN revision+1 ELSE -1 END,references_json=?,updated_at=? WHERE id=?").bind(revision, JSON.stringify(refs), now, row.id),
      env.DB.prepare("INSERT INTO teacher_ai_tasks(id,owner_id,status,action,attempt,lease_until,created_at,updated_at) SELECT ?,?,'planning','query',?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE owner_id=? AND status='cancelled' AND lease_until>?)").bind(taskId, row.owner_id, attempt, new Date(Date.now() + 120000).toISOString(), now, now, row.owner_id, now),
      env.DB.prepare("INSERT INTO teacher_ai_daily_steps(id,conversation_id,task_id,revision,status,created_at,updated_at) VALUES (?,?,?,?,'planning',?,?)").bind(id, row.id, taskId, nextRevision, now, now),
      env.DB.prepare("UPDATE teacher_ai_exports SET status='invalidated' WHERE conversation_id=? AND revision<? AND status<>'invalidated'").bind(row.id, nextRevision),
      env.DB.prepare("UPDATE teacher_ai_tasks SET status='cancelled',confirmation_token=NULL,confirmation_digest=NULL,confirmation_expires=NULL WHERE id IN(SELECT task_id FROM teacher_ai_daily_steps WHERE conversation_id=? AND revision<?) AND status IN ('needs_input','awaiting_confirmation')").bind(row.id, nextRevision),
      env.DB.prepare("UPDATE teacher_ai_daily_steps SET status='cancelled',updated_at=? WHERE conversation_id=? AND revision<? AND status='needs_input'").bind(now, row.id, nextRevision),
      eventStatement(env, request, { event: "turn.started", status: "planning", revision: nextRevision }),
      eventStatement(env, request, { event: "context.revised", revision: nextRevision }),
    ]);
  } catch {
    throw new HttpError(409, "会话已变化或本账号已有执行中任务，请先回查");
  }
  row = { ...row, revision: nextRevision, references_json: JSON.stringify(refs) };
  const started = Date.now();
  try {
    const context: Context = JSON.parse(row.context_json);
    const attendanceContext = context.tool === "attendance_details" || context.tool === "attendance_excel";
    const filterOnly = /^(?:(?:只|仅|不(?:要)?|别)?看|排除)(?:全部时段|所有时段|上午|下午)(?:(?:和|与|或|、)(?:上午|下午))?[。？?]?$/.test(intent.trim());
    const inheritExport = /导出|下载/.test(intent) && /这个范围|刚才|那份|这份/.test(intent) && !/台账|考勤/.test(intent);
    const lockedTool: DailyTool | undefined = filterOnly && attendanceContext ? "attendance_details"
      : inheritExport && attendanceContext ? "attendance_excel" : inheritExport && context.tool === "ledger_excel" ? "ledger_excel" : undefined;
    const { startDailyPlan } = await import("./daily-graph");
    const plan = await startDailyPlan(env, request, taskId, row.owner_id, { request: intent, today: shanghaiToday(), context, objects, lockedTool });
    if (!plan) throw new HttpError(502, "模型没有返回有效查询工具");
    policyFor(plan.tool);
    const params: DailyParams = { ...context, ...plan.params }; delete (params as Context).tool;
    // Explicit local dates and filters are authoritative; a model cannot silently change them.
    Object.assign(params, queryRange(intent) ?? (context.from && context.to ? { from: context.from, to: context.to } : {}));
    if (context.period) params.period = context.period; else delete params.period;
    const attendance = plan.tool === "attendance_details" || plan.tool === "attendance_excel";
    const period = attendance ? attendancePeriod(intent) : undefined;
    if (!attendance || period === null || period === "ask") delete params.period;
    else if (period) params.period = period;
    let allowedCodes: string[] | undefined;
    const kind = plan.tool === "assignment_missing" ? "assignment" : plan.tool === "student_completion" ? "student" : undefined;
    if (kind) {
      const mentioned = objects.filter(o => o.type === kind).map(o => o.code);
      if (mentioned.length === 1) params.objectCode = mentioned[0];
      else if (mentioned.length > 1) { delete params.objectCode; allowedCodes = mentioned; }
      else if (!context.objectCode || refs[context.objectCode]?.kind !== kind) delete params.objectCode;
      else params.objectCode = context.objectCode;
    } else delete params.objectCode;
    const needs = [...(kind && !params.objectCode ? ["objectCode"] : []), ...(plan.tool !== "assignment_missing" && (!params.from || !params.to) ? ["from", "to"] : []), ...(period === "ask" ? ["period"] : [])];
    if (params.from && params.to) validRange(params);
    const step: Step = { id, conversation_id: row.id, task_id: taskId, revision: nextRevision, tool: plan.tool, status: needs.length ? "needs_input" : "planning", params_json: JSON.stringify(params), result_json: JSON.stringify({ needs, allowedCodes }), created_at: now, updated_at: now };
    const updated = await env.DB.prepare("UPDATE teacher_ai_daily_steps SET tool=?,status=?,params_json=?,result_json=? WHERE id=? AND status='planning'").bind(plan.tool, step.status, step.params_json, step.result_json, id).run();
    if (updated.meta.changes !== 1) throw new HttpError(409, "步骤已取消");
    if (needs.length) {
      await env.DB.batch([
        env.DB.prepare("UPDATE teacher_ai_tasks SET status='needs_input',lease_until=NULL,params_json=?,missing_json=? WHERE id=? AND status='planning'").bind(step.params_json, JSON.stringify(needs), taskId),
        eventStatement(env, request, { event: "parameters.requested", status: "needs_input", tool: plan.tool, params, revision: nextRevision }),
      ]);
    } else await completeStep(env, request, row, step, params);
  } catch (error) {
    const current = await env.DB.prepare("SELECT status FROM teacher_ai_tasks WHERE id=?").bind(taskId).first<{ status: string }>();
    if (current?.status !== "succeeded") await env.DB.batch([
      env.DB.prepare("UPDATE teacher_ai_tasks SET status='failed',error=?,lease_until=NULL WHERE id=? AND status='planning'").bind(error instanceof HttpError ? error.message : "查询失败，未记录原始响应；请回查", taskId),
      env.DB.prepare("UPDATE teacher_ai_daily_steps SET status='failed' WHERE id=? AND status='planning'").bind(id),
      eventStatement(env, request, { event: "tool.failed", status: "failed", errorCode: error instanceof HttpError ? `http_${error.status}` : "execution_failure" }),
    ]);
  } finally {
    await env.DB.prepare("UPDATE teacher_ai_tasks SET active_ms=active_ms+?,lease_until=CASE WHEN status='cancelled' THEN NULL ELSE lease_until END WHERE id=?").bind(Date.now() - started, taskId).run();
  }
}
export async function resolveStep(env: Env, request: Request, row: Conversation, id: string, revision: number, input: DailyResolutionParams) {
  if (revision !== row.revision) throw new HttpError(409, "旧补参卡已失效");
  const step = await env.DB.prepare("SELECT * FROM teacher_ai_daily_steps WHERE id=? AND conversation_id=? AND revision=?").bind(id, row.id, revision).first<Step>();
  if (!step) throw new HttpError(404, "步骤不存在");
  await scopeStep(env, request, step);
  if (step.status !== "needs_input") throw new HttpError(409, "步骤已执行或失效，请回查");
  const pending = JSON.parse(step.result_json ?? "{}") as Pending;
  if (pending.needs.includes("period") && !Object.hasOwn(input, "period")) throw new HttpError(400, "请选择上午、下午或全部时段");
  const merged = { ...JSON.parse(step.params_json), ...input }; if (merged.period === null) delete merged.period;
  const params = parsed(dailyParams, merged);
  if (pending.allowedCodes?.length && (!params.objectCode || !pending.allowedCodes.includes(params.objectCode))) throw new HttpError(400, "请选择本轮候选对象");
  const task = await env.DB.prepare("SELECT active_ms,status FROM teacher_ai_tasks WHERE id=?").bind(step.task_id).first<{ active_ms: number; status: string }>();
  if (!task || task.status !== "needs_input" || task.active_ms >= 120000) throw new HttpError(409, "任务已变化或达到执行上限，请重新分步查询");
  const attempt = crypto.randomUUID(), started = Date.now(); setScope(request, { attemptId: attempt });
  // Both claims share one transaction. NOT NULL/CHECK constraints close a lost CAS.
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE teacher_ai_tasks SET status=CASE WHEN status='needs_input' THEN 'planning' ELSE NULL END,attempt=?,lease_until=? WHERE id=?").bind(attempt, new Date(started + 120000 - task.active_ms).toISOString(), step.task_id),
      env.DB.prepare("UPDATE teacher_ai_daily_steps SET status=CASE WHEN status='needs_input' THEN 'planning' ELSE NULL END WHERE id=?").bind(id),
      eventStatement(env, request, { event: "parameters.accepted", status: "planning", tool: step.tool!, params, revision }),
    ]);
  } catch { throw new HttpError(409, "补参已被处理或已有执行中任务，请回查"); }
  try { await completeStep(env, request, row, { ...step, status: "planning" }, params); }
  catch (error) {
    await env.DB.batch([
      env.DB.prepare("UPDATE teacher_ai_daily_steps SET status='needs_input' WHERE id=? AND status='planning'").bind(id),
      env.DB.prepare("UPDATE teacher_ai_tasks SET status='needs_input',lease_until=NULL WHERE id=? AND status='planning' AND attempt=?").bind(step.task_id, attempt),
      eventStatement(env, request, { event: "parameters.failed", status: "needs_input", tool: step.tool!, errorCode: error instanceof HttpError ? `http_${error.status}` : "execution_failure" }),
    ]);
    throw error;
  } finally {
    await env.DB.prepare("UPDATE teacher_ai_tasks SET active_ms=active_ms+?,lease_until=CASE WHEN status='cancelled' THEN NULL ELSE lease_until END WHERE id=? AND attempt=?").bind(Date.now() - started, step.task_id, attempt).run();
  }
}
export async function cancelStep(env: Env, request: Request, row: Conversation, id: string) {
  const step = await env.DB.prepare("SELECT * FROM teacher_ai_daily_steps WHERE id=? AND conversation_id=?").bind(id, row.id).first<Step>();
  if (!step) throw new HttpError(404, "步骤不存在"); await scopeStep(env, request, step);
  if (["succeeded", "cancelled", "failed"].includes(step.status)) return;
  await env.DB.batch([
    env.DB.prepare("UPDATE teacher_ai_daily_steps SET status='cancelled' WHERE id=? AND status IN ('planning','needs_input')").bind(id),
    env.DB.prepare("UPDATE teacher_ai_tasks SET status='cancelled' WHERE id=? AND status IN ('planning','needs_input')").bind(step.task_id),
    eventStatement(env, request, { event: "step.cancelled", status: "cancelled", tool: step.tool ?? undefined, revision: step.revision }, { sql: "changes()=1", args: [] }),
  ]);
  await recordEvent(env, request, { event: "context.restored", resumeFrom: "cancel.completed_steps_retained" });
}
