import { describe, expect, it } from "vitest";

import {
  MAX_FILE_BYTES,
  UPLOAD_URL_TTL_SECONDS,
  readUploadInput,
  retentionEnd,
  uploadExpiresAt,
} from "./domain";
import migration from "../../migrations/0003_submissions.sql?raw";
import retryMigration from "../../migrations/0007_submission_cleanup_retry.sql?raw";

describe("submission domain rules", () => {
  it("accepts mixed-case archive names and valid sizes", () => {
    expect(MAX_FILE_BYTES).toBe(200 * 1024 * 1024);
    expect(readUploadInput({ originalFilename: "作品.ZiP", fileSize: MAX_FILE_BYTES }))
      .toEqual({ originalFilename: "作品.ZiP", fileSize: MAX_FILE_BYTES });
  });

  it("rejects invalid archive names and sizes", () => {
    for (const originalFilename of ["", "folder/file.zip", "folder\\file.zip", "bad\u0000.zip", "file.txt", "a".repeat(256) + ".zip"]) {
      expect(() => readUploadInput({ originalFilename, fileSize: 1 })).toThrowError(
        expect.objectContaining({ status: 400 }),
      );
    }
    for (const fileSize of [0, -1, MAX_FILE_BYTES + 1, 1.5]) {
      expect(() => readUploadInput({ originalFilename: "file.7Z", fileSize })).toThrowError(
        expect.objectContaining({ status: 400 }),
      );
    }
  });

  it("expires a signed upload ticket exactly 900 seconds later", () => {
    expect(UPLOAD_URL_TTL_SECONDS).toBe(900);
    expect(uploadExpiresAt(new Date("2026-09-14T08:00:00.000Z")))
      .toBe("2026-09-14T08:15:00.000Z");
  });

  it("retains files for 36 hours from the supplied retention start", () => {
    expect(retentionEnd("2026-09-14T08:00:00.000Z")).toBe("2026-09-15T20:00:00.000Z");
  });

  it("defines durable cleanup state and database eligibility guards without multipart state", () => {
    expect(migration).not.toContain("multipart_upload_id");
    expect(migration).toContain("object_deleted_at TEXT");
    expect(migration).toContain("CREATE TABLE object_cleanup");
    expect(migration).toContain("CREATE TRIGGER submissions_eligibility_insert");
    expect(migration).toContain("CREATE TRIGGER submissions_eligibility_update");
    expect(migration).toContain("RAISE(ABORT, 'submission is no longer eligible')");
  });

  it("adds durable retry state for failed submission object cleanup", () => {
    expect(retryMigration).toContain("cleanup_attempts INTEGER NOT NULL DEFAULT 0");
    expect(retryMigration).toContain("cleanup_last_error TEXT");
    expect(retryMigration).toContain("cleanup_next_retry_at TEXT");
  });
});
