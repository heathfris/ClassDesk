import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationDirectory = dirname(fileURLToPath(import.meta.url));

describe("CloudBase PostgreSQL baseline", () => {
  it("preserves the final relational schema without SQLite-only syntax", () => {
    const sql = ["0001_baseline.sql", "0002_auth_functions.sql"]
      .map((name) => readFileSync(join(migrationDirectory, name), "utf8"))
      .join("\n");

    for (const table of [
      "accounts",
      "students",
      "sessions",
      "audit_events",
      "assignments",
      "assignment_targets",
      "submission_uploads",
      "submissions",
      "object_cleanup",
    ]) {
      expect(sql).toMatch(new RegExp(`CREATE TABLE ${table}\\b`, "i"));
    }

    expect(sql).toMatch(/JSONB/i);
    expect(sql).toMatch(/BOOLEAN/i);
    expect(sql).toMatch(/TIMESTAMPTZ/i);
    expect(sql).toMatch(/audit_events_are_append_only/i);
    expect(sql).toMatch(/submission_is_eligible/i);
    for (const fn of [
      "auth_create_session",
      "auth_record_login_failure",
      "auth_logout",
      "auth_change_password",
    ]) {
      expect(sql).toMatch(new RegExp(`CREATE FUNCTION ${fn}\\b`, "i"));
    }
    expect(sql).not.toMatch(/PRAGMA|strftime|json_valid|RAISE\s*\(\s*ABORT/i);
  });
});
