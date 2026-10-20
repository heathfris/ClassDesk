-- Teacher AI state is independent of feedback quotas. No production identity is seeded.
CREATE TABLE teacher_ai_tasks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts(id),
  status TEXT NOT NULL CHECK(status IN ('planning','needs_input','awaiting_confirmation','executing','succeeded','failed','cancelled','uncertain')),
  action TEXT,
  params_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(params_json)),
  missing_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(missing_json)),
  revision INTEGER NOT NULL DEFAULT 0,
  confirmation_token TEXT,
  confirmation_digest TEXT,
  confirmation_expires TEXT,
  target_digest TEXT,
  summary TEXT,
  impact TEXT,
  result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
  error TEXT,
  attempt TEXT,
  lease_until TEXT,
  model_calls INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  active_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX teacher_ai_one_active ON teacher_ai_tasks(owner_id) WHERE status IN ('planning','executing');
-- Private user forms are not graph checkpoints, chat messages, model inputs or audit.
CREATE TABLE teacher_ai_forms (
  task_id TEXT PRIMARY KEY REFERENCES teacher_ai_tasks(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES accounts(id),
  form_json TEXT NOT NULL CHECK(json_valid(form_json))
);
CREATE TABLE teacher_ai_commits (
  task_id TEXT PRIMARY KEY REFERENCES teacher_ai_tasks(id),
  valid INTEGER NOT NULL CHECK(valid=1),
  committed_at TEXT NOT NULL
);
CREATE TABLE teacher_ai_audit (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES teacher_ai_tasks(id),
  owner_id TEXT NOT NULL REFERENCES accounts(id),
  event TEXT NOT NULL,
  tool TEXT,
  elapsed_ms INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE teacher_ai_checkpoints (
  thread_id TEXT NOT NULL REFERENCES teacher_ai_tasks(id) ON DELETE CASCADE,
  ns TEXT NOT NULL,
  id TEXT NOT NULL,
  parent_id TEXT,
  checkpoint_type TEXT NOT NULL,
  checkpoint_data TEXT NOT NULL,
  metadata_type TEXT NOT NULL,
  metadata_data TEXT NOT NULL,
  PRIMARY KEY(thread_id,ns,id)
);
CREATE TABLE teacher_ai_writes (
  thread_id TEXT NOT NULL REFERENCES teacher_ai_tasks(id) ON DELETE CASCADE,
  ns TEXT NOT NULL,
  checkpoint_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  task_path TEXT NOT NULL,
  channel TEXT NOT NULL,
  value_type TEXT NOT NULL,
  value_data TEXT NOT NULL,
  PRIMARY KEY(thread_id,ns,checkpoint_id,task_id,idx)
);
