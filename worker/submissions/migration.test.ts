/// <reference types="node" />
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { expect, it } from "vitest";
import { cleanupExpiredSubmissions } from "./routes";

it("preserves migrated rows and guards, and cleans files only when the recycle period ends", async () => {
  const db = new DatabaseSync(":memory:");
  const directory = new NodeURL("../../migrations/", import.meta.url);
  try {
    for (const name of readdirSync(directory).filter((name) => /^00\d\d_.*\.sql$/.test(name) && name < "0016").sort()) {
      db.exec("BEGIN");
      db.exec(readFileSync(new NodeURL(name, directory), "utf8"));
      db.exec("COMMIT");
    }
    db.exec(`
      INSERT INTO accounts (id,role,identifier,email,display_name,password_hash)
        VALUES ('teacher','teacher','teacher@test','teacher@test','合成教师','synthetic');
      INSERT INTO accounts (id,role,identifier,student_number,display_name,password_hash)
        VALUES ('account-student','student','20990001','20990001','合成学生','synthetic');
      INSERT INTO students (id,account_id,gender,group_number,attendance_order)
        VALUES ('student','account-student','unspecified',1,1);
      INSERT INTO assignments (id,assigned_on,kind,due_at,status,export_sequence,published_at,created_by_account_id,updated_by_account_id)
        VALUES ('assignment','2099-01-01','作业','2099-01-03T08:00:00.000Z','published',1,'2099-01-01T08:00:00.000Z','teacher','teacher');
      INSERT INTO assignment_targets (assignment_id,student_id,student_name_snapshot,group_number_snapshot)
        VALUES ('assignment','student','合成学生',1);
      INSERT INTO submission_uploads (id,assignment_id,student_id,object_key,original_filename,declared_size,expires_at)
        VALUES ('ticket','assignment','student','pending.zip','pending.zip',104857600,'2099-01-01T08:15:00.000Z');
      INSERT INTO submissions (id,assignment_id,student_id,object_key,original_filename,file_extension,file_size,etag,submitted_at,expires_at,cleanup_attempts,cleanup_last_error,cleanup_next_retry_at)
        VALUES ('submission','assignment','student','old.zip','old.zip','zip',104857600,'etag','2099-01-01T08:00:00.000Z','2099-01-05T08:00:00.000Z',2,'synthetic failure','2099-01-05T10:00:00.000Z');
      UPDATE assignments SET status='trashed',trashed_at='2099-01-03T08:00:00.000Z',recycle_until='2099-01-05T08:00:00.000Z';
    `);
    const tables = ["accounts", "students", "assignments", "assignment_targets", "submission_uploads", "submissions"];
    const before = tables.map((table) => db.prepare(`SELECT * FROM ${table}`).all());
    const migration = new NodeURL("0016_submission_upload_limit.sql", directory);
    db.exec("BEGIN");
    db.exec(readFileSync(migration, "utf8"));
    db.exec("COMMIT");
    expect(tables.map((table) => db.prepare(`SELECT * FROM ${table}`).all())).toEqual(before);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    db.exec("UPDATE assignments SET status='published',trashed_at=NULL,recycle_until=NULL;");
    expect(() => db.exec("UPDATE submission_uploads SET declared_size=209715200;")).not.toThrow();
    expect(() => db.exec("UPDATE submissions SET file_size=209715200;")).not.toThrow();
    expect(() => db.exec("UPDATE submission_uploads SET declared_size=209715201;")).toThrow(/CHECK/);
    expect(() => db.exec("UPDATE submissions SET file_size=209715201;")).toThrow(/CHECK/);
    expect(() => db.exec("UPDATE submission_uploads SET student_id='missing';")).toThrow(/FOREIGN KEY/);
    db.exec("UPDATE assignments SET status='trashed',trashed_at='2099-01-03T08:00:00.000Z',recycle_until='2099-01-05T08:00:00.000Z';");
    expect(() => db.exec("UPDATE submissions SET file_size=1;")).toThrow(/no longer eligible/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_submissions_cleanup_retry'").get()).toBeTruthy();

    // File expiry was captured at upload time; actual recycling started an hour later.
    db.exec("DELETE FROM submission_uploads; UPDATE assignments SET recycle_until='2099-01-05T09:00:00.000Z';");
    const deleted: string[] = [];
    const env = {
      DB: {
        prepare(sql: string) {
          let args: Array<string | number | null> = [];
          const statement = {
            bind(...values: Array<string | number | null>) { args = values; return statement; },
            async all() { return { results: db.prepare(sql).all(...args), success: true }; },
            async run() { return { success: true, meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
          };
          return statement;
        },
      },
      SUBMISSIONS: { async delete(key: string) { deleted.push(key); } },
    } as unknown as Env;
    await cleanupExpiredSubmissions(env, new Date("2099-01-05T08:00:00.000Z"));
    expect(deleted).toEqual([]);
    await cleanupExpiredSubmissions(env, new Date("2099-01-05T09:00:00.000Z"));
    expect(deleted).toEqual(["old.zip"]);
    expect(db.prepare("SELECT object_deleted_at FROM submissions").get()).toMatchObject({
      object_deleted_at: "2099-01-05T09:00:00.000Z",
    });
  } finally {
    db.close();
  }
});
