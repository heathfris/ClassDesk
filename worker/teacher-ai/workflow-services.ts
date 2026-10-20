import { readPublicationCount } from "./publication-count";
import { publicationCountKind, unboundedPublicationCount } from "./query-language";
import { HttpError } from "../http";
import { authorize, digest, nowISO } from "./security";
import { eventStatement, scopeFor, setScope } from "./daily-audit";
import { attendanceData, choices, readDaily, type References } from "./daily-data";
import { queryRecords, type QueryReport } from "./business";
import { findTask, prepare, serializeTask } from "./routes";
import { pageContext } from "./copilot";
import type { Workflow, WorkflowParams, WorkflowStep } from "./workflow-types";
import { assignmentCard, assignmentKind, createdDraft } from "./workflow-assignment";

export async function loadWorkflow(env: Env, id: string) {
  const row = await env.DB.prepare("SELECT * FROM teacher_ai_workflows WHERE id=?").bind(id).first<Workflow>();
  if (!row) throw new HttpError(404, "办事计划不存在"); return row;
}
export async function workflowAccess(env: Env, request: Request, id: string, active = false) {
  const owner = await authorize(request, env), w = await loadWorkflow(env, id);
  if (owner.id !== w.owner_id || scopeFor(request).sessionId !== w.session_id) throw new HttpError(403, "办事计划绑定的账号或登录已改变");
  const task = await findTask(env, id, owner.id); setScope(request, { taskId: id });
  if (active && (task.status !== "planning" || !task.lease_until || task.lease_until <= nowISO())) throw new HttpError(409, "计划已暂停、取消或执行时间已到，请回查");
  return { w, task };
}
export async function workflowStep<T>(env: Env, request: Request, w: Workflow, ordinal: number, tool: string, label: string, params: Record<string, unknown>, work: () => Promise<T>, cache = true): Promise<T> {
  await workflowAccess(env, request, w.id);
  const key = await digest({ tool, params });
  const current = await env.DB.prepare("SELECT * FROM teacher_ai_workflow_steps WHERE workflow_id=? AND generation=? AND ordinal=?").bind(w.id, w.generation, ordinal).first<WorkflowStep>();
  if (cache && current?.status === "succeeded" && current.cache_key === key) return JSON.parse(current.result_json!);
  const previous = cache ? await env.DB.prepare("SELECT * FROM teacher_ai_workflow_steps WHERE workflow_id=? AND cache_key=? AND status='succeeded' ORDER BY generation DESC LIMIT 1").bind(w.id, key).first<WorkflowStep>() : null;
  const id = current?.id ?? crypto.randomUUID(), now = nowISO(); setScope(request, { stepId: id, taskId: w.id });
  await env.DB.prepare(`INSERT INTO teacher_ai_workflow_steps(id,workflow_id,generation,ordinal,tool,label,status,cache_key,params_json,created_at,updated_at) VALUES (?,?,?,?,?,?,'running',?,?,?,?)
    ON CONFLICT(workflow_id,generation,ordinal) DO UPDATE SET status='running',cache_key=excluded.cache_key,params_json=excluded.params_json,updated_at=excluded.updated_at`)
    .bind(id, w.id, w.generation, ordinal, tool, label, key, JSON.stringify(params), now, now).run();
  try {
    const value = previous ? JSON.parse(previous.result_json!) as T : await work();
    await authorize(request, env);
    const live = await loadWorkflow(env, w.id), task = await findTask(env, w.id, w.owner_id);
    if (live.generation !== w.generation || task.status === "cancelled") throw new HttpError(409, "计划已更改或取消");
    await env.DB.batch([
      env.DB.prepare("UPDATE teacher_ai_workflow_steps SET status='succeeded',result_json=?,updated_at=? WHERE id=?").bind(JSON.stringify(value), nowISO(), id),
      eventStatement(env, request, { event: previous ? "workflow.step.restored" : "workflow.step.succeeded", tool, params, resumeFrom: previous?.id }),
    ]); return value;
  } catch (error) {
    await env.DB.batch([
      env.DB.prepare("UPDATE teacher_ai_workflow_steps SET status='failed',updated_at=? WHERE id=?").bind(nowISO(), id),
      eventStatement(env, request, { event: "workflow.step.failed", status: "failed", tool, errorCode: error instanceof HttpError ? `http_${error.status}` : "step_failure" }),
    ]); throw error;
  }
}
export async function workflowFacts(env: Env, request: Request, w: Workflow, p: WorkflowParams): Promise<QueryReport> {
  await workflowAccess(env, request, w.id, true);
  const countKind = publicationCountKind(w.request_safe);
  if (countKind) return readPublicationCount(env.DB, countKind, p, unboundedPublicationCount(w.request_safe));
  const result = await queryRecords(env.DB, p);
  if (p.period) {
    result.attendance = result.attendance.filter(row => row.period === p.period);
    if (!result.attendance.length && !result.missingData.includes("区间没有考勤记录")) result.missingData.push("区间没有所选时段考勤记录");
  }
  return result;
}
export async function workflowMissing(env: Env, request: Request, w: Workflow, p: WorkflowParams) {
  await workflowAccess(env, request, w.id, true);
  const result = await readDaily(env, request, "assignment_missing", { objectCode: p.objectCode }, JSON.parse(w.refs_json));
  return { objectCode: p.objectCode, expected: result.expected, submitted: result.submitted, from: result.from, to: result.to };
}
export async function workflowPrepare(env: Env, request: Request, w: Workflow, p: WorkflowParams) {
  const { task } = await workflowAccess(env, request, w.id, true), refs: References = JSON.parse(w.refs_json);
  if (!p.objectCode || refs[p.objectCode]?.kind !== "assignment" || !p.dueAt) throw new HttpError(400, "请明确任务和截止时间");
  await prepare(env, request, task, "assignment.reschedule", { assignmentId: refs[p.objectCode].id, dueAt: p.dueAt }, undefined, false);
  return { prepared: true, objectCode: p.objectCode, dueAt: p.dueAt };
}
export async function workflowExport(env: Env, request: Request, w: Workflow, p: WorkflowParams) {
  await workflowAccess(env, request, w.id, true);
  const data = await attendanceData(env.DB, p), now = nowISO();
  const taskId = crypto.randomUUID(), conversationId = crypto.randomUUID(), stepId = crypto.randomUUID(), exportId = crypto.randomUUID(), nonce = crypto.randomUUID();
  await authorize(request, env);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO teacher_ai_transaction_gate(nonce,ok) VALUES (?,(SELECT count(*) FROM teacher_ai_workflows w JOIN teacher_ai_tasks t ON t.id=w.id JOIN sessions s ON s.id=w.session_id JOIN accounts a ON a.id=w.owner_id WHERE w.id=? AND w.generation=? AND w.owner_id=? AND w.session_id=? AND t.status='planning' AND t.lease_until>? AND s.revoked_at IS NULL AND s.expires_at>? AND a.role='owner' AND a.is_active=1))`).bind(nonce, w.id, w.generation, env.TEACHER_AI_OWNER_ID!, scopeFor(request).sessionId!, nowISO(), nowISO()),
    env.DB.prepare("INSERT INTO teacher_ai_tasks(id,owner_id,status,action,params_json,created_at,updated_at) VALUES (?,?,'succeeded','query',?,?,?)").bind(taskId, w.owner_id, JSON.stringify(p), now, now),
    env.DB.prepare("INSERT INTO teacher_ai_conversations(id,owner_id,session_id,context_json,references_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").bind(conversationId, w.owner_id, w.session_id, JSON.stringify(p), w.refs_json, now, now),
    env.DB.prepare("INSERT INTO teacher_ai_daily_steps(id,conversation_id,task_id,revision,tool,status,params_json,result_json,created_at,updated_at) VALUES (?,?,?,0,'attendance_excel','succeeded',?,?,?,?)").bind(stepId, conversationId, taskId, JSON.stringify(p), JSON.stringify({ people: data.students?.length ?? 0, sessions: data.sessions.length }), now, now),
    env.DB.prepare("INSERT INTO teacher_ai_exports(id,conversation_id,step_id,task_id,revision,tool,params_json,status,created_at,expires_at) VALUES (?,?,?,?,0,'attendance_excel',?,'prepared',?,?)").bind(exportId, conversationId, stepId, taskId, JSON.stringify(p), now, new Date(Date.now() + 600000).toISOString()),
    env.DB.prepare("UPDATE teacher_ai_workflow_steps SET export_id=?,artifact_task_id=? WHERE workflow_id=? AND generation=? AND ordinal=3").bind(exportId, taskId, w.id, w.generation),
    eventStatement(env, request, { event: "workflow.export.prepared", tool: "attendance_excel", params: p }),
    env.DB.prepare("DELETE FROM teacher_ai_transaction_gate WHERE nonce=?").bind(nonce),
  ]);
  return { exportId, artifactTaskId: taskId, sessions: data.sessions.length };
}
export async function workflowView(env: Env, request: Request, id: string) {
  const { w, task } = await workflowAccess(env, request, id), p: WorkflowParams = JSON.parse(w.params_json);
  const rows = (await env.DB.prepare("SELECT * FROM teacher_ai_workflow_steps WHERE workflow_id=? AND generation=? ORDER BY ordinal").bind(id, w.generation).all<WorkflowStep>()).results;
  const summaryRow = [...rows].reverse().find(r => r.tool === "analyze" && r.status === "succeeded") ?? rows.find(r => r.tool === "query_records" && r.status === "succeeded");
  const missingRow = rows.find(r => r.tool === "assignment_missing" && r.status === "succeeded");
  let missing: Record<string, unknown> | undefined;
  if (missingRow) {
    try { missing = await readDaily(env, request, "assignment_missing", JSON.parse(missingRow.params_json), JSON.parse(w.refs_json)); }
    catch (error) { if (!(error instanceof HttpError) || error.status !== 404) throw error; missing = { ...JSON.parse(missingRow.result_json!), title: "原任务明细暂不可用", rows: [], detailUnavailable: true }; }
  }
  const exported = rows.find(r => r.export_id);
  const card = exported ? await env.DB.prepare("SELECT id,status,params_json,expires_at FROM teacher_ai_exports WHERE id=?").bind(exported.export_id).first<{ id: string; status: string; params_json: string; expires_at: string }>() : null;
  const refs: References = JSON.parse(w.refs_json);
  const allChoices = w.kind === "assignment_publish" ? (await env.DB.prepare("SELECT id,title AS label,assigned_on AS date FROM assignments WHERE status='draft' AND deleted_at IS NULL ORDER BY assigned_on DESC,id").all<{ id: string; label: string; date: string }>()).results.flatMap(row => {
    const code = Object.keys(refs).find(code => refs[code].kind === "assignment" && refs[code].id === row.id); return code ? [{ code, label: row.label, date: row.date }] : [];
  }) : await choices(env.DB, refs, "assignment");
  const mentioned = [...w.request_safe.matchAll(/\[(T\d+(?:\/T\d+)*)\]/g)].flatMap(match => match[1].split("/"));
  const serialized = await serializeTask(env, task);
  const events = (await env.DB.prepare(`SELECT id,event,status,tool,occurred_at,task_id,step_id,receipt_id,business_audit_id,params_json FROM teacher_ai_events WHERE actor_id=? AND (task_id=? OR task_id IN(SELECT artifact_task_id FROM teacher_ai_workflow_steps WHERE workflow_id=?)) ORDER BY occurred_at DESC,rowid DESC LIMIT 40`).bind(w.owner_id, id, id).all()).results;
  // Only previously admitted public requests, scoped by workflowAccess above.
  const turns = (await env.DB.prepare("SELECT generation,params_json FROM teacher_ai_workflow_steps WHERE workflow_id=? AND ordinal=0 ORDER BY generation DESC LIMIT 40").bind(id).all<{ generation: number; params_json: string }>()).results.reverse();
  const messages = turns.map(turn => ({ generation: turn.generation, text: String(JSON.parse(turn.params_json).request) }));
  if (!messages.length) messages.push({ generation: w.generation, text: w.request_safe });
  const origin = await env.DB.prepare("SELECT artifact_task_id AS workflow_id FROM teacher_ai_workflow_steps WHERE tool='draft_origin' AND workflow_id=? AND generation=0").bind(id).first<{ workflow_id: string }>();
  if (origin) {
    const parent = await workflowAccess(env, request, origin.workflow_id);
    messages.unshift({ generation: -1, text: parent.w.request_safe });
  }
  const declined = task.result_json && JSON.parse(task.result_json).outcome === "declined" || task.status === "cancelled" && rows.some(row => row.tool === "plan" && row.result_json && JSON.parse(row.result_json).kind === "declined");
  let draft, draftUnavailable = false;
  if (w.kind === "assignment_create" && task.status === "succeeded") {
    try { draft = await createdDraft(env, request, id); }
    catch (error) { if (!(error instanceof HttpError) || error.status !== 409) throw error; draftUnavailable = true; }
  }
  const privateCard = w.kind === "assignment_create" ? await assignmentCard(env, id, w.owner_id) : undefined;
  if (privateCard) {
    if (p.dueAt) privateCard.values.dueAt = p.dueAt;
    const kinds = new Set(w.request_safe.match(/作业|练习|测试/g));
    if (!privateCard.values.kind && kinds.size === 1) privateCard.values.kind = [...kinds][0];
  }
  const publishing = w.kind === "assignment_publish" ? await env.DB.prepare("SELECT title,assigned_on AS assignedOn,kind,due_at AS dueAt,status,(SELECT count(*) FROM assignment_targets WHERE assignment_id=a.id AND is_expected=1) AS targetCount FROM assignments a WHERE id=? AND deleted_at IS NULL").bind(p.objectCode && refs[p.objectCode]?.id || "").first<Record<string, unknown>>() : undefined;
  let assignmentConfirmation = serialized.confirmation;
  if (assignmentConfirmation && assignmentKind(w.kind)) {
    const data = privateCard?.values ?? publishing;
    if (data) assignmentConfirmation = { ...assignmentConfirmation, summary: `${w.kind === "assignment_create" ? "创建草稿" : "发布草稿"}：${data.title} · ${data.kind} · 布置日期 ${data.assignedOn} · 截止（北京时间）${new Date(Date.parse(String(data.dueAt)) + 8 * 3600000).toISOString().slice(0, 16).replace("T", " ")} · 应交 ${Array.isArray(data.targetStudentIds) ? data.targetStudentIds.length : data.targetCount} 人`, impact: `${assignmentConfirmation.impact}${w.kind === "assignment_publish" ? "发布后所选学生可见并可提交，保留本任务应交及组别快照；不会自动发消息。" : ""}` };
  }
  const context = w.copilot_context_id ? await pageContext(env, request, w.copilot_context_id, false) : undefined;
  const actualChoice = p.objectCode ? allChoices.find(choice => choice.code === p.objectCode) : undefined;
  const actualLabel = context?.page === "assignment" ? actualChoice ? `${actualChoice.label}${actualChoice.date ? ` · ${actualChoice.date}` : ""}` : "作业 · 待选择任务" : `考勤 · ${p.from ?? "待补充"} 至 ${p.to ?? "待补充"} · ${p.period === "morning" ? "上午" : p.period === "afternoon" ? "下午" : "全部时段"}`;
  return { messages, id, revision: task.revision, status: task.status, kind: w.kind, params: p, needs: JSON.parse(w.needs_json),
    ...(context ? { context: { ...context, label: actualLabel } } : {}),
    choices: allChoices.filter(c => !mentioned.length || mentioned.includes(c.code)),
    steps: rows.map(row => ({ id: row.id, tool: row.tool, label: row.label, status: row.status, params: JSON.parse(row.params_json), result: row.result_json ? JSON.parse(row.result_json) : undefined })),
    ...(assignmentConfirmation ? { confirmation: assignmentConfirmation } : {}),
    ...(privateCard ? { assignmentForm: privateCard } : {}), ...(draft ? { draft } : {}), ...(origin ? { draftFrom: origin.workflow_id } : {}),
    ...(draftUnavailable ? { draftUnavailable: true } : {}),
    ...(publishing ? { publication: { title: publishing.title, status: publishing.status, targetCount: publishing.targetCount } } : {}),
    ...(declined ? { outcome: "declined", declineReason: "当前请求无法办理。请明确要创建草稿、发布已有草稿、查询、导出或改期；其他操作可在对应管理页面办理。" } : {}),
    ...(card ? { export: { id: card.id, status: card.status, params: JSON.parse(card.params_json), expiresAt: card.expires_at } } : {}),
    ...(summaryRow ? { summary: JSON.parse(summaryRow.result_json!) } : {}), ...(missing ? { missing } : {}),
    ...(task.result_json && await env.DB.prepare("SELECT task_id FROM teacher_ai_commits WHERE task_id=?").bind(id).first() ? { receipt: { id, committed: true } } : {}),
    ...(task.error ? { error: task.error } : {}), modelCalls: task.model_calls, tokens: task.tokens, activeMs: task.active_ms, events,
  };
}
