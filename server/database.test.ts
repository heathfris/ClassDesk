import { describe, expect, it, vi } from "vitest";

import {
  findCurrentAccount,
  findLoginAccount,
  type CloudBaseDatabase,
} from "./database";

describe("CloudBase PostgreSQL queries", () => {
  it("finds one active account by normalized identifier", async () => {
    const result = {
      data: {
        id: "account-1",
        role: "student",
        identifier: "student-1",
        display_name: "学生甲",
        password_hash: "hash",
        students: [{ group_number: 1, is_group_leader: false }],
      },
      error: null,
    };
    const builder = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue(result),
    };
    builder.select.mockReturnValue(builder);
    builder.eq.mockReturnValue(builder);
    const db = { from: vi.fn().mockReturnValue(builder) };

    await expect(findLoginAccount(db, " Student-1 ")).resolves.toEqual({
      id: "account-1",
      role: "student",
      identifier: "student-1",
      displayName: "学生甲",
      passwordHash: "hash",
      groupNumber: 1,
      isGroupLeader: false,
    });
    expect(db.from).toHaveBeenCalledWith("accounts");
    expect(builder.eq.mock.calls).toEqual([
      ["identifier", "student-1"],
      ["is_active", true],
    ]);
  });

  it("does not hide query errors", async () => {
    const builder = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: null,
        error: new Error("database unavailable"),
      }),
    };
    builder.select.mockReturnValue(builder);
    builder.eq.mockReturnValue(builder);

    await expect(
      findLoginAccount({ from: () => builder } as unknown as CloudBaseDatabase, "student-1"),
    ).rejects.toThrow("database unavailable");
  });

  it("finds and renews one active session", async () => {
    const result = {
      data: {
        id: "session-1",
        accounts: {
          id: "account-1",
          role: "student",
          identifier: "student-1",
          display_name: "学生甲",
          password_hash: "hash",
          is_active: true,
          students: [{ group_number: 1, is_group_leader: false }],
        },
      },
      error: null,
    };
    const builder: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const method of ["select", "eq", "is", "gt", "update"]) {
      builder[method] = vi.fn(() => builder);
    }
    builder.maybeSingle = vi.fn().mockResolvedValue(result);
    builder.then = vi.fn((resolve) => Promise.resolve({ data: null, error: null }).then(resolve));
    const db = { from: vi.fn(() => builder) };

    await expect(findCurrentAccount(
      db as unknown as CloudBaseDatabase,
      "token-hash",
      "2026-09-15T00:00:00.000Z",
      "2026-10-15T00:00:00.000Z",
    )).resolves.toMatchObject({ id: "account-1", identifier: "student-1" });
    expect(builder.update).toHaveBeenCalledWith({
      last_seen_at: "2026-09-15T00:00:00.000Z",
      expires_at: "2026-10-15T00:00:00.000Z",
    });
  });
});
