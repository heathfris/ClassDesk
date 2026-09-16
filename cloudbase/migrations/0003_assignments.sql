BEGIN;

CREATE OR REPLACE FUNCTION assignment_options()
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'students', COALESCE(jsonb_agg(jsonb_build_object(
      'id', students.id,
      'name', accounts.display_name,
      'studentNumber', accounts.student_number,
      'groupNumber', students.group_number,
      'defaultExpected', students.default_assignment_expected
    ) ORDER BY students.attendance_order), '[]'::JSONB)
  )
  FROM students
  JOIN accounts ON accounts.id = students.account_id
  WHERE accounts.is_active = TRUE;
$$;

CREATE OR REPLACE FUNCTION assignment_list(p_account_id TEXT, p_now TIMESTAMPTZ)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_role TEXT;
  v_result JSONB;
BEGIN
  SELECT role INTO v_role FROM accounts WHERE id = p_account_id AND is_active = TRUE;
  IF v_role IS NULL THEN RAISE EXCEPTION 'account not found'; END IF;

  IF v_role = 'student' THEN
    SELECT jsonb_build_object('assignments', COALESCE(jsonb_agg(item ORDER BY due_at), '[]'::JSONB))
    INTO v_result
    FROM (
      SELECT assignments.due_at, jsonb_build_object(
        'id', assignments.id,
        'title', assignments.title,
        'assignedOn', assignments.assigned_on,
        'kind', assignments.kind,
        'note', assignments.note,
        'dueAt', assignments.due_at,
        'status', assignments.status,
        'exportSequence', assignments.export_sequence,
        'publishedAt', assignments.published_at,
        'trashedAt', assignments.trashed_at,
        'recycleUntil', assignments.recycle_until,
        'deletedAt', assignments.deleted_at,
        'expectedCount', 1,
        'bucket', CASE WHEN p_now <= assignments.due_at THEN 'pending' ELSE 'recent' END,
        'submission', CASE WHEN submissions.id IS NULL THEN 'null'::JSONB ELSE jsonb_build_object(
          'originalFilename', submissions.original_filename,
          'fileSize', submissions.file_size,
          'submittedAt', submissions.submitted_at
        ) END
      ) AS item
      FROM assignments
      JOIN assignment_targets ON assignment_targets.assignment_id = assignments.id
      JOIN students ON students.id = assignment_targets.student_id
      LEFT JOIN submissions ON submissions.assignment_id = assignments.id
        AND submissions.student_id = students.id AND submissions.deleted_at IS NULL
      WHERE students.account_id = p_account_id
        AND assignments.status = 'published'
        AND assignments.deleted_at IS NULL
        AND assignment_targets.is_expected = TRUE
        AND assignments.due_at > p_now - INTERVAL '7 days'
    ) rows;
  ELSE
    SELECT jsonb_build_object('assignments', COALESCE(jsonb_agg(item ORDER BY created_at DESC), '[]'::JSONB))
    INTO v_result
    FROM (
      SELECT assignments.created_at, jsonb_build_object(
        'id', assignments.id,
        'title', assignments.title,
        'assignedOn', assignments.assigned_on,
        'kind', assignments.kind,
        'note', assignments.note,
        'dueAt', assignments.due_at,
        'status', assignments.status,
        'exportSequence', assignments.export_sequence,
        'publishedAt', assignments.published_at,
        'trashedAt', assignments.trashed_at,
        'recycleUntil', assignments.recycle_until,
        'deletedAt', assignments.deleted_at,
        'expectedCount', (SELECT COUNT(*) FROM assignment_targets
          WHERE assignment_id = assignments.id AND is_expected = TRUE)
      ) AS item
      FROM assignments
      WHERE assignments.deleted_at IS NULL
        AND (assignments.status <> 'trashed' OR assignments.recycle_until > p_now)
    ) rows;
  END IF;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION assignment_create(
  p_actor_id TEXT,
  p_assignment_id TEXT,
  p_title TEXT,
  p_assigned_on DATE,
  p_kind TEXT,
  p_due_at TIMESTAMPTZ,
  p_note TEXT,
  p_target_student_ids TEXT[]
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_count INTEGER;
  v_result JSONB;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM accounts WHERE id = p_actor_id AND role IN ('owner', 'teacher') AND is_active = TRUE) THEN
    RAISE EXCEPTION 'administrator required';
  END IF;
  SELECT COUNT(*) INTO v_count
  FROM students JOIN accounts ON accounts.id = students.account_id
  WHERE students.id = ANY(p_target_student_ids) AND accounts.is_active = TRUE;
  IF v_count <> cardinality(p_target_student_ids) OR v_count = 0 THEN
    RAISE EXCEPTION 'invalid assignment targets';
  END IF;

  INSERT INTO assignments (
    id, title, assigned_on, kind, due_at, note, created_by_account_id, updated_by_account_id
  ) VALUES (
    p_assignment_id, p_title, p_assigned_on, p_kind, p_due_at, p_note, p_actor_id, p_actor_id
  );

  INSERT INTO assignment_targets (
    assignment_id, student_id, student_name_snapshot, group_number_snapshot, is_expected
  )
  SELECT p_assignment_id, students.id, accounts.display_name, students.group_number, TRUE
  FROM students JOIN accounts ON accounts.id = students.account_id
  WHERE students.id = ANY(p_target_student_ids) AND accounts.is_active = TRUE;

  SELECT jsonb_build_object(
    'id', p_assignment_id, 'title', p_title, 'assignedOn', p_assigned_on,
    'kind', p_kind, 'dueAt', p_due_at, 'note', p_note,
    'targetStudentIds', to_jsonb(p_target_student_ids), 'status', 'draft'
  ) INTO v_result;

  INSERT INTO audit_events (id, actor_account_id, action, target_type, target_id, result, after_json)
  VALUES (gen_random_uuid()::TEXT, p_actor_id, 'assignment.create', 'assignment', p_assignment_id, 'success', v_result);
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION assignment_publish(
  p_actor_id TEXT,
  p_assignment_id TEXT,
  p_now TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_assignment assignments%ROWTYPE;
  v_sequence INTEGER;
  v_result JSONB;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM accounts WHERE id = p_actor_id AND role IN ('owner', 'teacher') AND is_active = TRUE) THEN
    RAISE EXCEPTION 'administrator required';
  END IF;
  SELECT * INTO v_assignment FROM assignments
  WHERE id = p_assignment_id AND deleted_at IS NULL
  FOR UPDATE;
  IF v_assignment.id IS NULL THEN RAISE EXCEPTION 'assignment not found'; END IF;
  IF v_assignment.status <> 'draft' THEN RAISE EXCEPTION 'only draft assignments can be published'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_assignment.assigned_on::TEXT || v_assignment.kind));
  SELECT COALESCE(MAX(export_sequence), 0) + 1 INTO v_sequence
  FROM assignments
  WHERE assigned_on = v_assignment.assigned_on AND kind = v_assignment.kind;

  UPDATE assignment_targets targets
  SET student_name_snapshot = accounts.display_name,
      group_number_snapshot = students.group_number
  FROM students JOIN accounts ON accounts.id = students.account_id
  WHERE targets.assignment_id = p_assignment_id
    AND targets.student_id = students.id
    AND accounts.is_active = TRUE;

  UPDATE assignments SET
    status = 'published', published_at = p_now, export_sequence = v_sequence,
    updated_by_account_id = p_actor_id, updated_at = p_now
  WHERE id = p_assignment_id;

  SELECT jsonb_build_object(
    'id', id, 'title', title, 'assignedOn', assigned_on, 'kind', kind,
    'note', note, 'dueAt', due_at, 'status', status,
    'exportSequence', export_sequence, 'publishedAt', published_at,
    'trashedAt', trashed_at, 'recycleUntil', recycle_until,
    'deletedAt', deleted_at,
    'expectedCount', (SELECT COUNT(*) FROM assignment_targets
      WHERE assignment_id = p_assignment_id AND is_expected = TRUE),
    'targetStudentIds', (SELECT COALESCE(jsonb_agg(student_id ORDER BY created_at), '[]'::JSONB)
      FROM assignment_targets WHERE assignment_id = p_assignment_id AND is_expected = TRUE)
  ) INTO v_result FROM assignments WHERE id = p_assignment_id;

  INSERT INTO audit_events (id, actor_account_id, action, target_type, target_id, result, after_json)
  VALUES (gen_random_uuid()::TEXT, p_actor_id, 'assignment.publish', 'assignment', p_assignment_id, 'success', v_result);
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION assignment_submission_status(p_account_id TEXT, p_now TIMESTAMPTZ)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_role TEXT;
  v_group INTEGER;
  v_leader BOOLEAN;
  v_result JSONB;
