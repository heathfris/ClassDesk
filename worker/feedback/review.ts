import { getCurrentAccount } from "../auth/current-user";
import { HttpError, requireSameOrigin } from "../http";
import { buildIssueBody, escapeHtml, verifyReviewToken } from "./domain";
import type { Draft } from "./domain";
import type { FeedbackJob } from "./triage";
import { enqueueFeedback } from "./triage";

function page(content: string, status = 200) {
  return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ClassDesk 反馈确认</title><style>body{font:16px/1.7 system-ui;background:#f4f5f7;color:#20252b;margin:0}main{max-width:720px;margin:32px auto;padding:24px;background:white;border-radius:16px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}button,a{font:inherit}button{margin:8px 12px 0 0;padding:10px 16px;cursor:pointer}a{color:#245e99}@media(max-width:760px){main{margin:12px;padding:20px}}</style><main><h1>反馈确认</h1>${content}</main></html>`, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "Referrer-Policy": "strict-origin", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", "X-Content-Type-Options": "nosniff" } });
}

export async function handleFeedbackReviewRoute(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const match = /^\/api\/feedback\/review\/([\w-]{1,80})$/.exec(url.pathname);
  if (!match) return null;
  try {
    if (!["GET", "POST"].includes(request.method)) return page("<p>请求方法不支持。</p>", 405);
    if (!env.FEEDBACK_REVIEW_SECRET) throw new HttpError(503, "反馈确认尚未启用");
    if (request.method === "POST") requireSameOrigin(request);
    let token = url.searchParams.get("token") ?? ""; let action = "";
    if (request.method === "POST") {
      if (!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")) throw new HttpError(400, "提交格式无效");
      const raw = await request.text(); if (raw.length > 2048) throw new HttpError(413, "提交内容过大");
      const form = new URLSearchParams(raw); token = form.get("token") ?? ""; action = form.get("action") ?? "";
      if (!["create", "ignore"].includes(action)) throw new HttpError(400, "请选择确认创建或忽略");
    }
    const job = await env.DB.prepare("SELECT * FROM feedback_triage WHERE id = ?1").bind(match[1]).first<FeedbackJob>();
    const signed = job?.review_expires_at && Date.parse(job.review_expires_at) > Date.now() && await verifyReviewToken(env.FEEDBACK_REVIEW_SECRET, job.id, job.review_expires_at, token);
    if (!signed) {
      const account = await getCurrentAccount(env.DB, request);
      if (account?.role !== "owner") throw new HttpError(403, "确认链接无效或已过期。请先以班长账号登录 ClassDesk，再重新打开链接。");
    }
    if (!job) throw new HttpError(404, "反馈不存在");
    if (request.method === "POST" && job.status === "candidate") {
      const changed = await env.DB.prepare(`UPDATE feedback_triage SET status = ?1, next_attempt_at = NULL, updated_at = ?2
        WHERE id = ?3 AND status = 'candidate' RETURNING id`).bind(action === "create" ? "ready" : "ignored", new Date().toISOString(), job.id).first();
      if (changed && action === "create") await enqueueFeedback(env, job.id);
      return page(`<p>${action === "create" ? env.FEEDBACK_QUEUE ? "已确认。后台将尽快创建 Issue，创建后会邮件通知你。" : "已确认。后台将在下一次定时处理时创建 Issue，通常在 1 小时内；创建后会邮件通知你。" : "已忽略，不创建 Issue。"}</p>`);
    }
    if (job.status !== "candidate") {
      return page(`<p>${job.status === "issued" ? "Issue 已创建。" : job.status === "ignored" ? "该反馈已忽略。" : "该反馈已处理或正在处理，请查看结果邮件。"}</p>${job.issue_number && env.FEEDBACK_GITHUB_REPOSITORY && /^[\w.-]+\/[\w.-]+$/.test(env.FEEDBACK_GITHUB_REPOSITORY) ? `<p><a href="https://github.com/${escapeHtml(env.FEEDBACK_GITHUB_REPOSITORY)}/issues/${job.issue_number}">查看 Issue</a></p>` : ""}`);
    }
    const draft = JSON.parse(job.draft!) as Draft;
    return page(`<h2>${escapeHtml(draft.title)}</h2><p>筛查理由：${escapeHtml(draft.reason)}</p><pre>${escapeHtml(buildIssueBody(draft, job.page, job.id))}</pre><form method="post" action="${escapeHtml(url.pathname)}"><input type="hidden" name="token" value="${escapeHtml(token)}"><button name="action" value="create">确认创建 Issue</button><button name="action" value="ignore">忽略</button></form><p>暂缓处理可直接关闭页面，候选内容会保留。</p>`);
  } catch (error) {
    if (error instanceof HttpError) return page(`<p>${escapeHtml(error.message)}</p>`, error.status);
    console.error(JSON.stringify({ event: "feedback_review_failed" }));
    return page("<p>暂时无法处理，请稍后重试。</p>", 500);
  }
}
