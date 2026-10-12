-- Synthetic, permanently read-only identity. No existing account or student data is changed.
-- Application guards reserve this ID; the hash corresponds to the public preview password.
-- Keep inactive for legacy Workers: only the new guarded login/session code admits this identity.
INSERT INTO accounts (id, role, identifier, email, display_name, password_hash, is_active)
VALUES (
  'classdesk-preview', 'owner', 'classdesk.preview@001', 'classdesk.preview@001', '预览账号',
  'pbkdf2_sha256$100000$rpx7mLcGFRmLoaABfPGiAA==$Y9uWEaDYpLV4qlDlxUk4ptks5iAknx1UprJqzTLI5lk=', 0
);
