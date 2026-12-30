-- Additive, inactive initialization: no creation from old teams, wallets or evidence.
CREATE TABLE IF NOT EXISTS oa_season_initializations (
 season TEXT PRIMARY KEY CHECK(length(season) BETWEEN 11 AND 28 AND season<>'2027-spring'),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json) AND json_type(manifest_json)='object'),
 state TEXT NOT NULL CHECK(state IN('pending','initialized')),
 actor_id TEXT NOT NULL REFERENCES people(id), requested_at TEXT NOT NULL,
 verified_at TEXT, authority_revision INTEGER,
 CHECK((state='pending' AND verified_at IS NULL AND authority_revision IS NULL) OR
       (state='initialized' AND verified_at IS NOT NULL AND authority_revision>=1))
);
CREATE TRIGGER IF NOT EXISTS oa_season_initializations_immutable_update BEFORE UPDATE ON oa_season_initializations
WHEN OLD.state<>'pending' OR NEW.state<>'initialized' OR NEW.season IS NOT OLD.season OR NEW.fingerprint IS NOT OLD.fingerprint OR NEW.manifest_json IS NOT OLD.manifest_json OR NEW.actor_id IS NOT OLD.actor_id OR NEW.requested_at IS NOT OLD.requested_at
BEGIN SELECT RAISE(ABORT,'initialization receipt immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_season_initializations_no_delete BEFORE DELETE ON oa_season_initializations BEGIN SELECT RAISE(ABORT,'initialization receipt immutable'); END;
CREATE TABLE IF NOT EXISTS oa_season_active_context (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), season TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1)
);
INSERT OR IGNORE INTO oa_season_active_context VALUES(1,'2027-spring',1);
CREATE TRIGGER IF NOT EXISTS oa_season_active_context_no_update BEFORE UPDATE ON oa_season_active_context BEGIN SELECT RAISE(ABORT,'season activation requires separate migration/approval'); END;
CREATE TRIGGER IF NOT EXISTS oa_season_active_context_no_delete BEFORE DELETE ON oa_season_active_context BEGIN SELECT RAISE(ABORT,'season activation requires separate migration/approval'); END;
CREATE TRIGGER IF NOT EXISTS oa_inactive_schedule_no_update BEFORE UPDATE ON oa_schedule_policy WHEN EXISTS(SELECT 1 FROM oa_season_initializations x WHERE x.season=OLD.season) BEGIN SELECT RAISE(ABORT,'inactive initialized schedule immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_inactive_schedule_no_delete BEFORE DELETE ON oa_schedule_policy WHEN EXISTS(SELECT 1 FROM oa_season_initializations x WHERE x.season=OLD.season) BEGIN SELECT RAISE(ABORT,'inactive initialized schedule immutable'); END;
