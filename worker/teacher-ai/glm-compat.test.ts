/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRequest } from "../index";
import { fixture } from "./fixture";
import "./graph";

describe("GLM documented tool contract and fail-closed responses", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(); f.env.GLM_API_KEY = "synthetic-key"; });
  afterEach(() => { f.sqlite.close(); vi.unstubAllGlobals(); });
  const request = () => new Request("https://classdesk.test/api/teacher-ai/tasks", { method: "POST", headers: { Cookie: "classdesk_session=owner", Origin: "https://classdesk.test", "Content-Type": "application/json" }, body: JSON.stringify({ message: "不要发布作业" }) });
  it("sends auto tool choice supported by GLM and preserves the decline decision", async () => {
    let payload: Record<string, unknown> = {};
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      payload = JSON.parse(String(init.body));
      return Response.json({ id: "synthetic", model: "glm-4.5-air", choices: [{ index: 0, message: { role: "assistant", content: null, tool_calls: [{ id: "decline", type: "function", function: { name: "decline_operation", arguments: '{"reason":"negated"}' } }] }, finish_reason: "tool_calls" }], usage: { total_tokens: 10, prompt_tokens: 8, completion_tokens: 2 } });
    });
    const response = await handleRequest(request(), f.env);
    const { task } = await response.json() as { task: { id: string; status: string; action: unknown; confirmation?: unknown; tokens: number } };
    expect(payload.tool_choice).toBe("auto"); expect(payload.parallel_tool_calls).toBe(false); expect(payload.model).toBe("glm-4.5-air");
    expect((payload.tools as { function: { name: string } }[]).map((tool) => tool.function.name)).toEqual(["propose_operation", "decline_operation"]);
    expect(task.status).toBe("cancelled"); expect(task.confirmation).toBeUndefined(); expect(task.action).toBeNull(); expect(task.tokens).toBe(10);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT count(*) n FROM assignments WHERE status='published'").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT event FROM teacher_ai_audit WHERE task_id=? AND event='model_succeeded'").all(task.id)).toHaveLength(1);
  });
  it("rejects HTTP 200 plain text without a tool call and meters the actual response", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ id: "synthetic", model: "glm-4.5-air", choices: [{ index: 0, message: { role: "assistant", content: "untrusted-model-prose" }, finish_reason: "stop" }], usage: { total_tokens: 12, prompt_tokens: 8, completion_tokens: 4 } }));
    const { task } = await (await handleRequest(request(), f.env)).json() as { task: { id: string; status: string; confirmation?: unknown; tokens: number; modelCalls: number } };
    expect(task.status).toBe("failed"); expect(task.confirmation).toBeUndefined(); expect(task.tokens).toBe(12); expect(task.modelCalls).toBe(1);
    expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
    expect(f.sqlite.prepare("SELECT tokens FROM teacher_ai_audit WHERE task_id=? AND event='model_failed'").get(task.id)?.tokens).toBe(12);
    const persisted = JSON.stringify(f.sqlite.prepare("SELECT * FROM teacher_ai_tasks").all()) + f.sqlite.prepare("SELECT checkpoint_data FROM teacher_ai_checkpoints").all().map((row) => Buffer.from(String(row.checkpoint_data), "base64").toString()).join("");
    expect(persisted).not.toContain("untrusted-model-prose");
  });
});
