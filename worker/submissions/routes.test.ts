import { describe, expect, it } from "vitest";

import { cleanupExpiredSubmissions, createSignedUploadRequest, handleSubmissionRoute } from "./routes";

interface Ticket {
  id: string;
  assignment_id: string;
  student_id: string;
  object_key: string;
  original_filename: string;
  declared_size: number;
  expires_at: string;
}

interface Submission {
  id: string;
  assignment_id: string;
  student_id: string;
  object_key: string;
  original_filename: string;
  file_extension: string;
  file_size: number;
  etag: string;
  submitted_at: string;
  expires_at: string;
  deleted_at: string | null;
  object_deleted_at: string | null;
  cleanup_attempts: number;
  cleanup_last_error: string | null;
  cleanup_next_retry_at: string | null;
  assigned_on: string;
  kind: "练习" | "作业" | "测试";
  export_sequence: number | null;
  student_name: string;
}

interface CleanupItem {
  object_key: string;
  cleanup_after: string;
  reason: string;
}

interface State {
  account: boolean;
  role: "student" | "teacher";
  accountId: string;
  studentId: string | null;
  assignmentStatus: "draft" | "published" | "trashed";
  dueAt: string;
  recycleUntil: string | null;
  expected: boolean;
  ticket: Ticket | null;
  submission: Submission | null;
  cleanup: Map<string, CleanupItem>;
  audits: Array<{ action: string; result: string; metadata: Record<string, unknown> | null }>;
  failCompletionBatch: boolean;
}

class Statement {
  args: unknown[] = [];

  constructor(readonly db: FakeDatabase, readonly sql: string) {}

  bind(...args: unknown[]) {
    this.args = args;
    return this;
  }

  async first<T>(): Promise<T | null> {
    const state = this.db.state;
    if (this.sql.includes("FROM sessions")) return (state.account ? {
      id: state.accountId,
      role: state.role,
      identifier: "20230001",
      display_name: "学生甲",
      session_id: "session-1",
    } : null) as T | null;
    if (this.sql.includes("FROM students") && this.sql.includes("account_id")) {
      return (state.studentId ? { id: state.studentId } : null) as T | null;
    }
    if (this.sql.includes("FROM assignments") && this.sql.includes("assignment_targets")) {
      return {
        status: state.assignmentStatus,
        due_at: state.dueAt,
        is_expected: state.expected ? 1 : 0,
      } as T;
    }
    if (this.sql.includes("FROM submission_uploads")) {
      if (this.sql.includes("WHERE id =")) {
        return (state.ticket?.id === this.args[0] ? state.ticket : null) as T | null;
      }
      return state.ticket as T | null;
    }
    if (this.sql.includes("FROM submissions")) return state.submission as T | null;
    throw new Error(`Unexpected first SQL: ${this.sql}`);
  }

  async all<T>(): Promise<D1Result<T>> {
    const state = this.db.state;
    const now = this.args[0] as string;
    let results: unknown[];
    if (this.sql.includes("deleted_at IS NULL") && (this.sql.includes("expires_at <=") || this.sql.includes("assignments.recycle_until <="))) {
      const expired = this.sql.includes("assignments.recycle_until <=")
        ? state.assignmentStatus === "trashed" && state.recycleUntil !== null && state.recycleUntil <= now
        : state.submission && state.submission.expires_at <= now;
      results = state.submission && !state.submission.deleted_at && expired
        ? [state.submission]
        : [];
    } else if (this.sql.includes("deleted_at IS NOT NULL") && this.sql.includes("object_deleted_at IS NULL")) {
      results = state.submission?.deleted_at && !state.submission.object_deleted_at
        ? [state.submission]
        : [];
    } else if (this.sql.includes("FROM submission_uploads") && this.sql.includes("expires_at <=")) {
      results = state.ticket && state.ticket.expires_at <= now ? [state.ticket] : [];
    } else if (this.sql.includes("FROM object_cleanup")) {
      results = [...state.cleanup.values()].filter((item) => item.cleanup_after <= now).slice(0, 100);
    } else {
      throw new Error(`Unexpected all SQL: ${this.sql}`);
    }
    return { results: results.slice(0, 100), success: true } as D1Result<T>;
  }

  async run<T>(): Promise<D1Result<T>> {
    const changes = this.db.apply(this);
    return { success: true, meta: { changes } } as unknown as D1Result<T>;
  }
}

class FakeDatabase {
  constructor(readonly state: State) {}

