-- Rebuild the two CHECK-constrained tables, preserving every existing column.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE attendance_sessions_0018 AS SELECT * FROM attendance_sessions;
CREATE TABLE attendance_records_0018 AS SELECT * FROM attendance_records;
DROP TABLE attendance_records;
DROP TABLE attendance_sessions;

CREATE TABLE attendance_sessions (
  id TEXT PRIMARY KEY,
  attendance_date TEXT NOT NULL CHECK (attendance_date = date(attendance_date)),
  period TEXT NOT NULL CHECK (period IN ('morning', 'afternoon')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed')),
  completed_at TEXT,
  completed_by TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual', 'geolocation', 'code')),
  checkin_opens_at TEXT,
  checkin_closes_at TEXT,
  checkin_center_latitude REAL,
  checkin_center_longitude REAL,
  checkin_radius_m INTEGER NOT NULL DEFAULT 75 CHECK (checkin_radius_m = 75),
  checkin_center_label TEXT,
  checkin_code TEXT,
  UNIQUE (attendance_date, period),
  CHECK ((mode = 'code' AND checkin_code IS NOT NULL AND checkin_code GLOB '[1-9][0-9]')
    OR (mode != 'code' AND checkin_code IS NULL))
);

CREATE TABLE attendance_records (
  session_id TEXT NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'leave')),
  marked_by TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
  marked_at TEXT NOT NULL,
  checkin_source TEXT NOT NULL DEFAULT 'manual' CHECK (checkin_source IN ('system', 'manual', 'geolocation', 'code')),
  location_accuracy_bucket TEXT CHECK (location_accuracy_bucket IN ('high', 'acceptable')),
  PRIMARY KEY (session_id, student_id)
);

INSERT INTO attendance_sessions (
  id, attendance_date, period, status, completed_at, completed_by, created_at, updated_at,
  mode, checkin_opens_at, checkin_closes_at, checkin_center_latitude, checkin_center_longitude,
  checkin_radius_m, checkin_center_label
) SELECT id, attendance_date, period, status, completed_at, completed_by, created_at, updated_at,
  mode, checkin_opens_at, checkin_closes_at, checkin_center_latitude, checkin_center_longitude,
  checkin_radius_m, checkin_center_label FROM attendance_sessions_0018;
INSERT INTO attendance_records SELECT * FROM attendance_records_0018;
DROP TABLE attendance_records_0018;
DROP TABLE attendance_sessions_0018;

CREATE INDEX idx_attendance_sessions_date ON attendance_sessions(attendance_date);
CREATE INDEX idx_attendance_records_student ON attendance_records(student_id);
CREATE INDEX idx_attendance_sessions_open_checkin
  ON attendance_sessions(mode, status, checkin_opens_at, checkin_closes_at);

CREATE TABLE attendance_code_attempts (
  session_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  failure_count INTEGER NOT NULL CHECK (failure_count >= 0),
  window_started_at TEXT NOT NULL,
  locked_until TEXT,
  PRIMARY KEY (session_id, student_id),
  FOREIGN KEY (session_id, student_id) REFERENCES attendance_records(session_id, student_id) ON DELETE CASCADE
);
