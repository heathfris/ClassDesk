import { describe, expect, it } from "vitest";

import { getCurrentAccount } from "./current-user";

function database(lastSeenAt: string) {
  const updates: string[] = [];
  const row = {
    id: "account-1", role: "teacher", identifier: "teacher@classdesk.test",
    display_name: "Teacher", session_id: "session-1", last_seen_at: lastSeenAt,
    group_number: null, is_group_leader: null,
  };
  const db = {
    prepare(sql: string) {
      const statement = {
        bind() { return statement; },
        first() { return Promise.resolve(row); },
        run() { updates.push(sql); return Promise.resolve({ success: true }); },
      };
      return statement;
    },
  } as unknown as D1Database;
  return { db, updates };
}

describe("current account session renewal", () => {
  it("shares authentication within one request and rechecks the next request", async () => {
    const { db, updates } = database(new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString());
    const request = new Request("https://classdesk.test", { headers: { Cookie: "classdesk_session=test-token" } });
    const [first, second] = await Promise.all([getCurrentAccount(db, request), getCurrentAccount(db, request)]);
    expect(first).toBe(second);
    expect(updates).toHaveLength(1);
    await getCurrentAccount(db, new Request(request));
    expect(updates).toHaveLength(2);
  });
  it("does not write on every request when the session was recently seen", async () => {
    const { db, updates } = database(new Date(Date.now() - 5 * 60 * 1000).toISOString());
    await getCurrentAccount(db, new Request("https://classdesk.test", {
      headers: { Cookie: "classdesk_session=test-token" },
    }));
    expect(updates).toHaveLength(0);
  });

  it("renews a stale session", async () => {
    const { db, updates } = database(new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString());
    await getCurrentAccount(db, new Request("https://classdesk.test", {
      headers: { Cookie: "classdesk_session=test-token" },
    }));
    expect(updates).toHaveLength(1);
  });
});