  prepare(sql: string) {
    return new Statement(this, sql) as unknown as D1PreparedStatement;
  }

  async batch<T>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const concrete = statements as unknown as Statement[];
    if (this.state.failCompletionBatch && concrete.some((item) => item.sql.startsWith("INSERT INTO submissions"))) {
      this.state.failCompletionBatch = false;
      throw new Error("submission is no longer eligible");
    }
    for (const statement of concrete) this.apply(statement);
    return concrete.map(() => ({ success: true }) as D1Result<T>);
  }

  apply(statement: Statement): number {
    const { sql, args } = statement;
    const state = this.state;
    if (sql.startsWith("UPDATE sessions")) return 1;
    if (sql.startsWith("INSERT INTO object_cleanup")) {
      state.cleanup.set(args[0] as string, {
        object_key: args[0] as string,
        cleanup_after: args[1] as string,
        reason: args[2] as string,
      });
      return 1;
    }
    if (sql.startsWith("INSERT INTO submission_uploads")) {
      state.ticket = {
        id: args[0] as string,
        assignment_id: args[1] as string,
        student_id: args[2] as string,
        object_key: args[3] as string,
        original_filename: args[4] as string,
        declared_size: args[5] as number,
        expires_at: args[6] as string,
      };
      return 1;
    }
    if (sql.startsWith("DELETE FROM submission_uploads")) {
      if (state.ticket?.id !== args[0]) return 0;
      state.ticket = null;
      return 1;
    }
    if (sql.startsWith("INSERT INTO submissions")) {
      state.submission = {
        id: args[0] as string,
        assignment_id: args[1] as string,
        student_id: args[2] as string,
        object_key: args[3] as string,
        original_filename: args[4] as string,
        file_extension: args[5] as string,
        file_size: args[6] as number,
        etag: args[7] as string,
        submitted_at: args[8] as string,
        expires_at: args[9] as string,
        deleted_at: null,
        object_deleted_at: null,
        cleanup_attempts: 0,
        cleanup_last_error: null,
        cleanup_next_retry_at: null,
        assigned_on: "2026-09-14",
        kind: "练习",
        export_sequence: null,
        student_name: "学生甲",
      };
      return 1;
    }
    if (sql.startsWith("UPDATE submissions SET deleted_at")) {
      const row = state.submission;
      const expired = sql.includes("assignments.recycle_until <=")
        ? state.assignmentStatus === "trashed" && state.recycleUntil !== null && state.recycleUntil <= (args[2] as string)
        : row && row.expires_at <= (args[2] as string);
      if (!row || row.id !== args[1] || row.deleted_at || !expired) return 0;
      row.deleted_at = args[0] as string;
      return 1;
    }
    if (sql.startsWith("UPDATE submissions SET object_deleted_at")) {
      if (!state.submission || state.submission.id !== args[1] || state.submission.object_deleted_at) return 0;
      state.submission.object_deleted_at = args[0] as string;
      state.submission.cleanup_last_error = null;
      state.submission.cleanup_next_retry_at = null;
      return 1;
    }
    if (sql.startsWith("UPDATE submissions SET cleanup_attempts")) {
      if (!state.submission || state.submission.id !== args[2] || state.submission.object_deleted_at) return 0;
      state.submission.cleanup_attempts += 1;
      state.submission.cleanup_last_error = args[0] as string;
      state.submission.cleanup_next_retry_at = args[1] as string;
      return 1;
    }
    if (sql.startsWith("DELETE FROM object_cleanup")) {
      return state.cleanup.delete(args[0] as string) ? 1 : 0;
    }
    if (sql.includes("INSERT INTO audit_events")) {
      state.audits.push({
        action: args[2] as string,
        result: args[5] as string,
        metadata: args[8] ? JSON.parse(args[8] as string) : null,
      });
      return 1;
    }
    throw new Error(`Unexpected run SQL: ${sql}`);
  }
}

class FakeBucket {
  headObject: { key: string; size: number; etag: string } | null = null;
  headed: string[] = [];
  deleted: string[] = [];
  failDelete = new Set<string>();
  getObject: { key: string; size: number; body: ReadableStream<Uint8Array> } | null = null;

  async head(key: string) {
    this.headed.push(key);
    return this.headObject?.key === key ? this.headObject : null;
  }

  async delete(key: string | string[]) {
    for (const item of typeof key === "string" ? [key] : key) {
      if (this.failDelete.has(item)) throw new Error("R2 delete failed");
      this.deleted.push(item);
    }
  }

