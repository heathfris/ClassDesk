import { ChatOpenAI } from "@langchain/openai";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { HttpError } from "../http";
import { assertModelIntent, authorize, nowISO } from "./security";
import { dailyAvailable, eventStatement, setScope } from "./daily-audit";
import { syntheticCopilot } from "./copilot";
import { copilotInstructions } from "./copilot-planning";

export type Specialist = "queryAnalyst" | "operationPlanner";
export type ModelCall = { name: string; args: Record<string, unknown> };
export async function invokeSpecialist<T>(
  env: Env, request: Request, taskId: string, ownerId: string, role: Specialist,
  system: string, input: unknown, tools: StructuredToolInterface[],
  consume: (call: ModelCall) => Promise<T>,
  normalizeWorkflowPlan?: (calls: ModelCall[], invalid: boolean) => Promise<ModelCall>,
): Promise<T> {
  await authorize(request, env);
  const copilot = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='teacher_ai_copilot_contexts'").first()
    && await env.DB.prepare("SELECT id FROM teacher_ai_workflows WHERE id=? AND copilot_context_id IS NOT NULL").bind(taskId).first();
  if (!(copilot && await syntheticCopilot(env))) assertModelIntent((input as { request?: unknown })?.request);
  if (!env.GLM_API_KEY) throw new HttpError(503, "GLM 待实连：缺少服务端 API Key");
  const start = Date.now();
  const changed = await env.DB.prepare("UPDATE teacher_ai_tasks SET model_calls=model_calls+1 WHERE id=? AND owner_id=? AND status='planning' AND model_calls<8 AND active_ms<120000 AND lease_until>?")
    .bind(taskId, ownerId, nowISO()).run();
  if (changed.meta.changes !== 1) throw new HttpError(409, "本任务达到执行上限或已取消，请回查后分步创建新任务");
  const task = await env.DB.prepare("SELECT lease_until FROM teacher_ai_tasks WHERE id=?").bind(taskId).first<{ lease_until: string }>();
  const remaining = Math.max(1, Math.min(120000, Date.parse(task!.lease_until) - Date.now()));
  const model = new ChatOpenAI({
    apiKey: env.GLM_API_KEY, model: env.GLM_MODEL || "glm-4.5-air", temperature: 0, maxTokens: 1600, maxRetries: 0,
    timeout: remaining, streaming: false, modelKwargs: { thinking: { type: "disabled" } },
    configuration: { baseURL: env.GLM_API_BASE_URL ?? "https://open.bigmodel.cn/api/paas/v4" },
  });
  let tokens = 0; let event = "model_failed"; let actualModel: string | undefined; let httpSucceeded = false;
  try {
    // Keep strict single-action dispatch by default. Only the finite workflow
    // planning node supplies a validator for multiple planning proposals.
    const response = await model.bindTools(tools, { tool_choice: "auto", parallel_tool_calls: false }).invoke([
      { role: "system", content: system + (copilot ? `\n${copilotInstructions}` : "") }, { role: "user", content: JSON.stringify(input) },
    ], { callbacks: [], signal: AbortSignal.timeout(remaining) });
    tokens = response.usage_metadata?.total_tokens ?? 0;
    actualModel = String(response.response_metadata?.model_name ?? response.response_metadata?.model ?? env.GLM_MODEL ?? "glm-4.5-air");
    httpSucceeded = true;
    const call = normalizeWorkflowPlan && role === "operationPlanner"
      ? await normalizeWorkflowPlan(response.tool_calls ?? [], Boolean(response.invalid_tool_calls?.length))
      : response.tool_calls?.length === 1 ? response.tool_calls[0] : undefined;
    if (!call || !tools.some((t) => t.name === call.name)) throw new HttpError(502, "模型请求了本专业未允许的工具");
    await authorize(request, env);
    const result = await consume(call);
    event = "model_succeeded";
    return result;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const status = (error as { status?: number })?.status;
    if (status === 429 || status === 402) throw new HttpError(503, "GLM 额度不足或服务限流，稍后可创建新任务；普通班务仍可用");
    if (status === 408 || status === 504 || (error as { name?: string })?.name?.includes("Timeout") || Date.now() - start >= remaining) throw new HttpError(504, "本任务主动执行超时，请分步重试");
    throw new HttpError(502, "GLM 工具调用失败或结构无效，请重试；原始错误未记录");
  } finally {
    setScope(request, { taskId });
    await env.DB.batch([
      env.DB.prepare("UPDATE teacher_ai_tasks SET tokens=tokens+?,updated_at=? WHERE id=?").bind(tokens, nowISO(), taskId),
      env.DB.prepare("INSERT INTO teacher_ai_audit(id,task_id,owner_id,event,tool,elapsed_ms,tokens,created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), taskId, ownerId, event, role, Date.now() - start, tokens, nowISO()),
      ...(await dailyAvailable(env.DB) ? [eventStatement(env, request, { event: event === "model_succeeded" ? "model.succeeded" : "model.failed", status: event === "model_succeeded" ? "succeeded" : "failed", tool: role, model: actualModel, elapsedMs: Date.now() - start, tokens, errorCode: event === "model_failed" ? "model_failure" : undefined })] : []),
      ...(normalizeWorkflowPlan && httpSucceeded && await dailyAvailable(env.DB) ? [eventStatement(env, request, { event: "model.http.succeeded", tool: role, model: actualModel, tokens, elapsedMs: Date.now() - start })] : []),
    ]);
  }
}
