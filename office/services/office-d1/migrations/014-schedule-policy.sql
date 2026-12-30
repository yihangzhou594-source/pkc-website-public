-- Additive scheduling policy; existing releases and matches are unchanged.
CREATE TABLE IF NOT EXISTS oa_schedule_policy (
 season TEXT PRIMARY KEY,
 revision INTEGER NOT NULL CHECK(revision>=1),
 start_day TEXT NOT NULL CHECK(length(start_day)=10),
 end_day TEXT CHECK(end_day IS NULL OR length(end_day)=10),
 breaks TEXT NOT NULL CHECK(json_valid(breaks) AND json_type(breaks)='array'),
 bo3_minutes INTEGER NOT NULL CHECK(bo3_minutes BETWEEN 15 AND 720),
 bo5_minutes INTEGER NOT NULL CHECK(bo5_minutes BETWEEN 15 AND 720),
 bo7_minutes INTEGER NOT NULL CHECK(bo7_minutes BETWEEN 15 AND 720),
 format TEXT NOT NULL CHECK(format IN ('unconfirmed','groups','swiss','knockout','custom')),
 updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO oa_schedule_policy VALUES
 ('2027-spring',1,'2027-01-25',NULL,'[{"start":"2027-02-06","end":"2027-02-14"}]',120,180,240,'unconfirmed','2026-12-29T00:00:00.000Z');
CREATE TABLE IF NOT EXISTS oa_match_schedule_duration (
 match_id TEXT PRIMARY KEY REFERENCES matches(id),
 minutes INTEGER NOT NULL CHECK(minutes BETWEEN 15 AND 720)
);
