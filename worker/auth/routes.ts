import { clearSessionCookie, getSessionToken, renewSessionCookie, serializeSessionCookie } from "./cookies";
import { getCurrentAccount, type CurrentAccount } from "./current-user";
import { hashPassword, verifyPassword } from "./password";
import { nextLoginAttempt, type LoginAttemptState } from "./login-rate-limit";
import {
  createSessionToken,
  hashSessionToken,
  sessionExpiresAt,
} from "./session";
import {
  errorResponse,
  HttpError,
  readJsonObject,
  requireSameOrigin,
} from "../http";

const DUMMY_PASSWORD_HASH =
  "pbkdf2_sha256$100000$AQIDBAUGBwgJCgsMDQ4PEA==$3w+Zx+rvyNW2SGDzsT/F+T2agV9Z1ePCxdBFDnpqnBE=";

interface AccountRow {
  id: string;
  role: CurrentAccount["role"];
  identifier: string;
  display_name: string;
  password_hash: string;
  group_number: number | null;
  is_group_leader: number | null;
}

export function loginSource(request: Request): string {
  return request.headers.get("CF-Connecting-IP")?.trim() || "unknown";
}

async function readLoginRateLimit(
  db: D1Database,
  identifier: string,
  source: string,
): Promise<LoginAttemptState | null> {
  const row = await db.prepare(
    `SELECT failure_count AS failureCount, window_started_at AS windowStartedAt,
            locked_until AS lockedUntil
     FROM login_rate_limits WHERE identifier = ?1 AND source = ?2`,
  ).bind(identifier, source).first<LoginAttemptState>();
  return row ?? null;
}

async function assertLoginAllowed(
  db: D1Database,
  identifier: string,
  source: string,
  now = new Date(),
): Promise<void> {
  const state = await readLoginRateLimit(db, identifier, source);
  if (state?.lockedUntil && state.lockedUntil > now.toISOString()) {
    throw new HttpError(429, "登录失败次数过多，请稍后再试");
  }
}

async function recordLoginFailure(
  db: D1Database,
  identifier: string,
  source: string,
  now = new Date(),
): Promise<boolean> {
  const next = nextLoginAttempt(await readLoginRateLimit(db, identifier, source), now);
  await db.prepare(
    `INSERT INTO login_rate_limits (
       identifier, source, failure_count, window_started_at, locked_until, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(identifier, source) DO UPDATE SET
       failure_count = excluded.failure_count,
       window_started_at = excluded.window_started_at,
       locked_until = excluded.locked_until,
       updated_at = excluded.updated_at`,
  ).bind(
    identifier, source, next.state.failureCount, next.state.windowStartedAt,
    next.state.lockedUntil, now.toISOString(),
  ).run();
  return next.blocked;
}

async function clearLoginFailures(
  db: D1Database,
  identifier: string,
  source: string,
): Promise<void> {
  await db.prepare(
    "DELETE FROM login_rate_limits WHERE identifier = ?1 AND source = ?2",
  ).bind(identifier, source).run();
}

function accountJson(account: CurrentAccount) {
  return {
    id: account.id,
    role: account.role,
    identifier: account.identifier,
    displayName: account.displayName,
    ...(account.readOnly ? { readOnly: true } : {}),
    ...(account.role === "student" ? {
      groupNumber: account.groupNumber,
      isGroupLeader: account.isGroupLeader ?? false,
    } : {}),
  };
}

function requiredString(
  body: Record<string, unknown>,
  key: string,
): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, "请完整填写登录信息");
  }
  return value.trim();
}

export function readNewPassword(body: Record<string, unknown>): string {
  const password = requiredString(body, "newPassword");
  if (password.length < 8) {
    throw new HttpError(400, "新密码至少需要 8 个字符");
  }
  return password;
}

