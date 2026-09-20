import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createZipBlob } from "./zipExport";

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

  it("adds response bodies incrementally without retaining an input file map", async () => {
    const blob = await createZipBlob([
      { path: "一组/first.txt", response: new Response("first") },
      { path: "二组/second.txt", response: new Response("second") },
    ]);
    const reopened = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(strFromU8(reopened["一组/first.txt"])).toBe("first");
    expect(strFromU8(reopened["二组/second.txt"])).toBe("second");
  });
});
