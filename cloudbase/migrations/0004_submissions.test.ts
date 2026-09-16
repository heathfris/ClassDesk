import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const sql = readFileSync(new URL("./0004_submissions.sql", import.meta.url), "utf8");

describe("CloudBase submission migration", () => {
  it("keeps upload creation and successful replacement atomic", () => {
    for (const name of [
      "submission_create_upload",
      "submission_get_upload",
      "submission_complete",
      "submission_cleanup_complete",
    ]) expect(sql).toContain(`FUNCTION ${name}`);

    expect(sql).toContain("FOR UPDATE");
    expect(sql).toContain("object_cleanup");
    expect(sql).toContain("submission.replace");
    expect(sql).toContain("p_actual_size");
  });
});
