import { buildIssueBody, escapeHtml, parseDraft, reviewToken } from "./domain";
import type { Draft } from "./domain";
import { issueUrl, listIssues, modelPayload, postIssue, ProviderError, reservedTokens, screenFeedback } from "./api";

export type FeedbackJob = {
  id: string; description: string; page: string; status: string; draft: string | null;
  ai_attempts: number; issue_attempts: number; mail_attempts: number; mail_sent_at: string | null;
  review_expires_at: string | null; issue_number: number | null; issue_url: string | null;
  created_at: string; updated_at: string; last_error: string | null;
  lease_until: string | null; next_attempt_at: string | null;
};

export type FeedbackTask = { id: string; step: "process" | "notify"; status?: string };

const HOUR = 3600000;
const NOTIFIABLE = "'candidate', 'issued', 'duplicate', 'failed', 'uncertain'";
const notificationStates = ["candidate", "issued", "duplicate", "failed", "uncertain"];

function retryInterval(env: Env, attempts: number) {
  return env.FEEDBACK_QUEUE ? Math.min(60 * 2 ** Math.max(0, attempts - 1), 240) * 1000 : HOUR;
}

async function publishTask(env: Env, task: FeedbackTask): Promise<boolean> {
  if (env.FEEDBACK_AI_ENABLED !== "true" || !env.FEEDBACK_QUEUE) return false;
  try { await env.FEEDBACK_QUEUE.send(task); return true; }
  catch { console.error(JSON.stringify({ event: "feedback_publish_failed", id: task.id, step: task.step })); return false; }
}

export function enqueueFeedback(env: Env, id: string) {
  return publishTask(env, { id, step: "process" });
}

export function queueFeedbackStatement(db: D1Database, id: string, description: string, page: string, now: string): D1PreparedStatement {
  return db.prepare(`INSERT INTO feedback_triage (id, description, page, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)`)
    .bind(id, description, page, now);
}

export async function feedbackIdentities(db: D1Database): Promise<string[]> {
  const { results } = await db.prepare("SELECT display_name, identifier, email, student_number FROM accounts").all<{ display_name: string; identifier: string; email: string | null; student_number: string | null }>();
  return results.flatMap((account) => [account.display_name, account.identifier, account.email, account.student_number]).filter((item): item is string => !!item);
}

export function feedbackPage(page: string) {
  return ["任务", "考勤", "今日考勤", "学生管理", "完成率台账", "设置", "工作台", "作业", "回收站", "账号设置",
    "练习", "测试", "考勤签到", "本组提交情况", "任务管理", "提交情况", "请假记录"].includes(page) ? page : "工作台";
}

function configured(env: Env) {
  return env.FEEDBACK_AI_ENABLED === "true" && env.GLM_API_KEY && env.GLM_MODEL && env.FEEDBACK_GITHUB_TOKEN && env.FEEDBACK_GITHUB_REPOSITORY && env.FEEDBACK_REVIEW_SECRET && env.FEEDBACK_REVIEW_SECRET.length >= 32 && env.FEEDBACK_PUBLIC_ORIGIN && env.FEEDBACK_FROM && env.FEEDBACK_TO && env.FEEDBACK_EMAIL;
}

function publicOrigin(env: Env) {
  const url = new URL(env.FEEDBACK_PUBLIC_ORIGIN!);
  if (url.protocol !== "https:" || url.origin !== env.FEEDBACK_PUBLIC_ORIGIN) throw new ProviderError("review_configuration");
  return url.origin;
}

async function sendMail(env: Env, subject: string, text: string, html?: string) {
  await env.FEEDBACK_EMAIL!.send({ from: { email: env.FEEDBACK_FROM!, name: "ClassDesk" }, to: env.FEEDBACK_TO!, subject, text,
    html: html ?? `<pre style="white-space:pre-wrap;font-family:system-ui;line-height:1.7">${escapeHtml(text)}</pre>` });
}

