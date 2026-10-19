-- Page references only. Execution, confirmation, checkpoints and receipts stay in 0019–0021.
CREATE TABLE teacher_ai_copilot_contexts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts(id),
  session_id TEXT NOT NULL REFERENCES sessions(id),
  context_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
ALTER TABLE teacher_ai_workflows ADD COLUMN copilot_context_id TEXT REFERENCES teacher_ai_copilot_contexts(id);
