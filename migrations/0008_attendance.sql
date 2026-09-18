PRAGMA foreign_keys = ON;

CREATE TABLE attendance_sessions (
  id TEXT PRIMARY KEY,
  attendance_date TEXT NOT NULL CHECK (attendance_date = date(attendance_date)),
  period TEXT NOT NULL CHECK (period IN ('morning', 'afternoon')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed')),
  completed_at TEXT,
  completed_by TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (attendance_date, period)
);

CREATE TABLE attendance_records (
  session_id TEXT NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'leave')),
  marked_by TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
  marked_at TEXT NOT NULL,
  PRIMARY KEY (session_id, student_id)
);

CREATE INDEX idx_attendance_sessions_date ON attendance_sessions(attendance_date);
CREATE INDEX idx_attendance_records_student ON attendance_records(student_id);
