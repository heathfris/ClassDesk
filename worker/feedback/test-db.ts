/// <reference types="node" />
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";

// Real SQLite for queue/transaction/conditional-update checks; all records are synthetic.
export function testDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);");
  sqlite.exec("CREATE TABLE accounts (id TEXT PRIMARY KEY, identifier TEXT, display_name TEXT, email TEXT, student_number TEXT);");
  sqlite.exec("INSERT INTO accounts VALUES ('synthetic-1', '2099000123', '学生甲', NULL, '2099000123');");
  sqlite.exec(readFileSync(new NodeURL("../../migrations/0014_feedback_records.sql", import.meta.url), "utf8"));
  sqlite.exec(readFileSync(new NodeURL("../../migrations/0015_feedback_triage.sql", import.meta.url), "utf8"));
  const prepare = (sql: string) => {
    let args: Array<string | number | null> = [];
    const statement = {
      bind(...values: Array<string | number | null>) { args = values; return statement; },
      async first() { return sqlite.prepare(sql).get(...args) ?? null; },
      async all() { return { results: sqlite.prepare(sql).all(...args), success: true }; },
      async run() { const result = sqlite.prepare(sql).run(...args); return { success: true, meta: { changes: Number(result.changes) } }; },
    };
    return statement;
  };
  const db = {
    prepare,
    async batch(statements: Array<ReturnType<typeof prepare>>) {
      sqlite.exec("BEGIN");
      try { const results = []; for (const statement of statements) results.push(await statement.run()); sqlite.exec("COMMIT"); return results; }
      catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    },
  } as unknown as D1Database;
  return { db, sqlite, close: () => sqlite.close() };
}
