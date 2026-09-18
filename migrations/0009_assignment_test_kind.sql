PRAGMA defer_foreign_keys = ON;

DROP TRIGGER submissions_eligibility_insert;
DROP TRIGGER submissions_eligibility_update;

CREATE TABLE assignments_next (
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

INSERT INTO assignments_next (
  id, assigned_on, kind, due_at, status, export_sequence, published_at,
  trashed_at, recycle_until, created_by_account_id, updated_by_account_id,
  created_at, updated_at, note, deleted_at, title
)
SELECT
  id, assigned_on, kind, due_at, status, export_sequence, published_at,
  trashed_at, recycle_until, created_by_account_id, updated_by_account_id,
  created_at, updated_at, note, deleted_at, title
FROM assignments;

DROP TABLE assignments;
ALTER TABLE assignments_next RENAME TO assignments;

CREATE INDEX idx_assignments_status_due_at
  ON assignments(status, due_at);
CREATE UNIQUE INDEX idx_assignments_publish_order
  ON assignments(assigned_on, kind, export_sequence)
  WHERE export_sequence IS NOT NULL;
CREATE INDEX idx_assignments_visible_status
  ON assignments(deleted_at, status, created_at);

CREATE TRIGGER submissions_eligibility_insert
BEFORE INSERT ON submissions
WHEN NOT EXISTS (
  SELECT 1
  FROM assignments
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
  SELECT 1
  FROM assignments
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