async function reserveAllowance(db: D1Database, now: Date, tokens: number) {
  const local = new Date(now.valueOf() + 8 * HOUR).toISOString();
  const day = local.slice(0, 10); const month = local.slice(0, 7);
  const reserved = await db.prepare(`INSERT INTO app_settings (key, value, updated_at)
    VALUES ('feedback.ai.usage', json_object('day', ?1, 'month', ?2, 'count', 1, 'tokens', ?3), ?4)
    ON CONFLICT(key) DO UPDATE SET value = json_object('day', ?1, 'month', ?2,
      'count', CASE WHEN json_extract(value, '$.day') = ?1 THEN json_extract(value, '$.count') + 1 ELSE 1 END,
      'tokens', CASE WHEN json_extract(value, '$.month') = ?2 THEN json_extract(value, '$.tokens') + ?3 ELSE ?3 END), updated_at = ?4
    WHERE (json_extract(value, '$.day') != ?1 OR json_extract(value, '$.count') < 20)
      AND (json_extract(value, '$.month') != ?2 OR json_extract(value, '$.tokens') + ?3 <= 2000000)
    RETURNING key`).bind(day, month, tokens, now.toISOString()).first<{ key: string }>();
  return reserved ? month : null;
}

async function warnPaused(env: Env, reason: string, now: Date, hours: number) {
  const previous = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'feedback.ai.pause_reason'").first<{ value: string }>();
  await env.DB.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('feedback.ai.pause', ?1, ?2)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .bind(new Date(now.valueOf() + hours * HOUR).toISOString(), now.toISOString()).run();
  if (previous?.value !== reason) {
    try {
      await sendMail(env, "[ClassDesk] 反馈 AI 处理已暂停", `原因：${reason}\n反馈已保留，邮件通知和已确认候选的创建继续独立处理。暂停期间不会反复调用 GLM；到期后尝试恢复。`);
      await env.DB.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('feedback.ai.pause_reason', ?1, ?2)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(reason, now.toISOString()).run();
    } catch { console.error(JSON.stringify({ event: "feedback_pause_mail_failed" })); }
  }
}

async function issueFeedback(env: Env, job: FeedbackJob, now: Date) {
  const stamp = now.toISOString();
  const claim = await env.DB.prepare(`UPDATE feedback_triage SET status = 'creating', lease_until = ?1, updated_at = ?2, issue_attempts = issue_attempts + 1
    WHERE id = ?3 AND status = 'ready' AND (next_attempt_at IS NULL OR next_attempt_at <= ?2)
      RETURNING id`).bind(new Date(now.valueOf() + 5 * 60000).toISOString(), stamp, job.id).first();
  if (!claim) return;
  let posted = false;
  try {
    const issues = await listIssues(env, "all", job.created_at);
    const existing = issues.find((issue) => (issue.body ?? "").includes(`<!-- classdesk-feedback:${job.id} -->`));
    let number = existing?.number;
    if (!number) {
      const identities = await feedbackIdentities(env.DB);
      const draft = parseDraft(job.draft!, [], identities);
      posted = true;
      number = await postIssue(env, draft.title, buildIssueBody(draft, job.page, job.id), draft.kind);
    }
    await env.DB.prepare(`UPDATE feedback_triage SET status = 'issued', issue_number = ?1, issue_url = ?2, last_error = NULL,
      lease_until = NULL, mail_sent_at = NULL, mail_attempts = 0, next_attempt_at = NULL, updated_at = ?3 WHERE id = ?4 AND status = 'creating'`)
      .bind(number, issueUrl(env, number), stamp, job.id).run();
  } catch (error) {
    // A definitive rejection created nothing; lost responses and server errors may have.
    const uncertain = posted && !(error instanceof ProviderError && /^github_create_(400|401|403|404|410|422|429)$/.test(error.code));
    const status = uncertain ? "uncertain" : job.issue_attempts + 1 >= 3 ? "failed" : "ready";
    await env.DB.prepare(`UPDATE feedback_triage SET status = ?1, last_error = ?2, lease_until = NULL, next_attempt_at = ?3, updated_at = ?4
      WHERE id = ?5 AND status = 'creating'`).bind(status, uncertain ? "github_result_uncertain" : error instanceof ProviderError ? error.code : "github_read_failed", new Date(now.valueOf() + retryInterval(env, job.issue_attempts + 1)).toISOString(), stamp, job.id).run();
  }
}

