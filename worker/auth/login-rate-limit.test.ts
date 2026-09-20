import { describe, expect, it } from "vitest";

import {
  LOGIN_FAILURE_LIMIT,
  LOGIN_LOCK_MS,
  LOGIN_WINDOW_MS,
  nextLoginAttempt,
} from "./login-rate-limit";

describe("login rate limiting", () => {
  it("locks after five failures in one fifteen-minute window", () => {
    const start = new Date("2026-09-20T00:00:00.000Z");
    let state = null;
    for (let attempt = 1; attempt <= LOGIN_FAILURE_LIMIT; attempt += 1) {
      const result = nextLoginAttempt(state, new Date(start.getTime() + attempt * 1000));
      state = result.state;
      expect(result.blocked).toBe(attempt === LOGIN_FAILURE_LIMIT);
    }
    expect(state?.failureCount).toBe(5);
    expect(state?.lockedUntil).toBe(new Date(start.getTime() + 5_000 + LOGIN_LOCK_MS).toISOString());
  });

  it("starts a fresh window after fifteen minutes", () => {
    const start = new Date("2026-09-20T00:00:00.000Z");
    const old = { failureCount: 4, windowStartedAt: start.toISOString(), lockedUntil: null };
    const result = nextLoginAttempt(old, new Date(start.getTime() + LOGIN_WINDOW_MS + 1));
    expect(result).toEqual({
      blocked: false,
      state: { failureCount: 1, windowStartedAt: new Date(start.getTime() + LOGIN_WINDOW_MS + 1).toISOString(), lockedUntil: null },
    });
  });

  it("keeps a locked account blocked until the lock expires", () => {
    const start = new Date("2026-09-20T00:00:00.000Z");
    const lockedUntil = new Date(start.getTime() + LOGIN_LOCK_MS).toISOString();
    const result = nextLoginAttempt({ failureCount: 5, windowStartedAt: start.toISOString(), lockedUntil }, new Date(start.getTime() + 1_000));
    expect(result).toEqual({ blocked: true, state: { failureCount: 5, windowStartedAt: start.toISOString(), lockedUntil } });
  });
});
