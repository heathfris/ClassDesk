import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync(new URL("./0003_assignments.sql", import.meta.url), "utf8");

describe("CloudBase assignment functions", () => {
  it.each([
    "assignment_options",
    "assignment_list",
    "assignment_create",
    "assignment_publish",
    "assignment_submission_status",
  ])("defines %s", (name) => {
    expect(sql).toMatch(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION ${name}\\b`, "i"));
  });

  it("creates and publishes assignments transactionally with audit events", () => {
    expect(sql).toContain("INSERT INTO assignments");
    expect(sql).toContain("INSERT INTO assignment_targets");
    expect(sql).toContain("INSERT INTO audit_events");
    expect(sql).toContain("FOR UPDATE");
  });

  it("submission status exposes timestamps but no private object metadata", () => {
    const statusFunction = sql.split(/CREATE (?:OR REPLACE )?FUNCTION assignment_submission_status/i)[1];
    expect(statusFunction).toContain("submittedAt");
    expect(statusFunction).not.toContain("object_key");
    expect(statusFunction).not.toContain("original_filename");
  });
});
