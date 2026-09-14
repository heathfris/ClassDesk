import { hashSessionToken, sessionExpiresAt } from "./session";

import { getSessionToken } from "./cookies";

export type AccountRole = "owner" | "teacher" | "student";

export interface CurrentAccount {
  id: string;
  role: AccountRole;
  identifier: string;
  displayName: string;
}

interface AccountRow {
  id: string;
  role: AccountRole;
  identifier: string;
  display_name: string;
  session_id: string;
}

export async function getCurrentAccount(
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
              accounts.display_name, sessions.id AS session_id
       FROM sessions
       JOIN accounts ON accounts.id = sessions.account_id
       WHERE sessions.token_hash = ?1
         AND sessions.revoked_at IS NULL
         AND sessions.expires_at > ?2
         AND accounts.is_active = 1`,
    )
    .bind(tokenHash, now)
    .first<AccountRow>();

  if (!row) {
    return null;
  }

  await db
    .prepare(
      "UPDATE sessions SET last_seen_at = ?1, expires_at = ?2 WHERE id = ?3",
    )
    .bind(now, sessionExpiresAt(), row.session_id)
    .run();

  return {
    id: row.id,
    role: row.role,
    identifier: row.identifier,
    displayName: row.display_name,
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
