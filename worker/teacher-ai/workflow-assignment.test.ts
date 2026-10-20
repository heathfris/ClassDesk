/// <reference types="node" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fixture } from "./fixture";
import { handleRequest } from "../index";
import "./graph";
import { D1Checkpointer } from "./checkpointer";
let f: Awaited<ReturnType<typeof fixture>>, mode: string, sent: string[];
beforeEach(async () => {
  f = await fixture(); f.env.GLM_API_KEY = "synthetic-only"; mode = "assignment_create"; sent = [];
  vi.stubGlobal("fetch", async (_: unknown, init: RequestInit) => {
    sent.push(String(init.body));
    return Response.json({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "choice", type: "function", function: { name: mode === "decline" ? "decline_workflow" : `plan_${mode}`, arguments: "{}" } }] }, finish_reason: "tool_calls" }], usage: { total_tokens: 10 } });
  });
});
afterEach(() => { f.sqlite.close(); vi.unstubAllGlobals(); });
const request = (suffix: string, body?: unknown, owner = "owner") => handleRequest(new Request(`https://classdesk.test/api/teacher-ai/workflows${suffix}`, { method: body === undefined ? "GET" : "POST", headers: { Cookie: `classdesk_session=${owner}`, Origin: "https://classdesk.test", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), f.env);
async function plan(message = "创建作业草稿") { const r = await request("", { message }); expect(r.status).toBe(201); return (await r.json() as any).plan; }
const form = { title: "仅留本地的合成标题", assignedOn: "2098-10-20", kind: "作业", dueAt: "2098-10-21T20:00:00+08:00", note: "仅留本地的合成备注", targetStudentIds: ["student-1", "student-2"] };
async function prepared() { const p = await plan(); const r = await request(`/${p.id}/continue`, { revision: p.revision, form }); expect(r.status, JSON.stringify(await r.clone().json())).toBe(200); return (await r.json() as any).plan; }
const confirmation = (p: any) => ({ revision: p.revision, token: p.confirmation.token, digest: p.confirmation.digest });
it("asks for the private assignment card and keeps ambiguous 7–9 out of the deadline", async () => {
  const p = await plan("发布明天早上7-9点的任务");
  expect(p.status).toBe("needs_input"); expect(p.needs).toContain("assignmentForm"); expect(p.params.dueAt).toBeUndefined();
  expect(p.assignmentForm.notice).toContain("不支持定时开放");
  expect(f.sqlite.prepare("SELECT count(*) n FROM assignments").get()?.n).toBe(0);
});
it("creates once after a separate draft confirmation, then publishes only after another confirmation", async () => {
  const p = await prepared(); expect(p.status).toBe("awaiting_confirmation"); expect(p.confirmation.summary).toContain(form.title);
  expect(p.confirmation.summary).toContain("2098-10-21 20:00");
  expect(f.sqlite.prepare("SELECT count(*) n FROM assignments").get()?.n).toBe(0);
  const responses = await Promise.all([request(`/${p.id}/confirm`, confirmation(p)), request(`/${p.id}/confirm`, confirmation(p))]);
  expect(responses.some(r => r.ok)).toBe(true);
  const created = (await (await request(`/${p.id}`)).json() as any).plan;
  expect(created.receipt.committed).toBe(true); expect(created.draft.id).toBeTruthy();
  expect(f.sqlite.prepare("SELECT status FROM assignments").get()?.status).toBe("draft");
  expect((await request(`/${p.id}/confirm`, confirmation(p))).status).toBe(200);
  mode = "assignment_publish";
  const response = await request("", { message: "发布这个草稿", draftFrom: p.id }); expect(response.status).toBe(201);
  const publication = (await response.json() as any).plan; expect(publication.status).toBe("awaiting_confirmation");
  expect(publication.draftFrom).toBe(p.id); expect(publication.messages.length).toBeGreaterThan(1);
  expect(publication.confirmation.summary).toContain(form.title);
  expect(f.sqlite.prepare("SELECT status FROM assignments").get()?.status).toBe("draft");
  expect((await request(`/${publication.id}/confirm`, confirmation(publication))).status).toBe(200);
  expect((await request(`/${publication.id}/confirm`, confirmation(publication))).status).toBe(200);
  expect(f.sqlite.prepare("SELECT count(*) n FROM assignments").get()?.n).toBe(1);
  expect(f.sqlite.prepare("SELECT status FROM assignments").get()?.status).toBe("published");
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(2);
  expect(f.sqlite.prepare("SELECT count(*) n FROM audit_events WHERE action IN ('assignment.create','assignment.publish')").get()?.n).toBe(2);
  expect(f.sqlite.prepare("SELECT count(*) n FROM assignment_targets WHERE is_expected=1").get()?.n).toBe(2);
  for (const secret of [form.title, form.note, "student-1", "student-2", "20990001"]) expect(sent.join("")).not.toContain(secret);
  const serde = new D1Checkpointer(f.db, "owner").serde, decoded = [];
  for (const row of f.sqlite.prepare("SELECT checkpoint_type,checkpoint_data,metadata_type,metadata_data FROM teacher_ai_checkpoints").all()) {
    for (const field of ["checkpoint", "metadata"]) decoded.push(await serde.loadsTyped(String(row[`${field}_type`]), Buffer.from(String(row[`${field}_data`]), "base64")));
  }
  for (const row of f.sqlite.prepare("SELECT value_type,value_data FROM teacher_ai_writes").all()) decoded.push(await serde.loadsTyped(String(row.value_type), Buffer.from(String(row.value_data), "base64")));
  for (const secret of [form.title, form.note, "student-1", "student-2", "20990001"]) expect(JSON.stringify(decoded)).not.toContain(secret);
});
it("editing a prepared draft form invalidates its old confirmation without a write", async () => {
  const p = await prepared(); const r = await request(`/${p.id}/continue`, { revision: p.revision, form: { ...form, dueAt: "2098-10-22T20:00:00+08:00" } });
  expect(r.status).toBe(200); const next = (await r.json() as any).plan;
  expect(next.confirmation.summary).toContain("2098-10-22 20:00");
  expect((await request(`/${p.id}/confirm`, confirmation(p))).status).toBe(409);
  expect(f.sqlite.prepare("SELECT count(*) n FROM assignments").get()?.n).toBe(0);
});
it("does not silently inherit a deadline after correcting it to an ambiguous time window", async () => {
  const p = await prepared(); const response=await request(`/${p.id}/continue`, {revision:p.revision,message:"改成明天早上7-9点"});
  expect(response.status).toBe(200); const next=(await response.json() as any).plan;
  expect(next.status).toBe("needs_input"); expect(next.needs).toContain("assignmentForm"); expect(next.assignmentForm.values.title).toBe(form.title);
  expect(next.assignmentForm.values.dueAt).toBeUndefined(); expect(next.params.dueAt).toBeUndefined(); expect(next.confirmation).toBeUndefined();
  expect((await request(`/${p.id}/confirm`,confirmation(p))).status).toBe(409);
  expect(f.sqlite.prepare("SELECT count(*) n FROM assignments").get()?.n).toBe(0);
});
it("restores the same proposal and rejects a changed roster at commit time", async () => {
  const p = await prepared(); const restored = (await (await request(`/${p.id}`)).json() as any).plan;
  expect(restored.confirmation).toEqual(p.confirmation); expect(restored.assignmentForm.values.title).toBe(form.title);
  f.sqlite.prepare("UPDATE students SET group_number=6 WHERE id='student-1'").run();
  expect((await request(`/${p.id}/confirm`, confirmation(p))).status).toBe(409);
  expect(f.sqlite.prepare("SELECT count(*) n FROM assignments").get()?.n).toBe(0);
});
it("cancels a draft proposal without creating anything", async () => {
  const p = await prepared(); expect((await request(`/${p.id}/cancel`, { revision: p.revision })).status).toBe(200);
  expect((await request(`/${p.id}/confirm`, confirmation(p))).status).toBe(409);
  expect(f.sqlite.prepare("SELECT count(*) n FROM assignments").get()?.n).toBe(0);
});
it("does not accept private form fields through a model tool or another owner", async () => {
  const p = await plan();
  expect((await request(`/${p.id}/continue`, { revision: p.revision, form }, "other-owner")).status).toBe(403);
  expect((await request(`/${p.id}/continue`, { revision: p.revision, form: { ...form, shell: "deny" } })).status).toBe(400);
  expect((await request("", { message: "发布这个草稿", draftFrom: p.id }, "other-owner")).status).toBe(403);
});
it("distinguishes a refusal from the owner's cancellation and hides guessed parameters", async () => {
  mode = "decline"; const p = await plan("查询本周考勤"); expect(p.outcome).toBe("declined"); expect(p.declineReason).toContain("无法办理");
  expect(p.confirmation).toBeUndefined(); expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
});
it("rejects a model write for a negated publish request", async () => {
  mode = "assignment_publish"; const p = await plan("不要发布作业"); expect(p.status).toBe("failed"); expect(p.confirmation).toBeUndefined();
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(0);
});
it("can cancel publication, preserve the committed draft and explicitly propose publication again", async () => {
  const p = await prepared(); expect((await request(`/${p.id}/confirm`, confirmation(p))).status).toBe(200);
  mode = "assignment_publish";
  const first = (await (await request("", {message:"发布这个草稿",draftFrom:p.id})).json() as any).plan;
  expect(first.status).toBe("awaiting_confirmation");
  expect((await request(`/${first.id}/cancel`,{revision:first.revision})).status).toBe(200);
  expect(f.sqlite.prepare("SELECT status FROM assignments").get()?.status).toBe("draft");
  const again = await request("",{message:"发布这个草稿",draftFrom:p.id}); expect(again.status, JSON.stringify(await again.clone().json())).toBe(201);
  const next = (await again.json() as any).plan; expect(next.status).toBe("awaiting_confirmation"); expect(next.id).not.toBe(first.id);
  expect((await request(`/${first.id}/confirm`,confirmation(first))).status).toBe(409);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(1);
});
it("preserves the creation receipt when its business record is no longer available", async () => {
  const p = await prepared(); expect((await request(`/${p.id}/confirm`,confirmation(p))).status).toBe(200);
  f.sqlite.prepare("UPDATE assignments SET deleted_at='2098-10-22T00:00:00Z'").run();
  const response=await request(`/${p.id}`); expect(response.status).toBe(200); const restored=(await response.json() as any).plan;
  expect(restored.receipt.committed).toBe(true); expect(restored.draftUnavailable).toBe(true); expect(restored.draft).toBeUndefined();
  expect((await request("",{message:"发布这个草稿",draftFrom:p.id})).status).toBe(409);
  expect((await request("")).status).toBe(200);
  expect(f.sqlite.prepare("SELECT count(*) n FROM teacher_ai_commits").get()?.n).toBe(1);
});
