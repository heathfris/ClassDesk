import { describe, expect, it } from "vitest";

import { hashPassword, verifyPassword } from "./password";

const INITIAL_PASSWORD_HASH =
  "pbkdf2_sha256$600000$ISIjJCUmJygpKissLS4vMA==$tBI7X2sajLMH5JKreIhYRKAFFRtR22t9ibS4B8m9z80=";

describe("password hashing", () => {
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

  it("rejects malformed stored hashes", async () => {
    await expect(verifyPassword("anything", "not-a-hash")).resolves.toBe(
      false,
    );
  });
});
