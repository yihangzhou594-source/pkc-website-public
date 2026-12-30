-- Additive migration 003. Isolated OA only; no live/main database or result writes.
CREATE TABLE IF NOT EXISTS oa_match_operations (
 id TEXT PRIMARY KEY, match_id TEXT NOT NULL REFERENCES matches(id),
 match_version INTEGER NOT NULL CHECK(match_version>=1),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
 state_json TEXT NOT NULL CHECK(json_valid(state_json)),
 version INTEGER NOT NULL CHECK(version>=1), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 started_at TEXT, retired_at TEXT, retired_by TEXT REFERENCES people(id), retired_reason TEXT,
 CHECK((retired_at IS NULL)=(retired_by IS NULL)), CHECK((retired_at IS NULL)=(retired_reason IS NULL)),
 CHECK(retired_at IS NULL OR (started_at IS NULL AND length(trim(retired_reason)) BETWEEN 1 AND 240))
);
CREATE UNIQUE INDEX IF NOT EXISTS oa_one_active_operation ON oa_match_operations(match_id) WHERE retired_at IS NULL;
CREATE TABLE IF NOT EXISTS oa_match_operation_events (
 id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES oa_match_operations(id),
 match_id TEXT NOT NULL REFERENCES matches(id), version INTEGER NOT NULL CHECK(version>=1),
 actor_id TEXT NOT NULL REFERENCES people(id), action TEXT NOT NULL, at TEXT NOT NULL,
 details_json TEXT NOT NULL CHECK(json_valid(details_json)), UNIQUE(operation_id,version)
);
CREATE INDEX IF NOT EXISTS oa_operation_events_match ON oa_match_operation_events(match_id,version);
CREATE TRIGGER IF NOT EXISTS oa_operation_snapshot_immutable BEFORE UPDATE ON oa_match_operations WHEN
 OLD.retired_at IS NOT NULL OR (NEW.retired_at IS NOT NULL AND (NEW.state_json IS NOT OLD.state_json OR NEW.started_at IS NOT NULL OR json_extract(OLD.state_json,'$.phase')<>'setup')) OR
 NEW.id<>OLD.id OR NEW.match_id<>OLD.match_id OR NEW.match_version<>OLD.match_version OR NEW.snapshot_json<>OLD.snapshot_json OR NEW.created_at<>OLD.created_at OR NEW.version<>OLD.version+1 OR (OLD.started_at IS NOT NULL AND NEW.started_at IS NOT OLD.started_at)
 BEGIN SELECT RAISE(ABORT,'operation snapshot immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_operation_no_delete BEFORE DELETE ON oa_match_operations BEGIN SELECT RAISE(ABORT,'operation immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_operation_event_no_update BEFORE UPDATE ON oa_match_operation_events BEGIN SELECT RAISE(ABORT,'event immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_operation_event_no_delete BEFORE DELETE ON oa_match_operation_events BEGIN SELECT RAISE(ABORT,'event immutable'); END;
