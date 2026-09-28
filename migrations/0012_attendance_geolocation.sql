PRAGMA foreign_keys = ON;

ALTER TABLE attendance_sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'manual'
  CHECK (mode IN ('manual', 'geolocation'));
ALTER TABLE attendance_sessions ADD COLUMN checkin_opens_at TEXT;
ALTER TABLE attendance_sessions ADD COLUMN checkin_closes_at TEXT;
ALTER TABLE attendance_sessions ADD COLUMN checkin_center_latitude REAL;
ALTER TABLE attendance_sessions ADD COLUMN checkin_center_longitude REAL;
ALTER TABLE attendance_sessions ADD COLUMN checkin_radius_m INTEGER NOT NULL DEFAULT 75
  CHECK (checkin_radius_m = 75);

ALTER TABLE attendance_records ADD COLUMN checkin_source TEXT NOT NULL DEFAULT 'manual'
  CHECK (checkin_source IN ('system', 'manual', 'geolocation'));
ALTER TABLE attendance_records ADD COLUMN location_accuracy_bucket TEXT
  CHECK (location_accuracy_bucket IN ('high', 'acceptable'));

CREATE INDEX idx_attendance_sessions_open_checkin
  ON attendance_sessions(mode, status, checkin_opens_at, checkin_closes_at);