BEGIN
  SELECT accounts.role, students.group_number, students.is_group_leader
  INTO v_role, v_group, v_leader
  FROM accounts LEFT JOIN students ON students.account_id = accounts.id
  WHERE accounts.id = p_account_id AND accounts.is_active = TRUE;

  IF v_role IN ('owner', 'teacher') THEN
    SELECT jsonb_build_object('assignments', COALESCE(jsonb_agg(assignment ORDER BY due_at DESC), '[]'::JSONB))
    INTO v_result
    FROM (
      SELECT a.due_at, jsonb_build_object(
        'id', a.id, 'title', a.title, 'assignedOn', a.assigned_on,
        'kind', a.kind, 'dueAt', a.due_at,
        'groups', (SELECT COALESCE(jsonb_agg(group_item ORDER BY group_number), '[]'::JSONB)
          FROM (SELECT t.group_number_snapshot AS group_number, jsonb_build_object(
            'groupNumber', t.group_number_snapshot,
            'members', jsonb_agg(jsonb_build_object(
              'studentId', t.student_id, 'name', t.student_name_snapshot,
              'submittedAt', s.submitted_at
            ) ORDER BY t.student_name_snapshot)
          ) AS group_item
          FROM assignment_targets t
          LEFT JOIN submissions s ON s.assignment_id = t.assignment_id
            AND s.student_id = t.student_id AND s.deleted_at IS NULL
          WHERE t.assignment_id = a.id AND t.is_expected = TRUE
          GROUP BY t.group_number_snapshot) groups)
      ) AS assignment
      FROM assignments a
      WHERE a.status = 'published' AND a.deleted_at IS NULL
    ) rows;
    RETURN v_result;
  END IF;

  IF v_role = 'student' AND v_leader = TRUE THEN
    SELECT jsonb_build_object(
      'groupNumber', v_group,
      'assignments', COALESCE(jsonb_agg(assignment ORDER BY due_at), '[]'::JSONB)
    ) INTO v_result
    FROM (
      SELECT a.due_at, jsonb_build_object(
        'id', a.id, 'title', a.title, 'assignedOn', a.assigned_on,
        'kind', a.kind, 'dueAt', a.due_at,
        'members', jsonb_agg(jsonb_build_object(
          'studentId', t.student_id, 'name', t.student_name_snapshot,
          'submittedAt', s.submitted_at
        ) ORDER BY students.attendance_order)
      ) AS assignment
      FROM assignments a
      JOIN assignment_targets t ON t.assignment_id = a.id
      JOIN students ON students.id = t.student_id
      LEFT JOIN submissions s ON s.assignment_id = a.id
        AND s.student_id = t.student_id AND s.deleted_at IS NULL
      WHERE a.status = 'published' AND a.deleted_at IS NULL
        AND a.due_at >= p_now - INTERVAL '7 days'
        AND t.group_number_snapshot = v_group AND t.is_expected = TRUE
      GROUP BY a.id
    ) rows;
    RETURN v_result;
  END IF;

  RAISE EXCEPTION 'group leader or administrator required';
END;
$$;

COMMIT;
