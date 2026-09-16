import { describe, expect, it, vi } from "vitest";

import { handleRequest } from "./index";
import { hashPassword } from "../worker/auth/password";
import type { CloudBaseDatabase } from "./database";

function database(passwordHash: string) {
  const account = {
    id: "account-1",
    role: "student",
    identifier: "student-1",
    display_name: "学生甲",
    password_hash: passwordHash,
    is_active: true,
    students: [{ group_number: 1, is_group_leader: false }],
  };
  const accountResult = {
    data: {
      ...account,
    },
    error: null,
  };
  const sessionResult = {
    data: { id: "session-1", accounts: account },
    error: null,
  };
  const builders = [accountResult, sessionResult].map((result) => {
    const builder: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const method of ["select", "eq", "is", "gt", "update"]) {
      builder[method] = vi.fn(() => builder);
    }
    builder.maybeSingle = vi.fn().mockResolvedValue(result);
    builder.then = vi.fn((resolve) => Promise.resolve({ data: null, error: null }).then(resolve));
    return builder;
  });

  return {
    from: vi.fn((table: string) => table === "accounts" ? builders[0] : builders[1]),
    rpc: vi.fn().mockResolvedValue({ error: null }),
  };
}

describe("CloudBase HTTP handler", () => {
  it("keeps the existing login response and cookie contract", async () => {
    const db = database(await hashPassword("correct-password"));
    const response = await handleRequest(new Request(
      "https://classdesk.test/api/auth/login",
      {
        method: "POST",
        headers: { Origin: "https://classdesk.test" },
        body: JSON.stringify({
          identifier: " Student-1 ",
          password: "correct-password",
        }),
      },
    ), db as unknown as CloudBaseDatabase);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      account: {
        id: "account-1",
        role: "student",
        identifier: "student-1",
        displayName: "学生甲",
        groupNumber: 1,
        isGroupLeader: false,
      },
    });
    expect(response.headers.get("Set-Cookie")).toContain("classdesk_session=");
    expect(db.rpc).toHaveBeenCalledWith(
      "auth_create_session",
      expect.objectContaining({
        p_account_id: "account-1",
        p_action: "auth.login",
      }),
    );
  });

  it("serves health without a database call", async () => {
    const db = database("unused");
    const response = await handleRequest(
      new Request("https://classdesk.test/api/health"),
      db as unknown as CloudBaseDatabase,
    );

    await expect(response.json()).resolves.toEqual({
      ok: true,
      service: "classdesk",
    });
    expect(db.from).not.toHaveBeenCalled();
  });

  it("returns the current account and renews its cookie", async () => {
    const db = database("hash");
    const response = await handleRequest(new Request(
      "https://classdesk.test/api/auth/me",
      { headers: { Cookie: "classdesk_session=opaque-token" } },
    ), db as unknown as CloudBaseDatabase);

    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toContain("classdesk_session=opaque-token");
    await expect(response.json()).resolves.toMatchObject({
      account: { id: "account-1", identifier: "student-1" },
    });
  });

  it("logs out through the PostgreSQL function and clears the cookie", async () => {
    const db = database("hash");
    const response = await handleRequest(new Request(
      "https://classdesk.test/api/auth/logout",
      {
        method: "POST",
        headers: {
          Origin: "https://classdesk.test",
          Cookie: "classdesk_session=opaque-token",
        },
      },
    ), db as unknown as CloudBaseDatabase);

    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(db.rpc).toHaveBeenCalledWith(
      "auth_logout",
      expect.objectContaining({ p_token_hash: expect.any(String) }),
    );
  });

  it("changes the password and replaces the session", async () => {
    const db = database(await hashPassword("current-password"));
    const response = await handleRequest(new Request(
      "https://classdesk.test/api/auth/change-password",
      {
        method: "POST",
        headers: {
          Origin: "https://classdesk.test",
          Cookie: "classdesk_session=opaque-token",
        },
        body: JSON.stringify({
          currentPassword: "current-password",
          newPassword: "new-password",
        }),
      },
    ), db as unknown as CloudBaseDatabase);

    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toContain("classdesk_session=");
    expect(db.rpc).toHaveBeenCalledWith(
      "auth_change_password",
      expect.objectContaining({
        p_account_id: "account-1",
        p_password_hash: expect.stringContaining("pbkdf2_sha256$"),
      }),
    );
  });

  it("routes authenticated assignment requests", async () => {
    const db = database("hash");
    db.rpc.mockResolvedValueOnce({
      data: { assignments: [{ id: "assignment-1", status: "draft" }] },
      error: null,
    });
    const response = await handleRequest(new Request(
      "https://classdesk.test/api/assignments",
      { headers: { Cookie: "classdesk_session=opaque-token" } },
    ), db as unknown as CloudBaseDatabase);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      assignments: [{ id: "assignment-1", status: "draft" }],
    });
  });
});
