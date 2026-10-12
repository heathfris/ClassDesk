import { hashSessionToken, sessionExpiresAt } from "./session";

import { getSessionToken } from "./cookies";

export type AccountRole = "owner" | "teacher" | "student";

export interface CurrentAccount {
  id: string;
  role: AccountRole;
  identifier: string;
  displayName: string;
  groupNumber?: number;
  isGroupLeader?: boolean;
  readOnly?: boolean;
}

const SESSION_RENEWAL_INTERVAL_MS = 60 * 60 * 1000;

interface AccountRow {
  id: string;
  role: AccountRole;
  identifier: string;
  display_name: string;
  session_id: string;
  group_number: number | null;
  is_group_leader: number | null;
  last_seen_at: string;
}

// The entry guard and individual route share one authenticated snapshot per request.
const requestAccounts = new WeakMap<Request, { db: D1Database; account: Promise<CurrentAccount | null> }>();

export async function getCurrentAccount(
  db: D1Database,
  request: Request,
): Promise<CurrentAccount | null> {
  const cached = requestAccounts.get(request);
  if (cached?.db === db) return cached.account;
  const account = readCurrentAccount(db, request);
  requestAccounts.set(request, { db, account });
  return account;
}

async function readCurrentAccount(
  db: D1Database,
  request: Request,
): Promise<CurrentAccount | null> {
  const token = getSessionToken(request);
  if (!token) {
    return null;
  }

  const tokenHash = await hashSessionToken(token);
  const now = new Date().toISOString();
  const row = await db
    .prepare(
      `SELECT accounts.id, accounts.role, accounts.identifier,
              accounts.display_name, sessions.id AS session_id,
              sessions.last_seen_at,
              students.group_number, students.is_group_leader
       FROM sessions
       JOIN accounts ON accounts.id = sessions.account_id
       LEFT JOIN students ON students.account_id = accounts.id
       WHERE sessions.token_hash = ?1
         AND sessions.revoked_at IS NULL
         AND sessions.expires_at > ?2
         AND (accounts.is_active = 1 OR accounts.id = 'classdesk-preview')`,
    )
    .bind(tokenHash, now)
    .first<AccountRow>();

  if (!row) {
    return null;
  }

  if (Date.parse(now) - Date.parse(row.last_seen_at) >= SESSION_RENEWAL_INTERVAL_MS) {
    await db
      .prepare(
        "UPDATE sessions SET last_seen_at = ?1, expires_at = ?2 WHERE id = ?3",
      )
      .bind(now, sessionExpiresAt(), row.session_id)
      .run();
  }

  return {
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
}

export function requireRole(
  account: CurrentAccount,
  allowedRoles: readonly AccountRole[],
): Response | null {
  if (!allowedRoles.includes(account.role)) {
    return Response.json({ error: "没有权限执行此操作" }, { status: 403 });
  }
  return null;
}
