ALTER TABLE students ADD COLUMN non_submission_reason TEXT
  CHECK (non_submission_reason IS NULL OR non_submission_reason IN ('exam_preparation', 'long_term_leave', 'other'));
