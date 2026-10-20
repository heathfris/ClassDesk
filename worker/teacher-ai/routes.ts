import { HttpError, readJsonObject, requireSameOrigin } from "../http";
import { authorize, digest, nowISO } from "./security";
import { actions, labels, type Action, type Params, type TaskRow } from "./types";
import { cleanParams, executeBusiness, planFingerprint, queryRecords, splitParams, taskParams, validatePlan, type QueryReport } from "./business";
import { bindAudit, dailyAvailable, eventStatement, recordEvent, rejectedEvent, scopeFor, setScope } from "./daily-audit";
import { handleDailyRoute } from "./daily-routes";
import { policyFor } from "./daily-policy";

export async function findTask(env: Env, id: string, ownerId: string) {
  const row = await env.DB.prepare("SELECT * FROM teacher_ai_tasks WHERE id=? AND owner_id=?").bind(id, ownerId).first<TaskRow>();
  if (!row) throw new HttpError(404, "任务不存在");
  if (["planning", "executing"].includes(row.status) && row.lease_until && row.lease_until <= nowISO()) {
    await env.DB.prepare("UPDATE teacher_ai_tasks SET status=CASE WHEN status='executing' THEN 'uncertain' ELSE 'failed' END,error='执行中断，请回查并重新生成确认',lease_until=NULL WHERE id=? AND status IN ('planning','executing') AND lease_until<=?")
      .bind(id, nowISO()).run();
    return (await env.DB.prepare("SELECT * FROM teacher_ai_tasks WHERE id=? AND owner_id=?").bind(id, ownerId).first<TaskRow>())!;
  }
  return row;
}

export async function serializeTask(env: Env, row: TaskRow) {
  return {
    id: row.id, status: row.status, action: row.action, params: await taskParams(env.DB, row), missing: JSON.parse(row.missing_json), revision: row.revision,
    ...(row.confirmation_token && row.status === "awaiting_confirmation" ? { confirmation: { token: row.confirmation_token, digest: row.confirmation_digest, expiresAt: row.confirmation_expires, summary: row.summary, impact: row.impact } } : {}),
    ...(row.result_json ? { result: JSON.parse(row.result_json) } : {}), ...(row.error ? { error: row.error } : {}),
    modelCalls: row.model_calls, tokens: row.tokens, activeMs: row.active_ms,
  };
}

async function recordFailure(env: Env, request: Request, row: TaskRow, error: unknown, expected: string) {
  const message = error instanceof HttpError ? error.message : "执行失败，未记录原始错误；请回查任务后重新规划";
  await env.DB.batch([
    env.DB.prepare("UPDATE teacher_ai_tasks SET status='failed',error=?,lease_until=NULL,updated_at=? WHERE id=? AND status=? AND attempt IS ?")
      .bind(message, nowISO(), row.id, expected, row.attempt),
    env.DB.prepare("INSERT INTO teacher_ai_audit(id,task_id,owner_id,event,tool,created_at) VALUES (?,?,?,'failed',?,?)")
      .bind(crypto.randomUUID(), row.id, row.owner_id, row.action, nowISO()),
    ...(await dailyAvailable(env.DB) ? [eventStatement(env, request, { event: "task.failed", status: "failed", tool: row.action ?? undefined, errorCode: error instanceof HttpError ? `http_${error.status}` : "execution_failure" }, { sql: "EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE id=? AND status='failed' AND attempt IS ?)", args: [row.id, row.attempt!] })] : []),
  ]);
}