async function reconcileIssue(env: Env, job: FeedbackJob, now: Date) {
  try {
    const issues = await listIssues(env, "all", job.created_at);
    const existing = issues.find((issue) => (issue.body ?? "").includes(`<!-- classdesk-feedback:${job.id} -->`));
    if (existing) await env.DB.prepare(`UPDATE feedback_triage SET status = 'issued', issue_number = ?1, issue_url = ?2,
      last_error = NULL, mail_sent_at = NULL, mail_attempts = 0, next_attempt_at = NULL, updated_at = ?3 WHERE id = ?4 AND status = 'uncertain'`)
      .bind(existing.number, issueUrl(env, existing.number), now.toISOString(), job.id).run();
    else await env.DB.prepare("UPDATE feedback_triage SET next_attempt_at = ?1 WHERE id = ?2 AND status = 'uncertain'")
      .bind(new Date(now.valueOf() + 24 * HOUR).toISOString(), job.id).run();
  } catch {
    await env.DB.prepare("UPDATE feedback_triage SET next_attempt_at = ?1 WHERE id = ?2 AND status = 'uncertain'")
      .bind(new Date(now.valueOf() + 24 * HOUR).toISOString(), job.id).run();
  }
}

async function notifyJob(env: Env, now: Date, id?: string, status?: string) {
  const job = await env.DB.prepare(`SELECT * FROM feedback_triage WHERE status IN (${NOTIFIABLE}) AND mail_sent_at IS NULL
    AND mail_attempts < 3 AND (lease_until IS NULL OR lease_until <= ?1)
    AND (?2 IS NULL OR id = ?2) AND (?3 IS NULL OR status = ?3)
    ORDER BY created_at LIMIT 1`).bind(now.toISOString(), id ?? null, status ?? null).first<FeedbackJob>();
  if (!job) return;
  const claim = await env.DB.prepare(`UPDATE feedback_triage SET lease_until = ?1, mail_attempts = mail_attempts + 1
    WHERE id = ?2 AND status = ?4 AND mail_sent_at IS NULL AND mail_attempts < 3
      AND (lease_until IS NULL OR lease_until <= ?3) RETURNING id`)
    .bind(new Date(now.valueOf() + 5 * 60000).toISOString(), job.id, now.toISOString(), job.status).first();
  if (!claim) return;
  try {
    let text: string; let html: string | undefined;
    const identities = await feedbackIdentities(env.DB);
    const draft = job.draft ? parseDraft(job.draft, job.issue_number ? [job.issue_number] : [], identities) : null;
    if (job.status === "candidate" && draft) {
      const token = await reviewToken(env.FEEDBACK_REVIEW_SECRET!, job.id, job.review_expires_at!);
      const link = `${publicOrigin(env)}/api/feedback/review/${encodeURIComponent(job.id)}?token=${token}`;
      const summary = [`候选问题：${draft.title}`, `筛查理由：${draft.reason}`, "", buildIssueBody(draft, job.page, job.id)].join("\n");
      text = `${summary}\n\n确认或忽略：${link}\n链接 7 天内有效；打开链接不会创建 Issue，需在页面中确认。已登录班长可处理过期候选。`;
      html = `<pre style="white-space:pre-wrap;font-family:system-ui;line-height:1.7">${escapeHtml(summary)}</pre><p><a href="${escapeHtml(link)}">查看草稿并确认 / 忽略</a></p><p>链接 7 天内有效；打开链接不会创建 Issue。</p>`;
    } else if (job.status === "issued" || job.status === "duplicate") {
      text = `${job.status === "issued" ? "Issue 已创建" : "反馈已关联现有问题"}：${draft?.title ?? "反馈问题"}\n${job.issue_url}\n匿名反馈编号：${job.id}`;
    } else {
      text = `反馈编号：${job.id}\n${job.status === "uncertain" ? "GitHub 创建结果尚未确认，系统只查询结果，不会重复创建。请检查目标仓库。" : "处理连续失败，反馈和草稿已保留，需要检查 API 配置或服务状态。"}\n状态：${job.last_error ?? "待核查"}`;
    }
    await sendMail(env, `[ClassDesk] ${job.status === "candidate" ? "候选问题待确认" : job.status === "issued" ? "Issue 已创建" : "反馈处理结果"}`, text, html);
    await env.DB.prepare("UPDATE feedback_triage SET mail_sent_at = ?1, lease_until = NULL WHERE id = ?2 AND status = ?3").bind(now.toISOString(), job.id, job.status).run();
  } catch (error) {
    await env.DB.prepare("UPDATE feedback_triage SET lease_until = ?1 WHERE id = ?2 AND status = ?3").bind(new Date(now.valueOf() + retryInterval(env, job.mail_attempts + 1)).toISOString(), job.id, job.status).run();
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    const safeCode = ["E_VALIDATION_ERROR", "E_SENDER_NOT_VERIFIED", "E_RECIPIENT_NOT_ALLOWED", "E_RECIPIENT_SUPPRESSED", "E_DELIVERY_FAILED", "E_RATE_LIMIT_EXCEEDED", "E_DAILY_LIMIT_EXCEEDED", "E_INTERNAL_SERVER_ERROR"].includes(String(code)) ? code : "unknown";
    console.error(JSON.stringify({ event: "feedback_triage_mail_failed", id: job.id, error: safeCode }));
  }
}

