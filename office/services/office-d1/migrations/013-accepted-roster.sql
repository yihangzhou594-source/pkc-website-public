-- Read-only-authority projection, independent of OA login credentials and privileges.
CREATE TABLE IF NOT EXISTS oa_accepted_roster_snapshots (
 season TEXT PRIMARY KEY CHECK(season='2027-spring'), as_of TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>=1), snapshot_hash TEXT NOT NULL CHECK(length(snapshot_hash)=64),
 team_count INTEGER NOT NULL CHECK(team_count BETWEEN 0 AND 20), member_count INTEGER NOT NULL CHECK(member_count BETWEEN 0 AND 120),
 synced_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS oa_accepted_roster_teams (
 season TEXT NOT NULL CHECK(season='2027-spring'), team_id TEXT NOT NULL, name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 40),
 slot INTEGER NOT NULL CHECK(slot BETWEEN 1 AND 20), PRIMARY KEY(season,team_id), UNIQUE(season,slot)
);
CREATE TABLE IF NOT EXISTS oa_accepted_roster_members (
 season TEXT NOT NULL CHECK(season='2027-spring'), subject_key TEXT NOT NULL CHECK(length(subject_key)=64), team_id TEXT NOT NULL,
 alias TEXT NOT NULL CHECK(length(trim(alias)) BETWEEN 1 AND 40), role TEXT NOT NULL CHECK(role IN('captain','member')),
 PRIMARY KEY(season,subject_key), FOREIGN KEY(season,team_id) REFERENCES oa_accepted_roster_teams(season,team_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS oa_accepted_roster_captain ON oa_accepted_roster_members(season,team_id) WHERE role='captain';

-- Scheduled sync writes are independently fenced: a failed CAS aborts the whole D1 batch.
CREATE TABLE IF NOT EXISTS oa_accepted_roster_auto_audit (
 id TEXT PRIMARY KEY, season TEXT NOT NULL CHECK(season='2027-spring'), at TEXT NOT NULL,
 source_as_of TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1),
 team_count INTEGER NOT NULL CHECK(team_count BETWEEN 0 AND 20), member_count INTEGER NOT NULL CHECK(member_count BETWEEN 0 AND 120),
 proof INTEGER NOT NULL CHECK(proof=1)
);
CREATE TRIGGER IF NOT EXISTS oa_roster_auto_audit_no_update BEFORE UPDATE ON oa_accepted_roster_auto_audit BEGIN SELECT RAISE(ABORT,'roster sync audit immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_roster_auto_audit_no_delete BEFORE DELETE ON oa_accepted_roster_auto_audit BEGIN SELECT RAISE(ABORT,'roster sync audit immutable'); END;
