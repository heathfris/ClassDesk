-- Widen size constraints only; preserve existing retention timestamps and cleanup state.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE submission_uploads_0016 AS SELECT * FROM submission_uploads;
CREATE TABLE submissions_0016 AS SELECT * FROM submissions;

DROP TRIGGER submissions_eligibility_insert;
DROP TRIGGER submissions_eligibility_update;
DROP TABLE submissions;
DROP TABLE submission_uploads;

CREATE TABLE submission_uploads (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  object_key TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  declared_size INTEGER NOT NULL CHECK (declared_size BETWEEN 1 AND 209715200),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (assignment_id, student_id)
);

CREATE TABLE submissions (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  object_key TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  file_extension TEXT NOT NULL CHECK (file_extension IN ('zip', 'rar', '7z')),
  file_size INTEGER NOT NULL CHECK (file_size BETWEEN 1 AND 209715200),
  etag TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  deleted_at TEXT,
  object_deleted_at TEXT,
  cleanup_attempts INTEGER NOT NULL DEFAULT 0,
  cleanup_last_error TEXT,
  cleanup_next_retry_at TEXT,
  UNIQUE (assignment_id, student_id)
);

INSERT INTO submission_uploads SELECT * FROM submission_uploads_0016;
INSERT INTO submissions SELECT * FROM submissions_0016;

DROP TABLE submission_uploads_0016;
DROP TABLE submissions_0016;

CREATE INDEX idx_submission_uploads_student_id ON submission_uploads(student_id, id);
CREATE INDEX idx_submission_uploads_expires_at ON submission_uploads(expires_at);
CREATE INDEX idx_submissions_expired ON submissions(expires_at) WHERE deleted_at IS NULL;
CREATE INDEX idx_submissions_object_cleanup
  ON submissions(deleted_at, object_deleted_at)
  WHERE deleted_at IS NOT NULL AND object_deleted_at IS NULL;
CREATE INDEX idx_submissions_cleanup_retry
  ON submissions(cleanup_next_retry_at)
  WHERE deleted_at IS NOT NULL AND object_deleted_at IS NULL;

-- Restore eligibility guards after copying historical and recycled submissions.
CREATE TRIGGER submissions_eligibility_insert
BEFORE INSERT ON submissions
WHEN NOT EXISTS (
  SELECT 1 FROM assignments
  JOIN assignment_targets
    ON assignment_targets.assignment_id = assignments.id
   AND assignment_targets.student_id = NEW.student_id
  WHERE assignments.id = NEW.assignment_id
    AND assignments.status = 'published'
    AND assignment_targets.is_expected = 1
    AND strftime('%Y-%m-%dT%H:%M:%fZ', 'now') < assignments.due_at
)
BEGIN
  SELECT RAISE(ABORT, 'submission is no longer eligible');
END;

CREATE TRIGGER submissions_eligibility_update
BEFORE UPDATE OF assignment_id, student_id, object_key, original_filename,
                 file_extension, file_size, etag, submitted_at, expires_at
ON submissions
WHEN NOT EXISTS (
  SELECT 1 FROM assignments
  JOIN assignment_targets
    ON assignment_targets.assignment_id = assignments.id
   AND assignment_targets.student_id = NEW.student_id
  WHERE assignments.id = NEW.assignment_id
    AND assignments.status = 'published'
    AND assignment_targets.is_expected = 1
    AND strftime('%Y-%m-%dT%H:%M:%fZ', 'now') < assignments.due_at
)
BEGIN
  SELECT RAISE(ABORT, 'submission is no longer eligible');
END;

PRAGMA foreign_key_check;
