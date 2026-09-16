import {
  clearSessionCookie,
  getSessionToken,
  renewSessionCookie,
  serializeSessionCookie,
} from "../worker/auth/cookies";
import { hashPassword, verifyPassword } from "../worker/auth/password";
import {
  createSessionToken,
  hashSessionToken,
  sessionExpiresAt,
} from "../worker/auth/session";
import {
  errorResponse,
  HttpError,
  readJsonObject,
  requireSameOrigin,
} from "../worker/http";
import {
  changePassword as changeStoredPassword,
  createSession,
  logout as revokeSession,
  recordLoginFailure,
} from "./auth-store";
import {
  findCurrentAccount,
  findLoginAccount,
  type CloudBaseDatabase,
  type LoginAccount,
} from "./database";
import { handleAssignmentRequest } from "./assignments";
import { handleSubmissionRequest } from "./submissions";
import type { StorageBucket } from "./storage";

const DUMMY_PASSWORD_HASH =
  "pbkdf2_sha256$100000$AQIDBAUGBwgJCgsMDQ4PEA==$3w+Zx+rvyNW2SGDzsT/F+T2agV9Z1ePCxdBFDnpqnBE=";

function requiredString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, "请完整填写登录信息");
  }
  return value.trim();
}

function newPassword(body: Record<string, unknown>): string {
  const password = requiredString(body, "newPassword");
  if (password.length < 8) throw new HttpError(400, "新密码至少需要 8 个字符");
  return password;
}

function accountJson(account: LoginAccount) {
  return {
    id: account.id,
    role: account.role,
    identifier: account.identifier,
    displayName: account.displayName,
    ...(account.role === "student" ? {
      groupNumber: account.groupNumber,
      isGroupLeader: account.isGroupLeader ?? false,
    } : {}),
  };
}

async function login(request: Request, db: CloudBaseDatabase): Promise<Response> {
  requireSameOrigin(request);
  const body = await readJsonObject(request);
  const account = await findLoginAccount(db, requiredString(body, "identifier"));
  const passwordMatches = await verifyPassword(
    requiredString(body, "password"),
    account?.passwordHash ?? DUMMY_PASSWORD_HASH,
  );

  if (!account || !passwordMatches) {
    await recordLoginFailure(db, account?.id ?? null);
    throw new HttpError(401, "账号或密码错误");
  }

  const token = createSessionToken();
  const now = new Date().toISOString();
  await createSession(db, {
    sessionId: crypto.randomUUID(),
    accountId: account.id,
    tokenHash: await hashSessionToken(token),
    expiresAt: sessionExpiresAt(),
    now,
    action: "auth.login",
  });

  return Response.json(
    { account: accountJson(account) },
    { headers: { "Set-Cookie": serializeSessionCookie(token) } },
  );
}

async function currentAccount(request: Request, db: CloudBaseDatabase) {
  const token = getSessionToken(request);
  if (!token) return null;
  const now = new Date().toISOString();
  return findCurrentAccount(db, await hashSessionToken(token), now, sessionExpiresAt());
}

async function me(request: Request, db: CloudBaseDatabase): Promise<Response> {
  const account = await currentAccount(request, db);
  if (!account) throw new HttpError(401, "请先登录");
  const cookie = renewSessionCookie(request);
  return Response.json(
    { account: accountJson(account) },
    cookie ? { headers: { "Set-Cookie": cookie } } : undefined,
  );
}

async function logout(request: Request, db: CloudBaseDatabase): Promise<Response> {
  requireSameOrigin(request);
  const token = getSessionToken(request);
  if (token) {
    await revokeSession(db, await hashSessionToken(token), new Date().toISOString());
  }
  return Response.json(
    { ok: true },
    { headers: { "Set-Cookie": clearSessionCookie() } },
  );
}

async function changePassword(
  request: Request,
  db: CloudBaseDatabase,
): Promise<Response> {
  requireSameOrigin(request);
  const account = await currentAccount(request, db);
  if (!account) throw new HttpError(401, "请先登录");

  const body = await readJsonObject(request);
  if (!(await verifyPassword(requiredString(body, "currentPassword"), account.passwordHash))) {
    throw new HttpError(400, "当前密码错误");
  }

  const token = createSessionToken();
  const now = new Date().toISOString();
  await changeStoredPassword(db, {
    accountId: account.id,
    passwordHash: await hashPassword(newPassword(body)),
    now,
    sessionId: crypto.randomUUID(),
    tokenHash: await hashSessionToken(token),
    expiresAt: sessionExpiresAt(),
  });

  return Response.json(
    { account: accountJson(account) },
    { headers: { "Set-Cookie": serializeSessionCookie(token) } },
  );
}

export async function handleRequest(
  request: Request,
  db: CloudBaseDatabase,
  storage?: StorageBucket,
  environmentId = "",
): Promise<Response> {
  const { pathname } = new URL(request.url);

  try {
    if (request.method === "GET" && pathname === "/api/health") {
      return Response.json({ ok: true, service: "classdesk" });
    }
    if (request.method === "POST" && pathname === "/api/auth/login") {
      return await login(request, db);
    }
    if (request.method === "GET" && pathname === "/api/auth/me") {
      return await me(request, db);
    }
    if (request.method === "POST" && pathname === "/api/auth/logout") {
      return await logout(request, db);
    }
    if (request.method === "POST" && pathname === "/api/auth/change-password") {
      return await changePassword(request, db);
    }
    if (pathname.startsWith("/api/auth/")) {
      return Response.json({ error: "请求方法或地址无效" }, { status: 405 });
    }
    if (
      pathname === "/api/assignment-options"
      || pathname === "/api/assignment-submissions"
      || pathname === "/api/group-submissions"
      || pathname === "/api/assignments"
      || pathname.startsWith("/api/assignments/")
    ) {
      const account = await currentAccount(request, db);
      if (!account) throw new HttpError(401, "请先登录");
      if (pathname.includes("submission-uploads")) {
        if (!storage || !environmentId) throw new HttpError(503, "文件服务尚未配置");
        return await handleSubmissionRequest(request, db, storage, account, environmentId)
          ?? Response.json({ error: "上传地址无效" }, { status: 404 });
      }
      return await handleAssignmentRequest(request, db, account)
        ?? Response.json({ error: "任务地址无效" }, { status: 404 });
    }
    if (pathname.startsWith("/api/submission-uploads/")) {
      const account = await currentAccount(request, db);
      if (!account) throw new HttpError(401, "请先登录");
      if (!storage || !environmentId) throw new HttpError(503, "文件服务尚未配置");
      return await handleSubmissionRequest(request, db, storage, account, environmentId)
        ?? Response.json({ error: "上传地址无效" }, { status: 404 });
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}