export function auditStatement(
  db: D1Database,
  event: {
    actorId: string | null;
    action: string;
    targetType?: string;
    targetId: string | null;
    result: "success" | "failure";
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
  },
  onlyIfPreviousChanged = false,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_events (
         id, actor_account_id, action, target_type, target_id, result,
         before_json, after_json, metadata_json
       ) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9${onlyIfPreviousChanged ? " WHERE changes() = 1" : ""}`,
    )
    .bind(
      crypto.randomUUID(),
      event.actorId,
      event.action,
      event.targetType ?? "account",
      event.targetId,
      event.result,
      event.before ? JSON.stringify(event.before) : null,
      event.after ? JSON.stringify(event.after) : null,
      event.metadata ? JSON.stringify(event.metadata) : null,
    );
}

async function createSession(
  db: D1Database,
  account: CurrentAccount,
  action: string,
  extraStatements: D1PreparedStatement[] = [],
): Promise<{ token: string; statements: D1PreparedStatement[] }> {
  const token = createSessionToken();
  const tokenHash = await hashSessionToken(token);
  const now = new Date().toISOString();
  const statements = [
    ...extraStatements,
    db
      .prepare(
        `INSERT INTO sessions (
           id, account_id, token_hash, expires_at, last_seen_at
         ) VALUES (?1, ?2, ?3, ?4, ?5)`,
      )
      .bind(
        crypto.randomUUID(),
        account.id,
        tokenHash,
        sessionExpiresAt(),
        now,
      ),
    auditStatement(db, {
      actorId: account.id,
      action,
      targetId: account.id,
      result: "success",
    }),
  ];

  return { token, statements };
}

async function login(request: Request, env: Env): Promise<Response> {
  requireSameOrigin(request);
  const body = await readJsonObject(request);
  const identifier = requiredString(body, "identifier").toLowerCase();
  const password = requiredString(body, "password");
  const source = loginSource(request);
  await assertLoginAllowed(env.DB, identifier, source);
  const row = await env.DB.prepare(
    `SELECT accounts.id, accounts.role, accounts.identifier,
            accounts.display_name, accounts.password_hash,
            students.group_number, students.is_group_leader
     FROM accounts
     LEFT JOIN students ON students.account_id = accounts.id
     WHERE accounts.identifier = ?1
       AND (accounts.is_active = 1 OR accounts.id = 'classdesk-preview')`,
  )
    .bind(identifier)
    .first<AccountRow>();
  const passwordMatches = await verifyPassword(
    password,
    row?.password_hash ?? DUMMY_PASSWORD_HASH,
  );

  if (!row || !passwordMatches) {
    const blocked = await recordLoginFailure(env.DB, identifier, source);
    await auditStatement(env.DB, {
      actorId: null,
      action: "auth.login",
      targetId: row?.id ?? null,
      result: "failure",
    }).run();
    if (blocked) throw new HttpError(429, "登录失败次数过多，请稍后再试");
    throw new HttpError(401, "账号或密码错误");
  }

  await clearLoginFailures(env.DB, identifier, source);

  const account: CurrentAccount = {
    id: row.id,
    role: row.role,
    identifier: row.identifier,
    displayName: row.display_name,
    ...(row.id === "classdesk-preview" ? { readOnly: true } : {}),
    ...(row.role === "student" ? {
      groupNumber: row.group_number ?? undefined,
      isGroupLeader: row.is_group_leader === 1,
    } : {}),
  };
  const session = await createSession(env.DB, account, "auth.login");
  await env.DB.batch(session.statements);

  return Response.json(
    { account: accountJson(account) },
    { headers: { "Set-Cookie": serializeSessionCookie(session.token) } },
  );
}

async function me(request: Request, env: Env): Promise<Response> {
  const account = await getCurrentAccount(env.DB, request);
  if (!account) {
    throw new HttpError(401, "请先登录");
  }
  const cookie = renewSessionCookie(request);
  return Response.json(
    { account: accountJson(account) },
    cookie ? { headers: { "Set-Cookie": cookie } } : undefined,
  );
}

async function logout(request: Request, env: Env): Promise<Response> {
  requireSameOrigin(request);
  const token = getSessionToken(request);
  const account = await getCurrentAccount(env.DB, request);

  if (token) {
    const tokenHash = await hashSessionToken(token);
    const now = new Date().toISOString();
    const statements = [
      env.DB.prepare(
        "UPDATE sessions SET revoked_at = ?1 WHERE token_hash = ?2 AND revoked_at IS NULL",
      ).bind(now, tokenHash),
    ];
    if (account) {
      statements.push(
        auditStatement(env.DB, {
          actorId: account.id,
          action: "auth.logout",
          targetId: account.id,
          result: "success",
        }),
      );
    }
    await env.DB.batch(statements);
  }

  return Response.json(
    { ok: true },
    { headers: { "Set-Cookie": clearSessionCookie() } },
  );
}

async function changePassword(request: Request, env: Env): Promise<Response> {
  requireSameOrigin(request);
  const account = await getCurrentAccount(env.DB, request);
  if (!account) {
    throw new HttpError(401, "请先登录");
  }

  const body = await readJsonObject(request);
  const currentPassword = requiredString(body, "currentPassword");
  const newPassword = readNewPassword(body);
  const row = await env.DB.prepare(
    "SELECT password_hash FROM accounts WHERE id = ?1",
  )
    .bind(account.id)
    .first<{ password_hash: string }>();

  if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
    throw new HttpError(400, "当前密码错误");
  }

  const newHash = await hashPassword(newPassword);
  const now = new Date().toISOString();
  const replacement = await createSession(
    env.DB,
    account,
    "auth.password_change",
    [
      env.DB.prepare(
        `UPDATE accounts
         SET password_hash = ?1, password_changed_at = ?2, updated_at = ?2
         WHERE id = ?3`,
      ).bind(newHash, now, account.id),
      env.DB.prepare(
        "UPDATE sessions SET revoked_at = ?1 WHERE account_id = ?2 AND revoked_at IS NULL",
      ).bind(now, account.id),
    ],
  );
  await env.DB.batch(replacement.statements);

  return Response.json(
    { account: accountJson(account) },
    { headers: { "Set-Cookie": serializeSessionCookie(replacement.token) } },
  );
}

export async function handleAuthRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const { pathname } = new URL(request.url);

  try {
    if (pathname === "/api/auth/login" && request.method === "POST") {
      return await login(request, env);
    }
    if (pathname === "/api/auth/me" && request.method === "GET") {
      return await me(request, env);
    }
    if (pathname === "/api/auth/logout" && request.method === "POST") {
      return await logout(request, env);
    }
    if (
      pathname === "/api/auth/change-password" &&
      request.method === "POST"
    ) {
      return await changePassword(request, env);
    }
    if (pathname.startsWith("/api/auth/")) {
      return Response.json({ error: "请求方法或地址无效" }, { status: 405 });
    }
    return null;
  } catch (error) {
    return errorResponse(error);
  }
}
