ALTER TABLE assignments ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE assignments ADD COLUMN deleted_at TEXT;

CREATE INDEX idx_assignments_visible_status
  ON assignments(deleted_at, status, created_at);