export async function prepare(env: Env, request: Request, row: TaskRow, action: Action, input: Params, queryResult?: QueryReport, resumeLegacyGraph = true) {
  await authorize(request, env);
  if (!["planning", "needs_input", "awaiting_confirmation", "failed", "uncertain"].includes(row.status)) throw new HttpError(409, "任务状态已变化，请回查");
  if (!actions.includes(action)) throw new HttpError(400, "请选择支持的操作");
  if (action !== "query") policyFor(action);
  const { params, missing, impact } = await validatePlan(env.DB, action, cleanParams(input));
  const parts = splitParams(params);
  if (resumeLegacyGraph && action === "query" && !missing.length && row.status !== "planning" && await env.DB.prepare("SELECT id FROM teacher_ai_checkpoints WHERE thread_id=? LIMIT 1").bind(row.id).first()) {
    if (row.active_ms >= 120000 || row.model_calls >= 8) throw new HttpError(409, "本任务达到执行上限，请分步创建新任务");
    const attempt = crypto.randomUUID();
    try {
      const claimed = await env.DB.prepare("UPDATE teacher_ai_tasks SET status='planning',attempt=?,lease_until=?,updated_at=? WHERE id=? AND owner_id=? AND revision=? AND status=? AND NOT EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE owner_id=? AND status='cancelled' AND lease_until>?)")
        .bind(attempt, new Date(Date.now() + 120000 - row.active_ms).toISOString(), nowISO(), row.id, row.owner_id, row.revision, row.status, row.owner_id, nowISO()).run();
      if (claimed.meta.changes !== 1) throw new HttpError(409, "任务已变化或上个任务仍在结束，请回查");
    } catch { throw new HttpError(409, "本账号已有执行中任务或参数已变化，请回查"); }
    const planning = { ...row, status: "planning", attempt };
    const started = Date.now();
    try {
      const { resumeGraph } = await import("./graph");
      const state = await resumeGraph(env, request, row.id, row.owner_id, action, parts.safe);
      await prepare(env, request, planning, state?.action ?? action, state?.params ?? params, state?.action === "query" ? state.result : undefined);
    } catch (error) { await recordFailure(env, request, planning, error, "planning"); }
    finally {
      await env.DB.prepare("UPDATE teacher_ai_tasks SET active_ms=active_ms+?,lease_until=CASE WHEN status='cancelled' THEN NULL ELSE lease_until END WHERE id=?")
        .bind(Date.now() - started, row.id).run();
    }
    return findTask(env, row.id, row.owner_id);
  }
  const fingerprint = missing.length ? null : await planFingerprint(env.DB, action, params);
  const token = missing.length || action === "query" ? null : crypto.randomUUID();
  const expiry = token ? new Date(Date.now() + 10 * 60000).toISOString() : null;
  const revision = row.revision + 1;
  const confirmationDigest = token ? await digest({ taskId: row.id, owner: row.owner_id, revision, action, params, target: fingerprint!.hash, expiry }) : null;
  const status = missing.length ? "needs_input" : action === "query" ? "succeeded" : "awaiting_confirmation";
  const result = action === "query" && !missing.length ? queryResult ?? await queryRecords(env.DB, params) : null;
  // Claim a revision first, then write private form only for the successful claim.
  // A CHECK gate makes concurrent edits atomic without exposing private params.
  const nonce = crypto.randomUUID();
  const enhanced = await dailyAvailable(env.DB);
  const update = env.DB.prepare(`UPDATE teacher_ai_tasks SET action=?,status=?,params_json=?,missing_json=?,revision=?,confirmation_token=?,confirmation_digest=?,confirmation_expires=?,target_digest=?,summary=?,impact=?,result_json=?,error=NULL,lease_until=NULL,attempt=?,updated_at=? WHERE id=? AND owner_id=? AND revision=? AND status=?`)
    .bind(action, status, JSON.stringify(parts.safe), JSON.stringify(missing), revision, token, confirmationDigest, expiry, fingerprint?.hash ?? null, labels[action], impact, result ? JSON.stringify(result) : null, nonce, nowISO(), row.id, row.owner_id, row.revision, row.status);
  const responses = await env.DB.batch([
    update,
    env.DB.prepare("INSERT INTO teacher_ai_forms(task_id,owner_id,form_json) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE id=? AND attempt=?) ON CONFLICT(task_id) DO UPDATE SET form_json=excluded.form_json WHERE EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE id=? AND attempt=?)")
      .bind(row.id, row.owner_id, JSON.stringify(parts.private), row.id, nonce, row.id, nonce),
    env.DB.prepare("INSERT INTO teacher_ai_audit(id,task_id,owner_id,event,tool,created_at) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE id=? AND attempt=?)")
      .bind(crypto.randomUUID(), row.id, row.owner_id, status === "needs_input" ? "needs_input" : action === "query" ? "queried" : "prepared", action, nowISO(), row.id, nonce),
    ...(enhanced ? [
      ...(token ? [env.DB.prepare("INSERT INTO teacher_ai_confirmation_sessions(task_id,revision,session_id) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE id=? AND attempt=?) ON CONFLICT(task_id) DO UPDATE SET revision=excluded.revision,session_id=excluded.session_id")
        .bind(row.id, revision, scopeFor(request).sessionId!, row.id, nonce)] : []),
      eventStatement(env, request, { event: status === "needs_input" ? "parameters.requested" : action === "query" ? "query.succeeded" : "proposal.created", status, tool: action, params, revision, changes: { fields: Object.keys(params), after: params } }, { sql: "EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE id=? AND attempt=?)", args: [row.id, nonce] }),
    ] : []),
  ]);
  if (responses[0].meta.changes !== 1) throw new HttpError(409, "参数已被其他请求修改，请刷新");
  if (resumeLegacyGraph && action !== "query" && row.status !== "planning" && !missing.length && await env.DB.prepare("SELECT id FROM teacher_ai_checkpoints WHERE thread_id=? LIMIT 1").bind(row.id).first()) {
    const { resumeGraph } = await import("./graph");
    await resumeGraph(env, request, row.id, row.owner_id, action, parts.safe);
  }
  return findTask(env, row.id, row.owner_id);
}

