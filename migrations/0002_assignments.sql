PRAGMA foreign_keys = ON;

CREATE TABLE assignments (
  id TEXT PRIMARY KEY,
  assigned_on TEXT NOT NULL CHECK (assigned_on = date(assigned_on)),
  kind TEXT NOT NULL CHECK (kind IN ('练习', '作业')),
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

CREATE INDEX idx_assignments_status_due_at
  ON assignments(status, due_at);
CREATE UNIQUE INDEX idx_assignments_publish_order
  ON assignments(assigned_on, kind, export_sequence)
  WHERE export_sequence IS NOT NULL;
CREATE INDEX idx_assignment_targets_student
  ON assignment_targets(student_id, is_expected, assignment_id);
