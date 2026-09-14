-- Synthetic local-only accounts:
-- owner@classdesk.test / ClassDesk!0001
-- teacher@classdesk.test / ClassDesk!0002
-- 20230001 / 0001

INSERT OR IGNORE INTO accounts (
  id, role, identifier, email, student_number, display_name, password_hash
) VALUES
  (
    'account-owner-local', 'owner', 'owner@classdesk.test',
    'owner@classdesk.test', NULL, '本地班长',
    'pbkdf2_sha256$600000$AQIDBAUGBwgJCgsMDQ4PEA==$6WVyNkH/eX44IxywbRwfjETDnSez1nu2dQ4wDP3+oWA='
  ),
  (
    'account-teacher-local', 'teacher', 'teacher@classdesk.test',
    'teacher@classdesk.test', NULL, '本地老师',
    'pbkdf2_sha256$600000$ERITFBUWFxgZGhscHR4fIA==$Z42jxwNLDv2eSpPQT1da/q3dKCM2x5m2CKEpONRzqd0='
  ),
  (
    'account-student-local', 'student', '20230001',
    NULL, '20230001', '学生甲',
    'pbkdf2_sha256$600000$ISIjJCUmJygpKissLS4vMA==$tBI7X2sajLMH5JKreIhYRKAFFRtR22t9ibS4B8m9z80='
  );

INSERT OR IGNORE INTO students (
  id, account_id, gender, group_number, is_group_leader,
  default_assignment_expected, exam_preparation, attendance_order
) VALUES (
  'student-local-001', 'account-student-local', 'unspecified', 1, 0, 1, 0, 1
);

INSERT OR IGNORE INTO assignments (
  id, assigned_on, kind, due_at, status,
  created_by_account_id, updated_by_account_id
) VALUES (
  'assignment-local-draft', '2026-09-14', '练习',
  '2026-09-15T09:00:00.000Z', 'draft',
  'account-owner-local', 'account-owner-local'
);

INSERT OR IGNORE INTO assignment_targets (
  assignment_id, student_id, student_name_snapshot, group_number_snapshot
) VALUES (
  'assignment-local-draft', 'student-local-001', '学生甲', 1
);