export async function confirm(env: Env, request: Request, row: TaskRow, body: Params) {
  await authorize(request, env);
  if (await dailyAvailable(env.DB)) {
    const binding = await env.DB.prepare("SELECT session_id FROM teacher_ai_confirmation_sessions WHERE task_id=? AND revision=?").bind(row.id, row.revision).first<{ session_id: string }>();
    if (binding && binding.session_id !== scopeFor(request).sessionId) throw new HttpError(403, "确认绑定的登录已改变，请重新生成确认卡");
  }
  if (body.token !== row.confirmation_token || body.digest !== row.confirmation_digest || body.revision !== row.revision || Object.keys(body).some((k) => !["token", "digest", "revision"].includes(k))) throw new HttpError(409, "确认参数已变化，请重新生成确认卡");
  if (row.status === "succeeded") { await recordEvent(env, request, { event: "confirmation.replayed", tool: row.action!, revision: row.revision, receiptId: row.id }); return row; }
  const copilot = await import("./copilot");
  if (await copilot.copilotAvailable(env)) {
    const binding = await env.DB.prepare("SELECT copilot_context_id FROM teacher_ai_workflows WHERE id=?").bind(row.id).first<{ copilot_context_id: string | null }>();
    if (binding?.copilot_context_id) await copilot.pageContext(env, request, binding.copilot_context_id);
  }
  if (row.status !== "awaiting_confirmation") throw new HttpError(409, "任务正在执行或已失效，请先回查");
  if (!row.confirmation_expires || row.confirmation_expires <= nowISO()) throw new HttpError(410, "确认已过期，请重新核对参数");
  if (row.active_ms >= 120000) throw new HttpError(409, "本任务达到执行上限，请分步创建新任务");
  const params = await taskParams(env.DB, row);
  const fingerprint = await planFingerprint(env.DB, row.action!, params);
  if (fingerprint.hash !== row.target_digest) throw new HttpError(409, "对象状态已变化，请重新生成确认卡");
  if (await digest({ taskId: row.id, owner: row.owner_id, revision: row.revision, action: row.action, params, target: fingerprint.hash, expiry: row.confirmation_expires }) !== row.confirmation_digest) throw new HttpError(409, "确认内容不一致，请重新生成确认卡");
  const attempt = crypto.randomUUID();
  setScope(request, { attemptId: attempt });
  await recordEvent(env, request, { event: "confirmation.accepted", tool: row.action!, revision: row.revision, params });
  const result = await env.DB.prepare("UPDATE teacher_ai_tasks SET status='executing',attempt=?,lease_until=?,updated_at=? WHERE id=? AND owner_id=? AND status='awaiting_confirmation' AND revision=? AND confirmation_token=?")
    .bind(attempt, new Date(Date.now() + 120000 - row.active_ms).toISOString(), nowISO(), row.id, row.owner_id, row.revision, row.confirmation_token).run();
  if (result.meta.changes !== 1) throw new HttpError(409, "确认正在处理，请回查结果");
  const start = Date.now();
  const executing = { ...row, status: "executing", attempt };
  try {
    await executeBusiness(request, env, executing, params, fingerprint.states);
  } catch (error) {
    // A response can be lost after COMMIT. The durable receipt wins over exceptions.
    const current = await findTask(env, row.id, row.owner_id);
    if (current.status !== "succeeded") await recordFailure(env, request, executing, error, "executing");
  } finally {
    await env.DB.prepare("UPDATE teacher_ai_tasks SET active_ms=active_ms+? WHERE id=? AND attempt=?").bind(Date.now() - start, row.id, attempt).run();
  }
  const final = await findTask(env, row.id, row.owner_id);
  if (final.status !== "succeeded") await recordEvent(env, request, { event: "execution.failed", status: final.status, tool: row.action!, errorCode: "business_rejected", revision: row.revision });
  return final;
}