  async get(key: string) {
    return this.getObject?.key === key ? this.getObject : null;
  }
}

function initialState(overrides: Partial<State> = {}): State {
  return {
    account: true,
    role: "student",
    accountId: "account-1",
    studentId: "student-1",
    assignmentStatus: "published",
    dueAt: "2099-09-14T08:00:00.000Z",
    recycleUntil: null,
    expected: true,
    ticket: null,
    submission: null,
    cleanup: new Map(),
    audits: [],
    failCompletionBatch: false,
    ...overrides,
  };
}

function ticket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: "upload-1",
    assignment_id: "assignment-1",
    student_id: "student-1",
    object_key: "assignments/assignment-1/student-1/new.zip",
    original_filename: "new.zip",
    declared_size: 3,
    expires_at: "2099-09-14T07:00:00.000Z",
    ...overrides,
  };
}

function submission(overrides: Partial<Submission> = {}): Submission {
  return {
    id: "submission-1",
    assignment_id: "assignment-1",
    student_id: "student-1",
    object_key: "old.zip",
    original_filename: "old.zip",
    file_extension: "zip",
    file_size: 2,
    etag: "old-etag",
    submitted_at: "2026-09-14T00:00:00.000Z",
    expires_at: "2099-09-21T08:00:00.000Z",
    deleted_at: null,
    object_deleted_at: null,
    cleanup_attempts: 0,
    cleanup_last_error: null,
    cleanup_next_retry_at: null,
    assigned_on: "2026-09-14",
    kind: "练习",
    export_sequence: null,
    student_name: "学生甲",
    ...overrides,
  };
}

function envFor(state: State, bucket = new FakeBucket()): Env {
  return {
    DB: new FakeDatabase(state) as unknown as D1Database,
    SUBMISSIONS: bucket as unknown as R2Bucket,
    R2_BUCKET_NAME: "classdesk-submissions",
    R2_ACCOUNT_ID: "account-id",
    R2_ACCESS_KEY_ID: "access-key",
    R2_SECRET_ACCESS_KEY: "secret-key",
  };
}

