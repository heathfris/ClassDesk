import { describe, expect, it } from "vitest";

import {
  createSessionToken,
  hashSessionToken,
  sessionExpiresAt,
} from "./session";

describe("session tokens", () => {
  it("creates distinct opaque tokens", () => {
    const first = createSessionToken();
    const second = createSessionToken();

    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(second);
  });

  it("hashes a token deterministically without storing the token", async () => {
    const token = createSessionToken();
    const first = await hashSessionToken(token);
    const second = await hashSessionToken(token);

    expect(first).toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(token);
  });

  it("expires exactly thirty days after the supplied time", () => {
    const now = new Date("2026-09-14T00:00:00.000Z");

    expect(sessionExpiresAt(now)).toBe("2026-10-14T00:00:00.000Z");
  });
});
