BEGIN;

CREATE OR REPLACE FUNCTION submission_create_upload(
  p_actor_id TEXT,
  p_assignment_id TEXT,
  p_upload_id TEXT,
  p_object_key TEXT,
  p_original_filename TEXT,
  p_declared_size INTEGER,
  p_expires_at TIMESTAMPTZ,
  p_now TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_student_id TEXT;
  v_old submission_uploads%ROWTYPE;
BEGIN
  SELECT students.id INTO v_student_id
  FROM students JOIN accounts ON accounts.id = students.account_id
  WHERE accounts.id = p_actor_id AND accounts.role = 'student' AND accounts.is_active = TRUE;
  IF v_student_id IS NULL THEN RAISE EXCEPTION 'active student required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM assignments
    JOIN assignment_targets ON assignment_targets.assignment_id = assignments.id
      AND assignment_targets.student_id = v_student_id
    WHERE assignments.id = p_assignment_id AND assignments.status = 'published'
      AND assignments.deleted_at IS NULL AND assignment_targets.is_expected = TRUE
      AND p_now < assignments.due_at
  ) THEN RAISE EXCEPTION 'assignment is not eligible'; END IF;

  SELECT * INTO v_old FROM submission_uploads
  WHERE assignment_id = p_assignment_id AND student_id = v_student_id FOR UPDATE;
  IF v_old.id IS NOT NULL THEN
    INSERT INTO object_cleanup (object_key, cleanup_after, reason)
    VALUES (v_old.object_key, v_old.expires_at, 'upload-ticket-replaced')
    ON CONFLICT (object_key) DO UPDATE SET cleanup_after = EXCLUDED.cleanup_after, reason = EXCLUDED.reason;
  END IF;
  INSERT INTO submission_uploads (
    id, assignment_id, student_id, object_key, original_filename, declared_size, expires_at
  ) VALUES (
    p_upload_id, p_assignment_id, v_student_id, p_object_key, p_original_filename, p_declared_size, p_expires_at
  )
  ON CONFLICT (assignment_id, student_id) DO UPDATE SET
    id = EXCLUDED.id, object_key = EXCLUDED.object_key,
    original_filename = EXCLUDED.original_filename,
    declared_size = EXCLUDED.declared_size, expires_at = EXCLUDED.expires_at,
    created_at = p_now;
  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

CREATE OR REPLACE FUNCTION submission_get_upload(p_actor_id TEXT, p_upload_id TEXT, p_now TIMESTAMPTZ)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_upload submission_uploads%ROWTYPE;
BEGIN
  SELECT uploads.* INTO v_upload
  FROM submission_uploads uploads
  JOIN students ON students.id = uploads.student_id
  JOIN accounts ON accounts.id = students.account_id
  JOIN assignments ON assignments.id = uploads.assignment_id
  JOIN assignment_targets targets ON targets.assignment_id = uploads.assignment_id
    AND targets.student_id = uploads.student_id
  WHERE uploads.id = p_upload_id AND accounts.id = p_actor_id
    AND accounts.role = 'student' AND accounts.is_active = TRUE
    AND assignments.status = 'published' AND assignments.deleted_at IS NULL
    AND targets.is_expected = TRUE AND p_now < assignments.due_at
    AND p_now < uploads.expires_at;
  IF v_upload.id IS NULL THEN RAISE EXCEPTION 'upload ticket is unavailable'; END IF;
  RETURN jsonb_build_object('objectKey', v_upload.object_key, 'declaredSize', v_upload.declared_size);
END;
$$;

