BEGIN;

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('owner', 'teacher', 'student')),
  identifier TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  student_number TEXT UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  password_changed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (role = 'student' AND student_number IS NOT NULL) OR
    (role IN ('owner', 'teacher') AND email IS NOT NULL)
  )
);

CREATE TABLE students (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE RESTRICT,
  gender TEXT NOT NULL CHECK (gender IN ('male', 'female', 'unspecified')),
  group_number INTEGER NOT NULL CHECK (group_number BETWEEN 1 AND 6),
  is_group_leader BOOLEAN NOT NULL DEFAULT FALSE,
  default_assignment_expected BOOLEAN NOT NULL DEFAULT TRUE,
  exam_preparation BOOLEAN NOT NULL DEFAULT FALSE,
  attendance_order INTEGER NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  actor_account_id TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  result TEXT NOT NULL CHECK (result IN ('success', 'failure')),
  before_json JSONB,
  after_json JSONB,
  metadata_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE FUNCTION audit_events_are_append_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit events are append-only';
END;
$$;

CREATE TRIGGER audit_events_no_update
BEFORE UPDATE ON audit_events
FOR EACH ROW EXECUTE FUNCTION audit_events_are_append_only();

CREATE TRIGGER audit_events_no_delete
BEFORE DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION audit_events_are_append_only();

CREATE TABLE assignments (
  id TEXT PRIMARY KEY,
  assigned_on DATE NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('练习', '作业')),
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'trashed')),
  export_sequence INTEGER CHECK (export_sequence IS NULL OR export_sequence >= 1),
  published_at TIMESTAMPTZ,
  trashed_at TIMESTAMPTZ,
  recycle_until TIMESTAMPTZ,
  created_by_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  updated_by_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  note TEXT NOT NULL DEFAULT '',
  deleted_at TIMESTAMPTZ,
  title TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 80),
  CHECK (
    (published_at IS NULL AND export_sequence IS NULL) OR
    (published_at IS NOT NULL AND export_sequence IS NOT NULL)
  ),
  CHECK (status <> 'draft' OR published_at IS NULL),
  CHECK (status <> 'published' OR published_at IS NOT NULL),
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
  is_expected BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (assignment_id, student_id)
);

CREATE TABLE submission_uploads (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  object_key TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  declared_size INTEGER NOT NULL CHECK (declared_size BETWEEN 1 AND 104857600),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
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
  submitted_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  object_deleted_at TIMESTAMPTZ,
  UNIQUE (assignment_id, student_id)
);

CREATE TABLE object_cleanup (
  object_key TEXT PRIMARY KEY,
  cleanup_after TIMESTAMPTZ NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE FUNCTION submission_is_eligible()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM assignments
    JOIN assignment_targets
      ON assignment_targets.assignment_id = assignments.id
     AND assignment_targets.student_id = NEW.student_id
    WHERE assignments.id = NEW.assignment_id
      AND assignments.status = 'published'
      AND assignment_targets.is_expected = TRUE
      AND CURRENT_TIMESTAMP < assignments.due_at
  ) THEN
    RAISE EXCEPTION 'submission is no longer eligible';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER submissions_eligibility_insert
BEFORE INSERT ON submissions
FOR EACH ROW EXECUTE FUNCTION submission_is_eligible();

CREATE TRIGGER submissions_eligibility_update
BEFORE UPDATE OF assignment_id, student_id, object_key, original_filename,
                 file_extension, file_size, etag, submitted_at, expires_at
ON submissions
FOR EACH ROW EXECUTE FUNCTION submission_is_eligible();

CREATE INDEX idx_accounts_identifier ON accounts(identifier);
CREATE INDEX idx_sessions_token_hash ON sessions(token_hash);
CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);
CREATE INDEX idx_audit_events_created_at ON audit_events(created_at);
CREATE INDEX idx_assignments_status_due_at ON assignments(status, due_at);
CREATE UNIQUE INDEX idx_assignments_publish_order
  ON assignments(assigned_on, kind, export_sequence)
  WHERE export_sequence IS NOT NULL;
CREATE INDEX idx_assignment_targets_student
  ON assignment_targets(student_id, is_expected, assignment_id);
CREATE INDEX idx_submission_uploads_student_id ON submission_uploads(student_id, id);
CREATE INDEX idx_submissions_expired ON submissions(expires_at) WHERE deleted_at IS NULL;
CREATE INDEX idx_submissions_object_cleanup
  ON submissions(deleted_at, object_deleted_at)
  WHERE deleted_at IS NOT NULL AND object_deleted_at IS NULL;
CREATE INDEX idx_submission_uploads_expires_at ON submission_uploads(expires_at);
CREATE INDEX idx_object_cleanup_after ON object_cleanup(cleanup_after);
CREATE INDEX idx_assignments_visible_status ON assignments(deleted_at, status, created_at);

COMMIT;