export async function processFeedbackQueue(env: Env, now = new Date(), task?: FeedbackTask): Promise<void> {
  if (!configured(env)) return;
  publicOrigin(env);
  const stamp = now.toISOString();
  if (task?.step === "notify") { await notifyJob(env, now, task.id, task.status); return; }
  // A crashed screening can retry; a crashed create may already have reached GitHub.
  if (!task) await env.DB.prepare(`UPDATE feedback_triage SET status = CASE WHEN status = 'creating' THEN 'uncertain'
    WHEN ai_attempts >= 3 THEN 'failed' ELSE 'pending' END, lease_until = NULL, updated_at = ?1
    WHERE status IN ('screening', 'creating') AND lease_until <= ?1`).bind(stamp).run();
  if (!task && env.FEEDBACK_QUEUE) { await dispatchFeedbackTasks(env, now); return; }
  const job = await env.DB.prepare(`SELECT * FROM feedback_triage WHERE status IN ('pending', 'ready', 'uncertain')
    AND (next_attempt_at IS NULL OR next_attempt_at <= ?1)
    AND (?2 IS NULL OR id = ?2)
    ORDER BY CASE status WHEN 'ready' THEN 0 WHEN 'uncertain' THEN 1 ELSE 2 END, created_at, id LIMIT 1`).bind(stamp, task?.id ?? null).first<FeedbackJob>();
  if (job?.status === "ready") await issueFeedback(env, job, now);
  else if (job?.status === "uncertain") await reconcileIssue(env, job, now);
  else if (job?.status === "pending") {
    const paused = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'feedback.ai.pause'").first<{ value: string }>();
    if (!paused || paused.value <= stamp) {
      const claim = await env.DB.prepare(`UPDATE feedback_triage SET status = 'screening', lease_until = ?1, updated_at = ?2
        WHERE id = ?3 AND status = 'pending' RETURNING id`).bind(new Date(now.valueOf() + 5 * 60000).toISOString(), stamp, job.id).first();
      if (claim) {
        let attempted = false;
        let stage = "identities";
        try {
          const identities = await feedbackIdentities(env.DB);
          // Check allowance before any external calls, even GitHub listing.
          const basicPayload = modelPayload(env, job.description, job.page, [], identities);
          stage = "allowance_read";
          const allowance = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'feedback.ai.usage'").first<{ value: string }>();
          const usage = allowance ? JSON.parse(allowance.value) as { day: string; month: string; count: number; tokens: number } : null;
          const day = new Date(now.valueOf() + 8 * HOUR).toISOString().slice(0, 10);
          if (usage && ((usage.day === day && usage.count >= 20) || (usage.month === day.slice(0, 7) && usage.tokens + reservedTokens(basicPayload) > 2000000))) {
            await env.DB.prepare("UPDATE feedback_triage SET status = 'pending', lease_until = NULL WHERE id = ?1 AND status = 'screening'").bind(job.id).run();
            await warnPaused(env, "达到每日尝试或每月 token 上限", now, 24);
          } else {
            stage = "github_read";
            const issues = await listIssues(env, "open");
            const payload = modelPayload(env, job.description, job.page, issues, identities);
            const reservation = reservedTokens(payload);
            stage = "allowance_reserve";
            const month = await reserveAllowance(env.DB, now, reservation);
            if (!month) {
              await env.DB.prepare("UPDATE feedback_triage SET status = 'pending', lease_until = NULL WHERE id = ?1 AND status = 'screening'").bind(job.id).run();
              await warnPaused(env, "达到每日尝试或每月 token 上限", now, 24);
            } else {
              attempted = true;
              await env.DB.prepare("UPDATE feedback_triage SET ai_attempts = ai_attempts + 1 WHERE id = ?1 AND status = 'screening'").bind(job.id).run();
              stage = "glm";
              const { draft, tokens } = await screenFeedback(env, payload, issues, identities);
              stage = "draft_store";
              await env.DB.prepare("DELETE FROM app_settings WHERE key IN ('feedback.ai.pause', 'feedback.ai.pause_reason')").run();
              if (tokens !== null) await env.DB.prepare(`UPDATE app_settings SET value = json_set(value, '$.tokens', json_extract(value, '$.tokens') - ?1)
                WHERE key = 'feedback.ai.usage' AND json_extract(value, '$.month') = ?2`).bind(reservation - tokens, month).run();
              const status = { auto: "ready", candidate: "candidate", duplicate: "duplicate", ignore: "ignored" }[draft.decision];
              await env.DB.prepare(`UPDATE feedback_triage SET status = ?1, draft = ?2, review_expires_at = ?3,
                issue_number = ?4, issue_url = ?5, lease_until = NULL, next_attempt_at = NULL, last_error = NULL, updated_at = ?6 WHERE id = ?7 AND status = 'screening'`)
                .bind(status, JSON.stringify(draft), new Date(now.valueOf() + 7 * 24 * HOUR).toISOString(), draft.duplicateNumber,
                  draft.duplicateNumber ? issueUrl(env, draft.duplicateNumber) : null, stamp, job.id).run();
              if (status === "ready" && !task) await issueFeedback(env, { ...job, status, draft: JSON.stringify(draft) }, now);
            }
          }
        } catch (error) {
          const category = error instanceof Error && ["TypeError", "Error", "AbortError", "TimeoutError"].includes(error.name) ? error.name : "unknown";
          const errorCode = error instanceof ProviderError ? error.code : `screening_${stage}_${category}`;
          console.error(JSON.stringify({ event: "feedback_screening_failed", id: job.id, stage,
            error: errorCode }));
          const quota = error instanceof ProviderError && error.quota;
          const attempts = job.ai_attempts + (attempted ? 1 : 0);
          await env.DB.prepare(`UPDATE feedback_triage SET status = ?1, lease_until = NULL, next_attempt_at = ?2, last_error = ?3,
            ai_attempts = CASE WHEN ?4 THEN MAX(ai_attempts - 1, 0) ELSE ai_attempts + ?7 END, updated_at = ?5 WHERE id = ?6 AND status = 'screening'`)
            .bind(quota || (attempted ? attempts : attempts + 1) < 3 ? "pending" : "failed", new Date(now.valueOf() + retryInterval(env, attempted ? attempts : attempts + 1)).toISOString(), errorCode, quota ? 1 : 0, stamp, job.id, attempted ? 0 : 1).run();
          if (quota) await warnPaused(env, "GLM 普通 API 额度不足", now, 24);
        }
      }
    }
  }
  if (!task) await notifyJob(env, now);
}

