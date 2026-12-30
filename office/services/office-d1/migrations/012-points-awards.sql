-- Candidate, additive D1 migration. Does not alter old ranking/scores/data.
-- Defaults may be changed before FUTURE publications with separate authorization.
CREATE TABLE IF NOT EXISTS oa_prediction_scoring_defaults (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 exact_points INTEGER NOT NULL CHECK(exact_points BETWEEN 1 AND 99),
 winner_points INTEGER NOT NULL CHECK(winner_points BETWEEN 1 AND exact_points)
);
INSERT OR IGNORE INTO oa_prediction_scoring_defaults VALUES(1,3,1);
CREATE TABLE IF NOT EXISTS oa_prediction_scoring (
 match_id TEXT NOT NULL,
 match_version INTEGER NOT NULL,
 release_revision INTEGER NOT NULL,
 exact_points INTEGER NOT NULL CHECK(exact_points BETWEEN 1 AND 99),
 winner_points INTEGER NOT NULL CHECK(winner_points BETWEEN 1 AND exact_points),
 PRIMARY KEY(match_id,match_version,release_revision)
);
-- Previously published versions retain their original formula, not a later default.
INSERT OR IGNORE INTO oa_prediction_scoring
 SELECT match_id,match_version,release_revision,3,1 FROM oa_event_releases WHERE action='publish';
CREATE TRIGGER IF NOT EXISTS oa_prediction_scoring_on_publish
AFTER INSERT ON oa_event_releases WHEN NEW.action='publish'
BEGIN
 INSERT INTO oa_prediction_scoring
 SELECT NEW.match_id,NEW.match_version,NEW.release_revision,exact_points,winner_points
 FROM oa_prediction_scoring_defaults WHERE singleton=1;
END;
CREATE TRIGGER IF NOT EXISTS oa_prediction_scoring_immutable_update
 BEFORE UPDATE ON oa_prediction_scoring BEGIN SELECT RAISE(ABORT,'immutable scoring policy'); END;
CREATE TRIGGER IF NOT EXISTS oa_prediction_scoring_immutable_delete
 BEFORE DELETE ON oa_prediction_scoring BEGIN SELECT RAISE(ABORT,'immutable scoring policy'); END;

-- Automatic final points release from an authenticated committed Live report is immutable. The match key (not merely
-- its replaceable published version) is unique within this season's D1 data.
CREATE TABLE IF NOT EXISTS oa_prediction_point_releases (
 season TEXT NOT NULL,
 match_id TEXT PRIMARY KEY NOT NULL REFERENCES matches(id),
 match_version INTEGER NOT NULL,
 release_revision INTEGER NOT NULL,
 result_revision INTEGER NOT NULL CHECK(result_revision>=1),
 score_a INTEGER NOT NULL,
 score_b INTEGER NOT NULL,
 exact_points INTEGER NOT NULL CHECK(exact_points BETWEEN 1 AND 99),
 winner_points INTEGER NOT NULL CHECK(winner_points BETWEEN 1 AND exact_points),
 source TEXT NOT NULL CHECK(source='live'),
 released_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS oa_points_release_immutable_update
 BEFORE UPDATE ON oa_prediction_point_releases BEGIN SELECT RAISE(ABORT,'immutable points release'); END;
CREATE TRIGGER IF NOT EXISTS oa_points_release_immutable_delete
 BEFORE DELETE ON oa_prediction_point_releases BEGIN SELECT RAISE(ABORT,'immutable points release'); END;

CREATE TABLE IF NOT EXISTS oa_prediction_point_outbox (
 match_id TEXT NOT NULL REFERENCES oa_prediction_point_releases(match_id),
 subject TEXT NOT NULL, points INTEGER NOT NULL CHECK(points BETWEEN 1 AND 99),
 created_at TEXT NOT NULL,
 delivered_at TEXT,
 PRIMARY KEY(match_id,subject)
);
CREATE TRIGGER IF NOT EXISTS oa_points_outbox_immutable
 BEFORE UPDATE ON oa_prediction_point_outbox WHEN
  NEW.match_id<>OLD.match_id OR NEW.subject<>OLD.subject OR NEW.points<>OLD.points OR NEW.created_at<>OLD.created_at
  OR OLD.delivered_at IS NOT NULL OR NEW.delivered_at IS NULL
 BEGIN SELECT RAISE(ABORT,'immutable points award'); END;
CREATE TRIGGER IF NOT EXISTS oa_points_outbox_no_delete
 BEFORE DELETE ON oa_prediction_point_outbox BEGIN SELECT RAISE(ABORT,'immutable points award'); END;

-- Never silently overwrite result or withdraw its released version after a
-- spendable award. Exceptional later corrections require reviewed reconciliation.
CREATE TRIGGER IF NOT EXISTS oa_points_refuse_late_correction
 BEFORE UPDATE ON oa_prediction_corrections
 WHEN NEW.status='accepted' AND OLD.status<>'accepted'
 AND EXISTS(SELECT 1 FROM oa_prediction_point_releases p WHERE p.match_id=NEW.match_id)
 BEGIN SELECT RAISE(ABORT,'immutable points result'); END;
CREATE TRIGGER IF NOT EXISTS oa_points_refuse_late_release
 BEFORE INSERT ON oa_event_releases
 WHEN EXISTS(SELECT 1 FROM oa_prediction_point_releases p WHERE p.match_id=NEW.match_id)
 BEGIN SELECT RAISE(ABORT,'immutable points release'); END;

CREATE TABLE IF NOT EXISTS oa_prediction_reconciliation (
 correction_id TEXT PRIMARY KEY REFERENCES oa_prediction_corrections(correction_id),
 match_id TEXT NOT NULL REFERENCES matches(id),created_at TEXT NOT NULL,hold_released_at TEXT
);
