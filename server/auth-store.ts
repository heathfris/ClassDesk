interface RpcClient {
  rpc(name: string, parameters: Record<string, unknown>): Promise<{ error: unknown }>;
}

async function call(
  db: RpcClient,
  name: string,
  parameters: Record<string, unknown>,
): Promise<void> {
  const { error } = await db.rpc(name, parameters);
  if (error) throw error;
}

export interface SessionInput {
  sessionId: string;
  accountId: string;
  tokenHash: string;
  expiresAt: string;
  now: string;
  action: string;
}

export function createSession(db: RpcClient, input: SessionInput): Promise<void> {
  return call(db, "auth_create_session", {
    p_session_id: input.sessionId,
    p_account_id: input.accountId,
    p_token_hash: input.tokenHash,
    p_expires_at: input.expiresAt,
    p_last_seen_at: input.now,
    p_action: input.action,
  });
}

export function recordLoginFailure(
  db: RpcClient,
  accountId: string | null,
): Promise<void> {
  return call(db, "auth_record_login_failure", { p_account_id: accountId });
}

export function logout(db: RpcClient, tokenHash: string, now: string): Promise<void> {
  return call(db, "auth_logout", { p_token_hash: tokenHash, p_now: now });
}

export interface PasswordChangeInput {
  accountId: string;
  passwordHash: string;
  now: string;
  sessionId: string;
  tokenHash: string;
  expiresAt: string;
}

export function changePassword(
  db: RpcClient,
  input: PasswordChangeInput,
): Promise<void> {
  return call(db, "auth_change_password", {
    p_account_id: input.accountId,
    p_password_hash: input.passwordHash,
    p_now: input.now,
    p_session_id: input.sessionId,
    p_token_hash: input.tokenHash,
    p_expires_at: input.expiresAt,
  });
}
