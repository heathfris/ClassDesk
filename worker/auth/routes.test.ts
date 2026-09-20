import { describe, expect, it } from "vitest";

import {
  clearSessionCookie,
  getSessionToken,
  renewSessionCookie,
  serializeSessionCookie,
} from "./cookies";
import { requireRole, type CurrentAccount } from "./current-user";
import { readNewPassword } from "./routes";
import { HttpError, readJsonObject } from "../http";

describe("authentication HTTP primitives", () => {
  it("rejects malformed JSON", async () => {
    const request = new Request("http://localhost/api/auth/login", {
      method: "POST",
      body: "{broken",
    });

    await expect(readJsonObject(request)).rejects.toMatchObject({
      status: 400,
      message: "请求内容不是有效 JSON",
    } satisfies Partial<HttpError>);
  });

  it("rejects JSON larger than 16 KiB", async () => {
    const request = new Request("http://localhost/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ value: "x".repeat(17 * 1024) }),
    });

    await expect(readJsonObject(request)).rejects.toMatchObject({
      status: 413,
      message: "请求内容过大",
    } satisfies Partial<HttpError>);
  });

  it("serializes, reads, and clears the secure session cookie", () => {
    const cookie = serializeSessionCookie("opaque-token");
    const request = new Request("https://classdesk.test/api/auth/me", {
      headers: { Cookie: "other=1; classdesk_session=opaque-token" },
    });

    expect(cookie).toContain("classdesk_session=opaque-token");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Max-Age=2592000");
    expect(getSessionToken(request)).toBe("opaque-token");
    expect(clearSessionCookie()).toContain("Max-Age=0");
    expect(renewSessionCookie(request)).toContain("Max-Age=2592000");
  });

  it("accepts an eight-character new password", () => {
    expect(readNewPassword({ newPassword: "12345678" })).toBe("12345678");
  });

  it("rejects a new password shorter than eight characters", () => {
    expect(() => readNewPassword({ newPassword: "1234567" })).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
  });

  it("rejects a student from an owner-only operation", async () => {
    const student: CurrentAccount = {
      id: "account-student-local",
      role: "student",
      identifier: "20230001",
      displayName: "学生甲",
    };

    const rejected = requireRole(student, ["owner"]);
    const allowed = requireRole(student, ["student"]);

    expect(rejected?.status).toBe(403);
    await expect(rejected?.json()).resolves.toEqual({
      error: "没有权限执行此操作",
    });
    expect(allowed).toBeNull();
  });
});
