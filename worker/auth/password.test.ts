import { describe, expect, it } from "vitest";

import { hashInitialPassword, hashPassword, verifyPassword } from "./password";

const INITIAL_PASSWORD_HASH =
  "pbkdf2_sha256$100000$ISIjJCUmJygpKissLS4vMA==$ufCKgNr84Po67/uNvdx9X7vaDNsQekMCKOmoDhC+K7c=";

describe("password hashing", () => {
  it("uses an iteration count supported by Cloudflare Workers", async () => {
    const encoded = await hashPassword("correct-horse-battery-staple");

    expect(encoded.split("$")[1]).toBe("100000");
  });

  it("verifies the right password and rejects the wrong one", async () => {
    const encoded = await hashPassword("correct-horse-battery-staple");

    await expect(
      verifyPassword("correct-horse-battery-staple", encoded),
    ).resolves.toBe(true);
    await expect(verifyPassword("wrong-password", encoded)).resolves.toBe(
      false,
    );
  });

  it("uses a fresh salt for every new password hash", async () => {
    const first = await hashPassword("correct-horse-battery-staple");
    const second = await hashPassword("correct-horse-battery-staple");

    expect(first).not.toBe(second);
  });

  it("allows verification of a four-digit initial password", async () => {
    await expect(verifyPassword("0001", INITIAL_PASSWORD_HASH)).resolves.toBe(
      true,
    );
  });

  it("rejects short newly chosen passwords", async () => {
    await expect(hashPassword("short")).rejects.toThrow(
      "密码至少需要 8 个字符",
    );
  });

  it("hashes a four-digit initial password for administrator resets", async () => {
    const encoded = await hashInitialPassword("0001");
    await expect(verifyPassword("0001", encoded)).resolves.toBe(true);
    await expect(hashInitialPassword("12345")).rejects.toThrow("初始密码必须是学号后四位");
  });

  it("rejects malformed stored hashes", async () => {
    await expect(verifyPassword("anything", "not-a-hash")).resolves.toBe(
      false,
    );
  });
});
