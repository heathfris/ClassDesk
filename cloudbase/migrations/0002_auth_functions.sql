BEGIN;

CREATE FUNCTION auth_create_session(
  p_session_id TEXT,
  p_account_id TEXT,
  p_token_hash TEXT,
  p_expires_at TIMESTAMPTZ,
  p_last_seen_at TIMESTAMPTZ,
  p_action TEXT
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO sessions (id, account_id, token_hash, expires_at, last_seen_at)
  VALUES (p_session_id, p_account_id, p_token_hash, p_expires_at, p_last_seen_at);

  INSERT INTO audit_events (id, actor_account_id, action, target_type, target_id, result)
  VALUES (gen_random_uuid()::TEXT, p_account_id, p_action, 'account', p_account_id, 'success');
END;
$$;

CREATE FUNCTION auth_record_login_failure(p_account_id TEXT)
RETURNS VOID
LANGUAGE SQL
AS $$
  INSERT INTO audit_events (id, actor_account_id, action, target_type, target_id, result)
  VALUES (gen_random_uuid()::TEXT, NULL, 'auth.login', 'account', p_account_id, 'failure');
$$;

CREATE FUNCTION auth_logout(p_token_hash TEXT, p_now TIMESTAMPTZ)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_account_id TEXT;
BEGIN
  UPDATE sessions
  SET revoked_at = p_now
  WHERE token_hash = p_token_hash AND revoked_at IS NULL
  RETURNING account_id INTO v_account_id;

  IF v_account_id IS NOT NULL THEN
    INSERT INTO audit_events (id, actor_account_id, action, target_type, target_id, result)
    VALUES (gen_random_uuid()::TEXT, v_account_id, 'auth.logout', 'account', v_account_id, 'success');
  END IF;
END;
$$;

CREATE FUNCTION auth_change_password(
  p_account_id TEXT,
  p_password_hash TEXT,
  p_now TIMESTAMPTZ,
  p_session_id TEXT,
  p_token_hash TEXT,
  p_expires_at TIMESTAMPTZ
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE accounts
  SET password_hash = p_password_hash, password_changed_at = p_now, updated_at = p_now
  WHERE id = p_account_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'account not found';
  END IF;

  UPDATE sessions SET revoked_at = p_now
  WHERE account_id = p_account_id AND revoked_at IS NULL;

  INSERT INTO sessions (id, account_id, token_hash, expires_at, last_seen_at)
  VALUES (p_session_id, p_account_id, p_token_hash, p_expires_at, p_now);

  INSERT INTO audit_events (id, actor_account_id, action, target_type, target_id, result)
  VALUES (
    gen_random_uuid()::TEXT, p_account_id, 'auth.password_change',
    'account', p_account_id, 'success'
  );
END;
$$;

COMMIT;
