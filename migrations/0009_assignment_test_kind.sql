PRAGMA defer_foreign_keys = ON;

CREATE TABLE assignments_0009 AS SELECT * FROM assignments;
CREATE TABLE assignment_targets_0009 AS SELECT * FROM assignment_targets;
CREATE TABLE submission_uploads_0009 AS SELECT * FROM submission_uploads;
CREATE TABLE submissions_0009 AS SELECT * FROM submissions;

DROP TRIGGER submissions_eligibility_insert;
DROP TRIGGER submissions_eligibility_update;
DROP TABLE submissions;
DROP TABLE submission_uploads;
DROP TABLE assignment_targets;
DROP TABLE assignments;

CREATE TABLE assignments (
  id TEXT PRIMARY KEY,
  assigned_on TEXT NOT NULL CHECK (assigned_on = date(assigned_on)),
  kind TEXT NOT NULL CHECK (kind IN ('练习', '作业', '测试')),
  due_at TEXT NOT NULL CHECK (
    strftime('%Y-%m-%dT%H:%M:%fZ', due_at) IS NOT NULL AND
    strftime('%Y-%m-%dT%H:%M:%fZ', due_at) = due_at
  ),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'trashed')),
  export_sequence INTEGER CHECK (export_sequence IS NULL OR export_sequence >= 1),
  published_at TEXT,
  trashed_at TEXT,
  recycle_until TEXT,
  created_by_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  updated_by_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  note TEXT NOT NULL DEFAULT '',
  deleted_at TEXT,
  title TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 80),
  CHECK (
    (published_at IS NULL AND export_sequence IS NULL) OR
    (published_at IS NOT NULL AND export_sequence IS NOT NULL)
  ),
  CHECK (status <> 'draft' OR published_at IS NULL),
  CHECK (status <> 'published' OR published_at IS NOT NULL),
  CHECK (
    published_at IS NULL OR (
      strftime('%Y-%m-%dT%H:%M:%fZ', published_at) IS NOT NULL AND
      strftime('%Y-%m-%dT%H:%M:%fZ', published_at) = published_at
    )
  ),
  CHECK (
    trashed_at IS NULL OR (
      strftime('%Y-%m-%dT%H:%M:%fZ', trashed_at) IS NOT NULL AND
      strftime('%Y-%m-%dT%H:%M:%fZ', trashed_at) = trashed_at
    )
  ),
  CHECK (
    recycle_until IS NULL OR (
      strftime('%Y-%m-%dT%H:%M:%fZ', recycle_until) IS NOT NULL AND
      strftime('%Y-%m-%dT%H:%M:%fZ', recycle_until) = recycle_until
    )
  ),
  CHECK (
    (status = 'trashed' AND trashed_at IS NOT NULL AND recycle_until IS NOT NULL) OR
    (status <> 'trashed' AND trashed_at IS NULL AND recycle_until IS NULL)
  )
);

CREATE TABLE assignment_targets (
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  student_name_snapshot TEXT NOT NULL,
  group_number_snapshot INTEGER NOT NULL CHECK (group_number_snapshot BETWEEN 1 AND 6),
  is_expected INTEGER NOT NULL DEFAULT 1 CHECK (is_expected IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (assignment_id, student_id)
);

CREATE TABLE submission_uploads (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  object_key TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  declared_size INTEGER NOT NULL CHECK (declared_size BETWEEN 1 AND 104857600),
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
  file_size INTEGER NOT NULL CHECK (file_size BETWEEN 1 AND 104857600),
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

INSERT INTO assignments SELECT * FROM assignments_0009;
INSERT INTO assignment_targets SELECT * FROM assignment_targets_0009;
INSERT INTO submission_uploads SELECT * FROM submission_uploads_0009;
INSERT INTO submissions SELECT * FROM submissions_0009;

DROP TABLE assignments_0009;
DROP TABLE assignment_targets_0009;
DROP TABLE submission_uploads_0009;
DROP TABLE submissions_0009;

CREATE INDEX idx_assignments_status_due_at ON assignments(status, due_at);
CREATE UNIQUE INDEX idx_assignments_publish_order
  ON assignments(assigned_on, kind, export_sequence)
  WHERE export_sequence IS NOT NULL;
CREATE INDEX idx_assignments_visible_status ON assignments(deleted_at, status, created_at);
CREATE INDEX idx_assignment_targets_student
  ON assignment_targets(student_id, is_expected, assignment_id);
CREATE INDEX idx_submission_uploads_student_id ON submission_uploads(student_id, id);
CREATE INDEX idx_submission_uploads_expires_at ON submission_uploads(expires_at);
CREATE INDEX idx_submissions_expired ON submissions(expires_at) WHERE deleted_at IS NULL;
CREATE INDEX idx_submissions_object_cleanup
  ON submissions(deleted_at, object_deleted_at)
  WHERE deleted_at IS NOT NULL AND object_deleted_at IS NULL;
CREATE INDEX idx_submissions_cleanup_retry
  ON submissions(cleanup_next_retry_at)
  WHERE deleted_at IS NOT NULL AND object_deleted_at IS NULL;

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
