-- Only hashed, short-lived browser credentials. Never persist OIDC tokens.
CREATE TABLE admin_auth (
  digest TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('login', 'session')),
  expires_at INTEGER NOT NULL
);
CREATE INDEX admin_auth_expiry ON admin_auth(expires_at);
