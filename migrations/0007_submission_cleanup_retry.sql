ALTER TABLE submissions ADD COLUMN cleanup_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN cleanup_last_error TEXT;
ALTER TABLE submissions ADD COLUMN cleanup_next_retry_at TEXT;

CREATE INDEX idx_submissions_cleanup_retry
  ON submissions(cleanup_next_retry_at)
  WHERE deleted_at IS NOT NULL AND object_deleted_at IS NULL;
