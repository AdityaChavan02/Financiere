-- Failed sign-ins per email, for the per-account sign-in limit (counted over the last few minutes on every login).
CREATE INDEX audit_login_failed_email ON audit_events ((lower(detail->>'email')), at DESC)
  WHERE action = 'auth.login_failed';
