import { describe, expect, it, vi } from "vitest";

import {
  changePassword,
  createSession,
  logout,
  recordLoginFailure,
} from "./auth-store";

function client(error: unknown = null) {
  return { rpc: vi.fn().mockResolvedValue({ error }) };
}

describe("CloudBase auth transactions", () => {
  it("calls the matching PostgreSQL functions with named parameters", async () => {
    const db = client();

    await createSession(db, {
      sessionId: "session-1",
      accountId: "account-1",
      tokenHash: "hash-1",
      expiresAt: "2026-10-15T00:00:00.000Z",
      now: "2026-09-15T00:00:00.000Z",
      action: "auth.login",
    });
    await recordLoginFailure(db, "account-1");
    await logout(db, "hash-1", "2026-09-15T00:00:00.000Z");
    await changePassword(db, {
      accountId: "account-1",
      passwordHash: "pbkdf2-hash",
      now: "2026-09-15T00:00:00.000Z",
      sessionId: "session-2",
      tokenHash: "hash-2",
      expiresAt: "2026-10-15T00:00:00.000Z",
    });

    expect(db.rpc.mock.calls).toEqual([
      ["auth_create_session", {
        p_session_id: "session-1",
        p_account_id: "account-1",
        p_token_hash: "hash-1",
        p_expires_at: "2026-10-15T00:00:00.000Z",
        p_last_seen_at: "2026-09-15T00:00:00.000Z",
        p_action: "auth.login",
      }],
      ["auth_record_login_failure", { p_account_id: "account-1" }],
      ["auth_logout", {
        p_token_hash: "hash-1",
        p_now: "2026-09-15T00:00:00.000Z",
      }],
      ["auth_change_password", {
        p_account_id: "account-1",
        p_password_hash: "pbkdf2-hash",
        p_now: "2026-09-15T00:00:00.000Z",
        p_session_id: "session-2",
        p_token_hash: "hash-2",
        p_expires_at: "2026-10-15T00:00:00.000Z",
      }],
    ]);
  });

  it("does not hide PostgreSQL errors", async () => {
    const db = client(new Error("database unavailable"));
    await expect(recordLoginFailure(db, null)).rejects.toThrow("database unavailable");
  });
});
