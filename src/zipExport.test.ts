import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

describe("assignment ZIP export", () => {
  it("preserves Chinese root, group, and generated file names without recompression", () => {
    const files = {
      "9.14练习2/一组/9.14-学生甲-练习2.7z": strToU8("first"),
      "9.14练习2/六组/9.14-学生乙-练习2.zip": strToU8("second"),
    };
    const reopened = unzipSync(zipSync(files, { level: 0 }));
    expect(Object.keys(reopened).sort()).toEqual(Object.keys(files).sort());
    expect(strFromU8(reopened["9.14练习2/一组/9.14-学生甲-练习2.7z"])).toBe("first");
  });
});
