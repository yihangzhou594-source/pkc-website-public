-- Additive OA-only immutable archive receipts and future-season drafts.
-- Does not close registration, delete evidence, or initialize authoritative season tables.
CREATE TABLE IF NOT EXISTS oa_season_archives (
 season TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 authority_revision INTEGER NOT NULL CHECK(authority_revision>=1),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json) AND json_type(snapshot_json)='object'),
 checks_json TEXT NOT NULL CHECK(json_valid(checks_json) AND json_type(checks_json)='object'),
 actor_id TEXT NOT NULL REFERENCES people(id), recorded_at TEXT NOT NULL,
 PRIMARY KEY(season,revision), UNIQUE(season,fingerprint)
);
CREATE TRIGGER IF NOT EXISTS oa_season_archives_no_update BEFORE UPDATE ON oa_season_archives BEGIN SELECT RAISE(ABORT,'archive receipt immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_season_archives_no_delete BEFORE DELETE ON oa_season_archives BEGIN SELECT RAISE(ABORT,'archive receipt immutable'); END;

CREATE TABLE IF NOT EXISTS oa_season_initialization_drafts (
 season TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 draft_json TEXT NOT NULL CHECK(json_valid(draft_json) AND json_type(draft_json)='object'),
 actor_id TEXT NOT NULL REFERENCES people(id), recorded_at TEXT NOT NULL,
 PRIMARY KEY(season,revision)
);
CREATE TRIGGER IF NOT EXISTS oa_season_initialization_no_update BEFORE UPDATE ON oa_season_initialization_drafts BEGIN SELECT RAISE(ABORT,'initialization draft immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_season_initialization_no_delete BEFORE DELETE ON oa_season_initialization_drafts BEGIN SELECT RAISE(ABORT,'initialization draft immutable'); END;
