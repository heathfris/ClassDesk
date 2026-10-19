-- Local synthetic validation only. No account or business data is seeded.
CREATE TABLE teacher_ai_transaction_gate (nonce TEXT PRIMARY KEY, ok INTEGER NOT NULL CHECK(ok=1));
CREATE TABLE teacher_ai_workflows (
  id TEXT PRIMARY KEY REFERENCES teacher_ai_tasks(id),
  owner_id TEXT NOT NULL REFERENCES accounts(id), session_id TEXT NOT NULL REFERENCES sessions(id),
  graph_thread_id TEXT NOT NULL REFERENCES teacher_ai_tasks(id), generation INTEGER NOT NULL DEFAULT 0,
  kind TEXT, request_safe TEXT NOT NULL,
  params_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(params_json)),
  refs_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(refs_json)),
  needs_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(needs_json)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX teacher_ai_workflows_owner ON teacher_ai_workflows(owner_id,session_id,updated_at);
CREATE TABLE teacher_ai_workflow_steps (
  id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES teacher_ai_workflows(id),
  generation INTEGER NOT NULL, ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 0 AND 5),
  tool TEXT NOT NULL, label TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','needs_input','awaiting_confirmation','succeeded','failed')),
  cache_key TEXT NOT NULL, params_json TEXT NOT NULL CHECK(json_valid(params_json)),
  result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
  artifact_task_id TEXT REFERENCES teacher_ai_tasks(id), export_id TEXT REFERENCES teacher_ai_exports(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(workflow_id,generation,ordinal)
);