function request(path: string, method: string, body?: unknown): Request {
  return new Request(`https://classdesk.test${path}`, {
    method,
    headers: {
      Origin: "https://classdesk.test",
      Cookie: "classdesk_session=token",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("direct R2 upload signing", () => {
  it("signs only a PUT to the configured object for exactly 900 seconds", async () => {
    const signed = await createSignedUploadRequest(
      envFor(initialState()),
      "assignments/a/student/file name.zip",
      123,
      new Date("2026-09-14T08:00:00.000Z"),
    );
    const url = new URL(signed.url);
    expect(signed.method).toBe("PUT");
    expect(signed.headers.get("content-length")).toBe("123");
    expect(url.hostname).toBe("account-id.r2.cloudflarestorage.com");
    expect(decodeURIComponent(url.pathname)).toBe("/classdesk-submissions/assignments/a/student/file name.zip");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-Credential")).toContain("/auto/s3/aws4_request");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toContain("content-length");
    expect(signed.url).not.toContain("secret-key");
  });

  it("does not expose a Worker route that accepts file bytes", async () => {
    const bucket = new FakeBucket();
    const response = await handleSubmissionRoute(request(
      "/api/submission-uploads/upload-1/parts/1",
      "PUT",
      "bytes",
    ), envFor(initialState(), bucket));
    expect(response?.status).toBe(404);
    expect(bucket.headed).toEqual([]);
  });
});

describe("upload ticket routes", () => {
  it("uses the task's 36-hour recycle period instead of the earlier file expiry", async () => {
    const state = initialState({ ticket: ticket() });
    const bucket = new FakeBucket();
    bucket.headObject = { key: ticket().object_key, size: 3, etag: "new-etag" };
    const env = envFor(state, bucket);
    const response = await handleSubmissionRoute(request(
      "/api/submission-uploads/upload-1/complete", "POST",
    ), env);

    expect(response?.status).toBe(200);
    expect(state.submission?.expires_at).toBe("2099-09-15T20:00:00.000Z");
    state.assignmentStatus = "trashed";
    state.recycleUntil = "2099-09-15T21:00:00.000Z";
    await cleanupExpiredSubmissions(env, new Date("2099-09-15T20:00:00.000Z"));
    expect(bucket.deleted).toEqual([]);
    await cleanupExpiredSubmissions(env, new Date("2099-09-15T21:00:00.000Z"));
    expect(bucket.deleted).toEqual([ticket().object_key]);
    expect(state.submission?.object_deleted_at).toBe("2099-09-15T21:00:00.000Z");
  });

  it("streams a current submission only to an administrator", async () => {
    const row = submission({ original_filename: "作品.7z", file_extension: "7z", file_size: 3 });
    const state = initialState({ role: "teacher", submission: row });
    const bucket = new FakeBucket();
    bucket.getObject = {
      key: row.object_key,
      size: 3,
      body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])); controller.close(); } }),
    };

    const response = await handleSubmissionRoute(new Request(
      "https://classdesk.test/api/submissions/submission-1/download",
      { headers: { Cookie: "classdesk_session=token" } },
    ), envFor(state, bucket));

    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-disposition")).toContain("attachment");
    expect((await response?.arrayBuffer())?.byteLength).toBe(3);
  });

  it("rejects cross-origin, unauthenticated, and ineligible creation before signing", async () => {
    const env = envFor(initialState());
    const crossOrigin = await handleSubmissionRoute(new Request(
      "https://classdesk.test/api/assignments/assignment-1/submission-uploads",
      { method: "POST", body: "{}" },
    ), env);
    expect(crossOrigin?.status).toBe(403);

    for (const [overrides, status] of [
      [{ account: false }, 401],
      [{ role: "teacher" }, 403],
      [{ studentId: null }, 403],
      [{ assignmentStatus: "draft" }, 409],
      [{ assignmentStatus: "trashed" }, 409],
      [{ expected: false }, 403],
      [{ dueAt: "2000-01-01T00:00:00.000Z" }, 409],
    ] as Array<[Partial<State>, number]>) {
      const response = await handleSubmissionRoute(request(
        "/api/assignments/assignment-1/submission-uploads",
        "POST",
        { originalFilename: "work.zip", fileSize: 3 },
      ), envFor(initialState(overrides)));
      expect(response?.status).toBe(status);
    }
  });

  it("tracks a replaced ticket key until its old signed URL expires", async () => {
    const old = ticket({ object_key: "old-ticket.zip", expires_at: "2099-09-14T06:00:00.000Z" });
    const state = initialState({ ticket: old });
    const response = await handleSubmissionRoute(request(
      "/api/assignments/assignment-1/submission-uploads",
      "POST",
      { originalFilename: "我的作品.ZIP", fileSize: 3 },
    ), envFor(state));

    expect(response?.status).toBe(201);
    const json = await response?.json() as { uploadId: string; uploadUrl: string; expiresAt: string };
    expect(json.uploadId).toBe(state.ticket?.id);
    expect(new URL(json.uploadUrl).searchParams.get("X-Amz-Expires")).toBe("900");
    expect(state.ticket?.object_key).toMatch(/^assignments\/assignment-1\/student-1\/[\w-]+\.zip$/);
    expect(state.ticket?.object_key).not.toContain("我的作品");
    expect(state.cleanup.get("old-ticket.zip")).toEqual({
      object_key: "old-ticket.zip",
      cleanup_after: old.expires_at,
      reason: "upload-ticket-replaced",
    });
  });

  it("requires ownership and an exact-size R2 head before D1 completion", async () => {
    for (const [studentId, object, status] of [
      ["student-2", { key: ticket().object_key, size: 3, etag: "etag" }, 403],
      ["student-1", null, 409],
      ["student-1", { key: ticket().object_key, size: 4, etag: "etag" }, 400],
    ] as const) {
      const state = initialState({ studentId, ticket: ticket() });
      const bucket = new FakeBucket();
      bucket.headObject = object;
      const response = await handleSubmissionRoute(request(
        "/api/submission-uploads/upload-1/complete",
        "POST",
      ), envFor(state, bucket));
      expect(response?.status).toBe(status);
      expect(state.submission).toBeNull();
    }
  });

  it("preserves the old submission when the D1 eligibility trigger rejects completion", async () => {
    const old = submission();
    const state = initialState({ ticket: ticket(), submission: old, failCompletionBatch: true });
    const bucket = new FakeBucket();
    bucket.headObject = { key: ticket().object_key, size: 3, etag: "new-etag" };
    const response = await handleSubmissionRoute(request(
      "/api/submission-uploads/upload-1/complete",
      "POST",
    ), envFor(state, bucket));

    expect(response?.status).toBe(500);
    expect(state.submission).toBe(old);
    expect(bucket.deleted).toEqual([ticket().object_key]);
    expect(state.ticket).toBeNull();
  });

  it("keeps the failed upload ticket traceable when D1 and compensation delete both fail", async () => {
    const old = submission();
    const state = initialState({ ticket: ticket(), submission: old, failCompletionBatch: true });
    const bucket = new FakeBucket();
    bucket.headObject = { key: ticket().object_key, size: 3, etag: "new-etag" };
    bucket.failDelete.add(ticket().object_key);
    const response = await handleSubmissionRoute(request(
      "/api/submission-uploads/upload-1/complete",
      "POST",
    ), envFor(state, bucket));

    expect(response?.status).toBe(500);
    expect(state.submission).toBe(old);
    expect(state.ticket?.object_key).toBe(ticket().object_key);
  });

  it("keeps failed old-object cleanup queued and the scheduler later removes it", async () => {
    const old = submission();
    const state = initialState({ ticket: ticket(), submission: old });
    const bucket = new FakeBucket();
    bucket.headObject = { key: ticket().object_key, size: 3, etag: "new-etag" };
    bucket.failDelete.add(old.object_key);
    const env = envFor(state, bucket);
    const response = await handleSubmissionRoute(request(
      "/api/submission-uploads/upload-1/complete",
      "POST",
    ), env);

    expect(response?.status).toBe(200);
    expect(state.submission?.original_filename).toBe("new.zip");
    expect(state.cleanup.has(old.object_key)).toBe(true);
    expect(state.audits).toContainEqual(expect.objectContaining({ action: "submission.cleanup", result: "failure" }));

    bucket.failDelete.clear();
    await cleanupExpiredSubmissions(env, new Date("2099-09-14T07:30:00.000Z"));
    expect(state.cleanup.has(old.object_key)).toBe(false);
    expect(bucket.deleted).toContain(old.object_key);
  });
});

