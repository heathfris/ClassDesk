CREATE TABLE login_rate_limits (
  identifier TEXT NOT NULL,
  source TEXT NOT NULL,
  failure_count INTEGER NOT NULL CHECK (failure_count >= 0),
  window_started_at TEXT NOT NULL,
  locked_until TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (identifier, source)
);

CREATE INDEX idx_login_rate_limits_locked_until
  ON login_rate_limits(locked_until);
