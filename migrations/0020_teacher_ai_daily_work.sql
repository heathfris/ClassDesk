-- Additive daily work state. No identities or existing business/history are seeded.
CREATE TABLE teacher_ai_conversations (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES accounts(id),
  session_id TEXT NOT NULL REFERENCES sessions(id), revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
  context_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(context_json)),
  references_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(references_json)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX teacher_ai_conversations_owner ON teacher_ai_conversations(owner_id,updated_at);
CREATE TABLE teacher_ai_daily_steps (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES teacher_ai_conversations(id),
  task_id TEXT NOT NULL UNIQUE REFERENCES teacher_ai_tasks(id), revision INTEGER NOT NULL,
  tool TEXT, status TEXT NOT NULL, params_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(params_json)),
  result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX teacher_ai_steps_conversation ON teacher_ai_daily_steps(conversation_id,created_at);
CREATE TABLE teacher_ai_exports (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES teacher_ai_conversations(id),
  step_id TEXT NOT NULL REFERENCES teacher_ai_daily_steps(id), task_id TEXT NOT NULL REFERENCES teacher_ai_tasks(id),
  revision INTEGER NOT NULL, tool TEXT NOT NULL, params_json TEXT NOT NULL CHECK(json_valid(params_json)),
  status TEXT NOT NULL CHECK(status IN ('prepared','authorized','generated','download_triggered','generation_failed','invalidated')),
  attempt_id TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE INDEX teacher_ai_exports_conversation ON teacher_ai_exports(conversation_id,revision);
CREATE TABLE teacher_ai_confirmation_sessions (
  task_id TEXT PRIMARY KEY REFERENCES teacher_ai_tasks(id), revision INTEGER NOT NULL,
  session_id TEXT NOT NULL REFERENCES sessions(id)
);
CREATE TABLE teacher_ai_events (
  id TEXT PRIMARY KEY, occurred_at TEXT NOT NULL, request_id TEXT NOT NULL,
  actor_id TEXT, session_id TEXT, conversation_id TEXT, task_id TEXT, step_id TEXT, attempt_id TEXT,
  event TEXT NOT NULL, status TEXT NOT NULL, tool TEXT, tool_version TEXT NOT NULL DEFAULT '1',
  policy_version TEXT NOT NULL, verdict TEXT NOT NULL CHECK(verdict IN ('allowed','denied')),
  params_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(params_json)), target_ref TEXT,
  changes_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(changes_json)),
  confirmation_revision INTEGER, confirmed_at TEXT, receipt_id TEXT, business_audit_id TEXT,
  model_name TEXT, elapsed_ms INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0, error_code TEXT, resume_from TEXT
);
CREATE INDEX teacher_ai_events_owner_time ON teacher_ai_events(actor_id,occurred_at,id);
CREATE INDEX teacher_ai_events_task ON teacher_ai_events(task_id,occurred_at);
CREATE INDEX teacher_ai_events_conversation ON teacher_ai_events(conversation_id,occurred_at);
CREATE TRIGGER teacher_ai_events_no_update BEFORE UPDATE ON teacher_ai_events
BEGIN
  SELECT RAISE(ABORT,'AI events are append-only');
END;
CREATE TRIGGER teacher_ai_events_no_delete BEFORE DELETE ON teacher_ai_events
BEGIN
  SELECT RAISE(ABORT,'AI events are append-only');
END;