describe("durable hourly cleanup", () => {
  it("deletes an abandoned expired ticket and its database row", async () => {
    const state = initialState({ ticket: ticket({ expires_at: "2026-09-14T01:00:00.000Z" }) });
    const bucket = new FakeBucket();
    await cleanupExpiredSubmissions(envFor(state, bucket), new Date("2026-09-14T02:00:00.000Z"));
    expect(bucket.deleted).toEqual([ticket().object_key]);
    expect(state.ticket).toBeNull();
  });

  it("retries a logically deleted object until object_deleted_at is recorded", async () => {
    const row = submission({
      expires_at: "2026-09-14T01:00:00.000Z",
      deleted_at: "2026-09-14T02:00:00.000Z",
    });
    const state = initialState({ submission: row });
    const bucket = new FakeBucket();
    await cleanupExpiredSubmissions(envFor(state, bucket), new Date("2026-09-14T03:00:00.000Z"));
    expect(bucket.deleted).toEqual([row.object_key]);
    expect(row.object_deleted_at).toBe("2026-09-14T03:00:00.000Z");
  });

  it("records a failed R2 deletion for a later retry", async () => {
    const row = submission({
      deleted_at: "2026-09-14T02:00:00.000Z",
    });
    const state = initialState({ submission: row });
    const bucket = new FakeBucket();
    bucket.failDelete.add(row.object_key);

    await cleanupExpiredSubmissions(envFor(state, bucket), new Date("2026-09-14T03:00:00.000Z"));

    expect(row.object_deleted_at).toBeNull();
    expect(row.cleanup_attempts).toBe(1);
    expect(row.cleanup_last_error).toBe("R2 delete failed");
    expect(row.cleanup_next_retry_at).toBe("2026-09-14T04:00:00.000Z");
  });

  it("atomically claims an expired current row so overlapping schedulers delete it once", async () => {
    const row = submission({ expires_at: "2026-09-14T01:00:00.000Z" });
    const state = initialState({ submission: row, assignmentStatus: "trashed", recycleUntil: "2026-09-14T01:00:00.000Z" });
    const bucket = new FakeBucket();
    const env = envFor(state, bucket);
    const now = new Date("2026-09-14T02:00:00.000Z");
    await Promise.all([
      cleanupExpiredSubmissions(env, now),
      cleanupExpiredSubmissions(env, now),
    ]);

    expect(bucket.deleted).toEqual([row.object_key]);
    expect(row.deleted_at).toBe(now.toISOString());
    expect(row.object_deleted_at).toBe(now.toISOString());
  });
});
