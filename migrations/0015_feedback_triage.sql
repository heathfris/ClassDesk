-- Independent sanitized snapshot: history pruning must not remove pending work.
CREATE TABLE feedback_triage (
  id TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  page TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN
    ('pending', 'screening', 'candidate', 'ready', 'creating', 'uncertain', 'issued', 'duplicate', 'ignored', 'failed')),
  draft TEXT,
  issue_number INTEGER,
  issue_url TEXT,
  ai_attempts INTEGER NOT NULL DEFAULT 0,
  issue_attempts INTEGER NOT NULL DEFAULT 0,
  mail_attempts INTEGER NOT NULL DEFAULT 0,
  mail_sent_at TEXT,
  review_expires_at TEXT,
  lease_until TEXT,
  next_attempt_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX feedback_triage_work ON feedback_triage(status, next_attempt_at, created_at);
