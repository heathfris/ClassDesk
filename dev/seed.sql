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
    'pbkdf2_sha256$100000$AQIDBAUGBwgJCgsMDQ4PEA==$3w+Zx+rvyNW2SGDzsT/F+T2agV9Z1ePCxdBFDnpqnBE='
  ),
  (
    'account-teacher-local', 'teacher', 'teacher@classdesk.test',
    'teacher@classdesk.test', NULL, '本地老师',
    'pbkdf2_sha256$100000$ERITFBUWFxgZGhscHR4fIA==$iK4skAkChtabqmgJ5cD+vR2L2tnz3LuYFUoRlDycG+A='
  ),
  (
    'account-student-local', 'student', '20230001',
    NULL, '20230001', '学生甲',
    'pbkdf2_sha256$100000$ISIjJCUmJygpKissLS4vMA==$ufCKgNr84Po67/uNvdx9X7vaDNsQekMCKOmoDhC+K7c='
  );

INSERT OR IGNORE INTO students (
  id, account_id, gender, group_number, is_group_leader,
  default_assignment_expected, exam_preparation, attendance_order,
  in_completion_ledger, ledger_blank_from
) VALUES (
  'student-local-001', 'account-student-local', 'unspecified', 1, 0, 1, 0, 1, 1, NULL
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

UPDATE students SET is_group_leader = 1 WHERE id = 'student-local-001';

INSERT OR IGNORE INTO accounts (
  id, role, identifier, email, student_number, display_name, password_hash
) VALUES
  ('account-student-local-002', 'student', '20230002', NULL, '20230002', '学生乙', 'pbkdf2_sha256$100000$ISIjJCUmJygpKissLS4vMA==$ufCKgNr84Po67/uNvdx9X7vaDNsQekMCKOmoDhC+K7c='),
  ('account-student-local-003', 'student', '20230003', NULL, '20230003', '学生丙', 'pbkdf2_sha256$100000$ISIjJCUmJygpKissLS4vMA==$ufCKgNr84Po67/uNvdx9X7vaDNsQekMCKOmoDhC+K7c='),
  ('account-student-local-004', 'student', '20230004', NULL, '20230004', '学生丁', 'pbkdf2_sha256$100000$ISIjJCUmJygpKissLS4vMA==$ufCKgNr84Po67/uNvdx9X7vaDNsQekMCKOmoDhC+K7c='),
  ('account-student-local-005', 'student', '20230005', NULL, '20230005', '学生戊', 'pbkdf2_sha256$100000$ISIjJCUmJygpKissLS4vMA==$ufCKgNr84Po67/uNvdx9X7vaDNsQekMCKOmoDhC+K7c=');

INSERT OR IGNORE INTO students (
  id, account_id, gender, group_number, is_group_leader,
  default_assignment_expected, exam_preparation, attendance_order,
  in_completion_ledger, ledger_blank_from
) VALUES
  ('student-local-002', 'account-student-local-002', 'unspecified', 1, 0, 1, 0, 2, 1, NULL),
  ('student-local-003', 'account-student-local-003', 'unspecified', 1, 0, 1, 0, 3, 1, NULL),
  ('student-local-004', 'account-student-local-004', 'unspecified', 1, 0, 1, 0, 4, 1, NULL),
  ('student-local-005', 'account-student-local-005', 'unspecified', 1, 0, 1, 0, 5, 1, NULL);

INSERT OR IGNORE INTO assignment_targets (
  assignment_id, student_id, student_name_snapshot, group_number_snapshot
) VALUES
  ('assignment-local-draft', 'student-local-002', '学生乙', 1),
  ('assignment-local-draft', 'student-local-003', '学生丙', 1),
  ('assignment-local-draft', 'student-local-004', '学生丁', 1),
  ('assignment-local-draft', 'student-local-005', '学生戊', 1);

UPDATE accounts
SET password_hash = 'pbkdf2_sha256$100000$AQIDBAUGBwgJCgsMDQ4PEA==$3w+Zx+rvyNW2SGDzsT/F+T2agV9Z1ePCxdBFDnpqnBE='
WHERE id = 'account-owner-local';

UPDATE accounts
SET password_hash = 'pbkdf2_sha256$100000$ERITFBUWFxgZGhscHR4fIA==$iK4skAkChtabqmgJ5cD+vR2L2tnz3LuYFUoRlDycG+A='
WHERE id = 'account-teacher-local';

UPDATE accounts
SET password_hash = 'pbkdf2_sha256$100000$ISIjJCUmJygpKissLS4vMA==$ufCKgNr84Po67/uNvdx9X7vaDNsQekMCKOmoDhC+K7c='
WHERE id IN (
  'account-student-local',
  'account-student-local-002',
  'account-student-local-003',
  'account-student-local-004',
  'account-student-local-005'
);
