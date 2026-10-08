import { describe, expect, it, vi } from "vitest";
import { completeExpiredAttendance } from "./completion";

describe("automatic attendance completion", () => {
  it("finishes expired check-ins with a guarded update and system audit, without rewriting records", async () => {
    const statements: Array<{ sql: string; args: unknown[] }> = [];
    const batch = vi.fn(async () => []);
    const db = { prepare(sql: string) {
      const statement = { sql, args: [] as unknown[], bind(...args: unknown[]) { this.args = args; return this; },
        all: async () => ({ results: [{ id: "expired", checkin_closes_at: "2026-10-08T00:30:00.000Z" }] }) };
      statements.push(statement);
      return statement;
    }, batch } as unknown as D1Database;
    await completeExpiredAttendance(db, new Date("2026-10-08T00:31:00.000Z"));
    expect(statements[0]?.sql).toContain("mode = 'geolocation'");
    expect(statements[0]?.sql).toContain("status = 'open'");
    expect(statements[0]?.sql).toContain("checkin_closes_at <= ?1");
    expect(statements[1]?.sql).toContain("AND status = 'open'");
    expect(statements[1]?.args).toEqual(["2026-10-08T00:30:00.000Z", "2026-10-08T00:31:00.000Z", "expired"]);
    expect(statements[2]?.sql).toContain("WHERE changes() = 1");
    expect(statements[2]?.args[1]).toBeNull();
    expect(statements[2]?.args[2]).toBe("attendance.session.auto_complete");
    expect(statements.some(({ sql }) => sql.includes("attendance_records"))).toBe(false);
    expect(batch).toHaveBeenCalledTimes(1);
  });

  it("does not write when there are no expired sessions", async () => {
    const batch = vi.fn();
    const db = { prepare: () => ({ bind() { return this; }, all: async () => ({ results: [] }) }), batch } as unknown as D1Database;
    await completeExpiredAttendance(db);
    expect(batch).not.toHaveBeenCalled();
  });
});
