-- One iOS app registration per administrator for the PoC. Leave historical setup_state intact.
CREATE TABLE ios_profile (
  admin_sub TEXT PRIMARY KEY NOT NULL,
  code_hash TEXT UNIQUE,
  expires_at INTEGER,
  device_hash TEXT UNIQUE,
  version INTEGER NOT NULL DEFAULT 1,
  mask INTEGER NOT NULL DEFAULT 0 CHECK (mask IN (0,1)),
  result TEXT CHECK (result IN ('ok','failed')),
  reported_at INTEGER,
  CHECK ((device_hash IS NULL AND code_hash IS NOT NULL AND expires_at IS NOT NULL)
      OR (device_hash IS NOT NULL AND code_hash IS NULL AND expires_at IS NULL))
);
