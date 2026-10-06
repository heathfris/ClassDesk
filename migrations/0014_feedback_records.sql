CREATE TABLE feedback_records (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 2000),
  page TEXT NOT NULL CHECK (length(page) <= 80),
  status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed')),
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX feedback_records_account_created ON feedback_records(account_id, created_at DESC, id DESC);
