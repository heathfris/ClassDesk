-- Apply only to the isolated TEST D1 after an explicitly authorized data copy.
-- This is not a production migration. Business tables and files remain separate.
CREATE TABLE student_completion_snapshot (
  id TEXT PRIMARY KEY CHECK (id = 'production'),
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  preview_payload TEXT NOT NULL CHECK (json_valid(preview_payload)),
  captured_at TEXT NOT NULL
);