async function dispatchFeedbackTasks(env: Env, now: Date) {
  const stamp = now.toISOString();
  const pause = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'feedback.ai.pause'").first<{ value: string }>();
  const { results: jobs } = await env.DB.prepare(`SELECT id FROM feedback_triage WHERE status IN ('pending','ready','uncertain')
    AND (next_attempt_at IS NULL OR next_attempt_at <= ?1)
    AND (status != 'pending' OR ?2 IS NULL OR ?2 <= ?1)
    ORDER BY CASE status WHEN 'ready' THEN 0 WHEN 'uncertain' THEN 1 ELSE 2 END, created_at, id LIMIT 20`).bind(stamp, pause?.value ?? null).all<{ id: string }>();
  const { results: notifications } = await env.DB.prepare(`SELECT id,status FROM feedback_triage
    WHERE status IN (${NOTIFIABLE}) AND mail_sent_at IS NULL AND mail_attempts < 3
    AND (lease_until IS NULL OR lease_until <= ?1) ORDER BY created_at,id LIMIT 20`).bind(stamp).all<{ id: string; status: string }>();
  const tasks: Array<{ body: FeedbackTask }> = [
    ...jobs.map(({ id }) => ({ body: { id, step: "process" as const } })),
    ...notifications.map(({ id, status }) => ({ body: { id, step: "notify" as const, status } })),
  ];
  if (tasks.length) await env.FEEDBACK_QUEUE!.sendBatch(tasks);
}

