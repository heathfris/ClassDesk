import { getCurrentAccount } from "../auth/current-user";
import { auditStatement } from "../auth/routes";
import { errorResponse, HttpError, readJsonObject, requireSameOrigin } from "../http";
import { escapeHtml, redactFeedback } from "./domain";
import { enqueueFeedback, feedbackIdentities, feedbackPage, queueFeedbackStatement } from "./triage";

export async function handleFeedbackRoute(request: Request, env: Env): Promise<Response | null> {
  if (new URL(request.url).pathname !== "/api/feedback") return null;
  try {
    if (request.method !== "POST" && request.method !== "GET") return Response.json({ error: "请求方法不支持" }, { status: 405, headers: { Allow: "GET, POST" } });
    if (request.method === "POST") requireSameOrigin(request);
    const account = await getCurrentAccount(env.DB, request);
    if (!account) throw new HttpError(401, "请先登录");
    if (request.method === "GET") {
      const { results } = await env.DB.prepare(`SELECT id, description, page, status, error, created_at AS createdAt
        FROM feedback_records WHERE account_id = ?1 ORDER BY created_at DESC, id DESC LIMIT 50`).bind(account.id).all();
      return Response.json({ records: results }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const body = await readJsonObject(request);
    const id = typeof body.id === "string" ? body.id : crypto.randomUUID();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw new HttpError(400, "反馈编号无效");
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const page = typeof body.page === "string" ? body.page.trim() : "";
    if (!description || description.length > 2000 || page.length > 80) throw new HttpError(400, "请填写 1–2000 字的问题描述");
    if (!env.FEEDBACK_EMAIL || !env.FEEDBACK_FROM || !env.FEEDBACK_TO) throw new HttpError(503, "反馈邮件服务尚未启用，请稍后再试；你的填写内容已保留");
    const now = new Date();
    const day = new Date(now.valueOf() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const reserved = await env.DB.prepare(`INSERT INTO app_settings (key, value, updated_at)
      VALUES (?1, json_object('day', ?2, 'count', 1), ?3)
      ON CONFLICT(key) DO UPDATE SET value = json_object('day', ?2, 'count',
        CASE WHEN json_extract(app_settings.value, '$.day') = ?2 THEN json_extract(app_settings.value, '$.count') + 1 ELSE 1 END), updated_at = ?3
      WHERE app_settings.updated_at <= ?4 AND (json_extract(app_settings.value, '$.day') != ?2 OR json_extract(app_settings.value, '$.count') < 5)
      RETURNING key`).bind(`feedback.limit.${account.id}`, day, now.toISOString(), new Date(now.valueOf() - 60_000).toISOString()).first<{ key: string }>();
    if (!reserved) throw new HttpError(429, "请间隔至少 1 分钟提交，每个账号每天最多提交 5 次");
    const queued = env.FEEDBACK_AI_ENABLED === "true" ? [queueFeedbackStatement(env.DB, id,
      redactFeedback(description, await feedbackIdentities(env.DB)), feedbackPage(page), now.toISOString())] : [];
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO feedback_records (id, account_id, description, page, status, created_at)
        VALUES (?1, ?2, ?3, ?4, 'sending', ?5)`).bind(id, account.id, description, page, now.toISOString()),
      env.DB.prepare(`DELETE FROM feedback_records WHERE account_id = ?1 AND id NOT IN
        (SELECT id FROM feedback_records WHERE account_id = ?1 ORDER BY created_at DESC, id DESC LIMIT 50)`).bind(account.id),
      ...queued,
    ]);
    if (queued.length) await enqueueFeedback(env, id);
    const role = account.role === "owner" ? "班长" : account.role === "teacher" ? "教师" : account.isGroupLeader ? "组长" : "学生";
    const submittedAt = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "medium", hour12: false }).format(now);
    const text = ["ClassDesk 问题反馈", `反馈编号：${id}`, `姓名：${account.displayName}`, `身份：${role}`,
      `账号：${account.identifier}`, `组别：${account.groupNumber ? `${account.groupNumber} 组` : "—"}`, `时间：${submittedAt}（北京时间）`,
      `页面：${page || "工作台"}`, `环境：${new URL(request.url).hostname}`, "", "问题描述：", description].join("\n");
    try {
      await env.FEEDBACK_EMAIL.send({ from: { email: env.FEEDBACK_FROM, name: "ClassDesk" }, to: env.FEEDBACK_TO,
        subject: `[ClassDesk 问题反馈] ${id.slice(0, 8)}`, text, html: `<pre style="white-space:pre-wrap;font-family:system-ui;line-height:1.7">${escapeHtml(text)}</pre>` });
    } catch {
      console.error(JSON.stringify({ event: "feedback_mail_failed", id }));
      const error = "反馈邮件暂时发送失败，请 1 分钟后重试";
      await env.DB.prepare("UPDATE feedback_records SET status = 'failed', error = ?1 WHERE id = ?2 AND account_id = ?3").bind(error, id, account.id).run();
      return Response.json({ error, id }, { status: 502 });
    }
    await env.DB.prepare("UPDATE feedback_records SET status = 'sent', error = NULL WHERE id = ?1 AND account_id = ?2").bind(id, account.id).run()
      .catch(() => console.error(JSON.stringify({ event: "feedback_record_update_failed", id })));
    await auditStatement(env.DB, { actorId: account.id, action: "feedback.send", targetType: "feedback", targetId: id, result: "success", metadata: { characters: description.length } }).run()
      .catch(() => console.error(JSON.stringify({ event: "feedback_audit_failed", id })));
    return Response.json({ ok: true, id });
  } catch (error) { return errorResponse(error); }
}