export async function handleTeacherAIRoute(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (!path.startsWith("/api/teacher-ai")) return null;
  try {
    const owner = await authorize(request, env);
    if (request.method !== "GET") requireSameOrigin(request);
    if (await dailyAvailable(env.DB)) {
      await bindAudit(env, request, owner);
      await recordEvent(env, request, { event: "request.accepted" });
    }
    const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
    if (path === "/api/teacher-ai/copilot/context" && request.method === "POST") return await (await import("./copilot")).createPageContext(env, request);
    if (path.startsWith("/api/teacher-ai/workflows")) return await (await import("./workflow-routes")).handleWorkflowRoute(request, env, owner);
    const daily = await handleDailyRoute(request, env, owner);
    if (daily) return daily;
    if (path === "/api/teacher-ai/capability" && request.method === "GET") return reply({ enabled: true, modelAvailable: Boolean(env.GLM_API_KEY) });
    if (path === "/api/teacher-ai/options" && request.method === "GET") {
      const students = await env.DB.prepare(`SELECT s.id,a.display_name AS name,a.student_number AS studentNumber,s.group_number AS groupNumber,a.is_active AS isActive,
        s.gender,s.is_group_leader AS isGroupLeader,s.default_assignment_expected AS defaultAssignmentExpected,s.exam_preparation AS examPreparation,
        s.non_submission_reason AS nonSubmissionReason,s.attendance_order AS attendanceOrder,s.in_completion_ledger AS inCompletionLedger,s.ledger_blank_from AS ledgerBlankFrom
        FROM students s JOIN accounts a ON a.id=s.account_id WHERE a.role='student' ORDER BY s.attendance_order`).all();
      const assignments = await env.DB.prepare("SELECT id,title,due_at AS dueAt,status FROM assignments WHERE deleted_at IS NULL AND status IN ('draft','published') ORDER BY assigned_on DESC,id").all();
      return reply({ students: students.results.map((s) => ({ ...s, isActive: s.isActive === 1, isGroupLeader: s.isGroupLeader === 1, defaultAssignmentExpected: s.defaultAssignmentExpected === 1, examPreparation: s.examPreparation === 1, inCompletionLedger: s.inCompletionLedger === 1 })), assignments: assignments.results });
    }
    if (path === "/api/teacher-ai/tasks" && request.method === "GET") {
      // Release only expired leases. Waiting on a card has no active lease.
      const workflows = Boolean(await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='teacher_ai_workflows'").first());
      const rows = await (await dailyAvailable(env.DB)
        ? env.DB.prepare(`SELECT id FROM teacher_ai_tasks WHERE owner_id=? AND NOT EXISTS(SELECT 1 FROM teacher_ai_daily_steps s WHERE s.task_id=teacher_ai_tasks.id) ${workflows ? "AND NOT EXISTS(SELECT 1 FROM teacher_ai_workflows w WHERE w.id=teacher_ai_tasks.id OR w.graph_thread_id=teacher_ai_tasks.id)" : ""} ORDER BY created_at DESC,id DESC`).bind(owner.id)
        : env.DB.prepare("SELECT id FROM teacher_ai_tasks WHERE owner_id=? ORDER BY created_at DESC,id DESC").bind(owner.id)).all<{ id: string }>();
      return reply({ tasks: await Promise.all(rows.results.map(async (r) => serializeTask(env, await findTask(env, r.id, owner.id)))) });
    }
    if (path === "/api/teacher-ai/tasks" && request.method === "POST") {
      const body = await readJsonObject(request);
      if (!body.action && (typeof body.message !== "string" || !body.message.trim() || body.message.length > 2000)) throw new HttpError(400, "请填写不超过2000字的班务需求");
      const id = crypto.randomUUID(); const now = nowISO();
      // Reclaim expired active tasks before creating a new one; partial unique index
      // enforces same-owner concurrency across isolates, rather than an in-memory lock.
      const active = await env.DB.prepare("SELECT id FROM teacher_ai_tasks WHERE owner_id=? AND status IN ('planning','executing')").bind(owner.id).all<{ id: string }>();
      for (const a of active.results) await findTask(env, a.id, owner.id);
      try {
        const inserted = await env.DB.prepare("INSERT INTO teacher_ai_tasks(id,owner_id,status,lease_until,created_at,updated_at) SELECT ?,?,'planning',?,?,? WHERE NOT EXISTS(SELECT 1 FROM teacher_ai_tasks WHERE owner_id=? AND status='cancelled' AND lease_until>?)")
          .bind(id, owner.id, new Date(Date.now() + 120000).toISOString(), now, now, owner.id, now).run();
        if (inserted.meta.changes !== 1) throw new HttpError(409, "上个任务正在结束，请稍后回查");
      } catch { throw new HttpError(409, "本账号已有执行中任务，请先回查"); }
      let row = await findTask(env, id, owner.id);
      setScope(request, { taskId: id });
      await recordEvent(env, request, { event: "task.started", status: "planning" });
      const started = Date.now();
      try {
        if (body.action) row = await prepare(env, request, row, body.action as Action, body.params as Params);
        else {
          const { startGraph } = await import("./graph");
          const state = await startGraph(env, request, id, owner.id, String(body.message));
          if (Date.now() - started >= 120000) throw new HttpError(504, "本任务主动执行超时，请分步重试");
          if (state.declined) {
            await env.DB.batch([
              env.DB.prepare("UPDATE teacher_ai_tasks SET status='cancelled',lease_until=NULL,updated_at=? WHERE id=? AND owner_id=? AND status='planning'").bind(nowISO(), id, owner.id),
              ...(await dailyAvailable(env.DB) ? [eventStatement(env, request, { event: "task.cancelled", status: "cancelled", resumeFrom: "model.declined" })] : []),
            ]);
            row = await findTask(env, id, owner.id);
          } else row = await prepare(env, request, row, state.action, state.params ?? {}, state.action === "query" ? state.result : undefined);
        }
      } catch (error) { await recordFailure(env, request, row, error, "planning"); }
      finally {
        await env.DB.prepare("UPDATE teacher_ai_tasks SET active_ms=active_ms+?,lease_until=CASE WHEN status='cancelled' THEN NULL ELSE lease_until END WHERE id=?")
          .bind(Date.now() - started, id).run();
        row = await findTask(env, id, owner.id);
      }
      return reply({ task: await serializeTask(env, row) }, 201);
    }
    const match = path.match(/^\/api\/teacher-ai\/tasks\/([^/]+)(?:\/(prepare|confirm|cancel))?$/);
    if (!match) throw new HttpError(404, "助理地址无效");
    let row = await findTask(env, match[1], owner.id);
    setScope(request, { taskId: row.id });
    if (await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='teacher_ai_workflows'").first()) {
      const workflow = await env.DB.prepare("SELECT session_id FROM teacher_ai_workflows WHERE id=? OR graph_thread_id=?").bind(row.id, row.id).first<{ session_id: string }>();
      if (workflow && workflow.session_id !== scopeFor(request).sessionId) throw new HttpError(403, "办事计划绑定的登录已改变");
      if (workflow && request.method !== "GET") throw new HttpError(409, "请在原办事计划中补充、确认或取消");
    }
    if (await dailyAvailable(env.DB)) {
      const binding = await env.DB.prepare("SELECT c.session_id FROM teacher_ai_daily_steps s JOIN teacher_ai_conversations c ON c.id=s.conversation_id WHERE s.task_id=?").bind(row.id).first<{ session_id: string }>();
      if (binding && binding.session_id !== scopeFor(request).sessionId) throw new HttpError(403, "日常步骤绑定的登录已改变");
      if (binding && request.method !== "GET") throw new HttpError(409, "请在原日常会话中补参或取消，不能转换为单任务写计划");
    }
    if (!match[2] && request.method === "GET") { await recordEvent(env, request, { event: "task.restored", status: row.status, tool: row.action ?? undefined, resumeFrom: "task.get", receiptId: row.status === "succeeded" ? row.id : undefined }); return reply({ task: await serializeTask(env, row) }); }
    if (request.method !== "POST") throw new HttpError(405, "请求方法无效");
    if (match[2] === "prepare") {
      if (["planning", "executing"].includes(row.status)) throw new HttpError(409, "任务仍在执行，请等待或回查后再修改参数");
      const body = await readJsonObject(request);
      row = await prepare(env, request, row, body.action as Action, body.params as Params);
    } else if (match[2] === "confirm") row = await confirm(env, request, row, await readJsonObject(request));
    else if (match[2] === "cancel") {
      if (row.status === "executing" || row.status === "uncertain") throw new HttpError(409, "执行结果需要先回查，不能当作已撤销");
      if (row.status === "succeeded") throw new HttpError(409, "已完成的操作不能取消或撤销");
      if (row.status === "cancelled") return reply({ task: await serializeTask(env, row) });
      await env.DB.batch([
        env.DB.prepare("UPDATE teacher_ai_tasks SET status='cancelled',confirmation_token=NULL,confirmation_digest=NULL,lease_until=CASE WHEN status='planning' THEN lease_until ELSE NULL END,updated_at=? WHERE id=? AND owner_id=? AND status IN ('planning','needs_input','awaiting_confirmation','failed')")
          .bind(nowISO(), row.id, owner.id),
        env.DB.prepare("INSERT INTO teacher_ai_audit(id,task_id,owner_id,event,tool,created_at) VALUES (?,?,?,'cancelled',?,?)")
          .bind(crypto.randomUUID(), row.id, owner.id, row.action, nowISO()),
      ]);
      row = await findTask(env, row.id, owner.id);
      await recordEvent(env, request, { event: "task.cancelled", status: row.status, tool: row.action ?? undefined });
    } else throw new HttpError(404, "助理地址无效");
    return reply({ task: await serializeTask(env, row) });
  } catch (error) {
    await rejectedEvent(env, request, error);
    // Never print prompts, provider payloads, student forms, or raw exceptions.
    return Response.json({ error: error instanceof HttpError ? error.message : "助理请求失败，请回查任务后重试" }, { status: error instanceof HttpError ? error.status : 500, headers: { "Cache-Control": "private, no-store" } });
  }
}
