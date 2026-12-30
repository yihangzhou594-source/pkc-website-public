-- Separate from matches.published and the formal-operations gates.
-- One append-only release stream per match. A withdrawal supersedes its previous snapshot.
CREATE TABLE IF NOT EXISTS oa_event_releases (
 match_id TEXT NOT NULL REFERENCES matches(id), release_revision INTEGER NOT NULL CHECK(release_revision>=1),
 match_version INTEGER NOT NULL CHECK(match_version>=1), action TEXT NOT NULL CHECK(action IN ('publish','withdraw')),
 snapshot TEXT CHECK(snapshot IS NULL OR json_valid(snapshot)),
 actor_id TEXT NOT NULL REFERENCES people(id), actor_epoch INTEGER NOT NULL CHECK(actor_epoch>=1), at TEXT NOT NULL,
 PRIMARY KEY(match_id,release_revision), CHECK((action='publish')=(snapshot IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS oa_event_polls (
 match_id TEXT NOT NULL REFERENCES matches(id), poll_revision INTEGER NOT NULL CHECK(poll_revision>=1),
 match_version INTEGER NOT NULL CHECK(match_version>=1), release_revision INTEGER NOT NULL CHECK(release_revision>=0),
 deadline TEXT NOT NULL, slots TEXT NOT NULL CHECK(json_valid(slots) AND json_type(slots)='array' AND json_array_length(slots) BETWEEN 1 AND 12),
 actor_id TEXT NOT NULL REFERENCES people(id), actor_epoch INTEGER NOT NULL CHECK(actor_epoch>=1), at TEXT NOT NULL, closed_at TEXT,
 PRIMARY KEY(match_id,poll_revision)
);
CREATE TABLE IF NOT EXISTS oa_event_replies (
 match_id TEXT NOT NULL, poll_revision INTEGER NOT NULL, person_id TEXT NOT NULL REFERENCES people(id),
 person_epoch INTEGER NOT NULL CHECK(person_epoch>=1), person_version INTEGER NOT NULL CHECK(person_version>=1),
 team_id TEXT NOT NULL REFERENCES teams(id), role TEXT NOT NULL CHECK(role IN ('captain','member')),
 reply_revision INTEGER NOT NULL CHECK(reply_revision>=1), at TEXT NOT NULL,
 choices TEXT NOT NULL CHECK(json_valid(choices) AND json_type(choices)='array' AND json_array_length(choices)<=12),
 PRIMARY KEY(match_id,poll_revision,person_id,person_epoch,person_version),
 FOREIGN KEY(match_id,poll_revision) REFERENCES oa_event_polls(match_id,poll_revision)
);
CREATE TRIGGER IF NOT EXISTS oa_event_release_no_update BEFORE UPDATE ON oa_event_releases
 BEGIN SELECT RAISE(ABORT,'release immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_event_release_no_delete BEFORE DELETE ON oa_event_releases
 BEGIN SELECT RAISE(ABORT,'release immutable'); END;