CREATE OR REPLACE FUNCTION submission_complete(
  p_actor_id TEXT,
  p_upload_id TEXT,
  p_actual_size INTEGER,
  p_etag TEXT,
  p_now TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_upload submission_uploads%ROWTYPE;
  v_old submissions%ROWTYPE;
  v_due_at TIMESTAMPTZ;
  v_submission_id TEXT := gen_random_uuid()::TEXT;
  v_action TEXT := 'submission.create';
  v_after JSONB;
BEGIN
  SELECT uploads.* INTO v_upload
  FROM submission_uploads uploads
  JOIN students ON students.id = uploads.student_id
  JOIN accounts ON accounts.id = students.account_id
  WHERE uploads.id = p_upload_id AND accounts.id = p_actor_id
    AND accounts.role = 'student' AND accounts.is_active = TRUE
  FOR UPDATE OF uploads;
  IF v_upload.id IS NULL OR v_upload.expires_at <= p_now THEN RAISE EXCEPTION 'upload ticket is unavailable'; END IF;
  IF v_upload.declared_size <> p_actual_size THEN RAISE EXCEPTION 'uploaded size mismatch'; END IF;

  SELECT assignments.due_at INTO v_due_at
  FROM assignments JOIN assignment_targets targets ON targets.assignment_id = assignments.id
    AND targets.student_id = v_upload.student_id
  WHERE assignments.id = v_upload.assignment_id AND assignments.status = 'published'
    AND assignments.deleted_at IS NULL AND targets.is_expected = TRUE
    AND p_now < assignments.due_at;
  IF v_due_at IS NULL THEN RAISE EXCEPTION 'assignment is not eligible'; END IF;

  SELECT * INTO v_old FROM submissions
  WHERE assignment_id = v_upload.assignment_id AND student_id = v_upload.student_id FOR UPDATE;
  IF v_old.id IS NOT NULL THEN
    v_action := 'submission.replace';
    INSERT INTO object_cleanup (object_key, cleanup_after, reason)
    VALUES (v_old.object_key, p_now, 'submission-replaced')
    ON CONFLICT (object_key) DO UPDATE SET cleanup_after = EXCLUDED.cleanup_after, reason = EXCLUDED.reason;
  END IF;

  INSERT INTO submissions (
    id, assignment_id, student_id, object_key, original_filename, file_extension,
    file_size, etag, submitted_at, expires_at, deleted_at, object_deleted_at
  ) VALUES (
    v_submission_id, v_upload.assignment_id, v_upload.student_id, v_upload.object_key,
    v_upload.original_filename, lower(split_part(v_upload.original_filename, '.', -1)),
    p_actual_size, p_etag, p_now, v_due_at + INTERVAL '7 days', NULL, NULL
  )
  ON CONFLICT (assignment_id, student_id) DO UPDATE SET
    id = EXCLUDED.id, object_key = EXCLUDED.object_key,
    original_filename = EXCLUDED.original_filename, file_extension = EXCLUDED.file_extension,
    file_size = EXCLUDED.file_size, etag = EXCLUDED.etag,
    submitted_at = EXCLUDED.submitted_at, expires_at = EXCLUDED.expires_at,
    deleted_at = NULL, object_deleted_at = NULL;
  DELETE FROM submission_uploads WHERE id = v_upload.id;

  v_after := jsonb_build_object(
    'originalFilename', v_upload.original_filename,
    'fileSize', p_actual_size,
    'submittedAt', p_now
  );
  INSERT INTO audit_events (id, actor_account_id, action, target_type, target_id, result, before_json, after_json)
  VALUES (
    gen_random_uuid()::TEXT, p_actor_id, v_action, 'submission', v_submission_id, 'success',
    CASE WHEN v_old.id IS NULL THEN NULL ELSE jsonb_build_object(
      'originalFilename', v_old.original_filename, 'fileSize', v_old.file_size, 'submittedAt', v_old.submitted_at
    ) END,
    v_after
  );
  RETURN jsonb_build_object(
    'submission', v_after,
    'replacedObjectKey', CASE WHEN v_old.id IS NULL THEN NULL ELSE v_old.object_key END
  );
END;
$$;

CREATE OR REPLACE FUNCTION submission_cleanup_complete(p_object_key TEXT)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM object_cleanup WHERE object_key = p_object_key;
  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

COMMIT;
