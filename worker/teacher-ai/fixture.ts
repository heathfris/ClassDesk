/// <reference types="node" />
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { hashSessionToken } from "../auth/session";
import { hashInitialPassword } from "../auth/password";

// Real SQLite adapter for tests only. Every batch is an actual transaction.
export async function fixture(filename = ":memory:") {
  const sqlite = new DatabaseSync(filename);
  const dir = new NodeURL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) sqlite.exec(readFileSync(new NodeURL(file, dir), "utf8"));
  for (const [id, role] of [["owner", "owner"], ["other-owner", "owner"], ["teacher", "teacher"]]) {
    sqlite.prepare("INSERT INTO accounts (id,role,identifier,email,display_name,password_hash) VALUES (?,?,?,?,?,?)")
      .run(id, role, `${id}@example.test`, `${id}@example.test`, `合成${id}`, await hashInitialPassword("1234"));
  }
  for (let i = 1; i <= 3; i++) {
    sqlite.prepare("INSERT INTO accounts (id,role,identifier,student_number,display_name,password_hash) VALUES (?,'student',?,?,?,?)")
      .run(`account-${i}`, `2099000${i}`, `2099000${i}`, i <= 2 ? "合成同名" : "合成学生三", await hashInitialPassword(`000${i}`));
    sqlite.prepare("INSERT INTO students (id,account_id,gender,group_number,attendance_order,is_group_leader) VALUES (?,?,'unspecified',?,?,?)")
      .run(`student-${i}`, `account-${i}`, i, i, i === 2 ? 1 : 0);
  }
  const now = new Date().toISOString();
  for (const id of ["owner", "other-owner", "teacher", "account-1", "account-2", "classdesk-preview"]) {
    sqlite.prepare("INSERT INTO sessions (id,account_id,token_hash,expires_at,last_seen_at) VALUES (?,?,?,?,?)")
      .run(id, id, await hashSessionToken(id), "2099-01-01T00:00:00.000Z", now);
  }
  const prepare = (sql: string) => {
    let args: Array<string | number | null | ArrayBuffer | Uint8Array> = [];
    const statement = {
      bind(...values: typeof args) { args = values; return statement; },
      async first(column?: string) { const row = sqlite.prepare(sql).get(...args.map((v) => v instanceof ArrayBuffer ? new Uint8Array(v) : v)); return column ? row?.[column] ?? null : row ?? null; },
      async all() { return { success: true, results: sqlite.prepare(sql).all(...args.map((v) => v instanceof ArrayBuffer ? new Uint8Array(v) : v)) }; },
      execute() { const result = sqlite.prepare(sql).run(...args.map((v) => v instanceof ArrayBuffer ? new Uint8Array(v) : v)); return { success: true, meta: { changes: Number(result.changes) }, results: [] }; },
      async run() { return statement.execute(); },
    };
    return statement;
  };
  const db = { prepare, async batch(statements: Array<ReturnType<typeof prepare>>) {
    sqlite.exec("BEGIN");
    try { const results = statements.map((s) => s.execute()); sqlite.exec("COMMIT"); return results; }
      catch (error) { sqlite.exec("ROLLBACK"); throw error; }
  } } as unknown as D1Database;
  const env = { DB: db, SUBMISSIONS: {}, TEACHER_AI_OWNER_ID: "owner" } as unknown as Env;
  return { sqlite, db, env };
}