function isFeedbackTask(value: unknown): value is FeedbackTask {
  if (!value || typeof value !== "object") return false;
  const task = value as Record<string, unknown>;
  return typeof task.id === "string" && /^[\w-]{1,80}$/.test(task.id)
    && (task.step === "process" || task.step === "notify")
    && (task.step !== "notify" || (typeof task.status === "string" && notificationStates.includes(task.status)));
}

export async function handleFeedbackTasks(batch: MessageBatch<unknown>, env: Env, now = new Date()): Promise<void> {
  if (!configured(env) || !env.FEEDBACK_QUEUE) { batch.ackAll(); return; }
  for (const message of batch.messages) {
    const task = message.body;
    if (!isFeedbackTask(task)) { message.ack(); continue; }
    try {
      await processFeedbackQueue(env, now, task);
      const job = await env.DB.prepare("SELECT * FROM feedback_triage WHERE id = ?1").bind(task.id).first<FeedbackJob>();
      if (!job) { message.ack(); continue; }
      if (task.step === "notify") {
        if (job.status !== task.status || job.mail_sent_at || job.mail_attempts >= 3) message.ack();
        else message.retry({ delaySeconds: Math.max(1, Math.ceil((Date.parse(job.lease_until ?? now.toISOString()) - now.valueOf()) / 1000)) });
        continue;
      }
      if (notificationStates.includes(job.status) && !job.mail_sent_at && job.mail_attempts < 3) {
        if (!await publishTask(env, { id: job.id, step: "notify", status: job.status })) { message.retry({ delaySeconds: 60 }); continue; }
      }
      const due = job.next_attempt_at ? Date.parse(job.next_attempt_at) - now.valueOf() : 0;
      if (job.status === "ready" && due <= 0) {
        if (await enqueueFeedback(env, job.id)) message.ack(); else message.retry({ delaySeconds: 60 });
      } else if (["pending", "ready", "uncertain"].includes(job.status)) {
        const pause = job.status === "pending" ? await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'feedback.ai.pause'").first<{ value: string }>() : null;
        if ((pause && Date.parse(pause.value) > now.valueOf()) || due >= HOUR) message.ack();
        else message.retry({ delaySeconds: Math.max(1, Math.ceil((due || 60000) / 1000)) });
      } else message.ack();
    } catch {
      console.error(JSON.stringify({ event: "feedback_task_failed", id: task.id, step: task.step }));
      message.retry({ delaySeconds: 60 });
    }
  }
}
