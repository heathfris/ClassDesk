import { describe, expect, it } from "vitest";

import { sanitizeFilenamePart } from "./filenames";

describe("export filename parts", () => {
  it("replaces Windows-invalid and control characters", () => {
    expect(sanitizeFilenamePart('学生/甲:乙*?.txt')).toBe("学生_甲_乙__.txt");
  });

  it("removes trailing spaces and dots without changing normal Chinese names", () => {
    expect(sanitizeFilenamePart("学生甲 .")).toBe("学生甲");
    expect(sanitizeFilenamePart("学生乙")).toBe("学生乙");
  });
});
