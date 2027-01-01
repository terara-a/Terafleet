-- Keep the previous contact time when a new policy clears reported_at.
ALTER TABLE dpc_profile ADD COLUMN last_sync_at INTEGER;
UPDATE dpc_profile SET last_sync_at=reported_at WHERE reported_at IS NOT NULL;

CREATE TABLE dpc_history (
  id INTEGER PRIMARY KEY,
  admin_sub TEXT NOT NULL,
  occurred_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  event TEXT NOT NULL,
  version INTEGER,
  blocked INTEGER
);
CREATE INDEX dpc_history_admin ON dpc_history(admin_sub, id);

-- Log only committed transitions, including writes from the previous Worker.
CREATE TRIGGER dpc_issue AFTER INSERT ON dpc_profile BEGIN
  INSERT INTO dpc_history(admin_sub,event) VALUES(NEW.admin_sub,'code');
END;
CREATE TRIGGER dpc_reissue AFTER UPDATE OF code_hash ON dpc_profile
WHEN NEW.code_hash IS NOT NULL BEGIN
  INSERT INTO dpc_history(admin_sub,event) VALUES(NEW.admin_sub,'code');
END;
CREATE TRIGGER dpc_enroll AFTER UPDATE OF device_hash ON dpc_profile BEGIN
  INSERT INTO dpc_history(admin_sub,event) VALUES(NEW.admin_sub,'enroll');
END;
CREATE TRIGGER dpc_change AFTER UPDATE OF version ON dpc_profile BEGIN
  INSERT INTO dpc_history(admin_sub,event,version,blocked)
    VALUES(NEW.admin_sub,'policy',NEW.version,NEW.blocked);
END;
CREATE TRIGGER dpc_sync AFTER UPDATE OF reported_at ON dpc_profile
WHEN NEW.reported_at IS NOT NULL BEGIN
  UPDATE dpc_profile SET last_sync_at=NEW.reported_at WHERE admin_sub=NEW.admin_sub;
  INSERT INTO dpc_history(admin_sub,event,version,blocked)
    SELECT NEW.admin_sub,NEW.result,NEW.version,NEW.blocked WHERE NEW.result IS NOT OLD.result;
END;
CREATE TRIGGER dpc_revoke AFTER DELETE ON dpc_profile BEGIN
  INSERT INTO dpc_history(admin_sub,event) VALUES(OLD.admin_sub,'revoke');
END;
CREATE TRIGGER dpc_trim AFTER INSERT ON dpc_history BEGIN
  DELETE FROM dpc_history WHERE admin_sub=NEW.admin_sub AND id <= (
    SELECT id FROM dpc_history WHERE admin_sub=NEW.admin_sub ORDER BY id DESC LIMIT 1 OFFSET 50
  );
END;
