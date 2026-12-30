-- Official tournament outcomes are NOT prediction-wallet awards. Immutable, separate ledger.
CREATE TABLE IF NOT EXISTS oa_official_results (
 season TEXT NOT NULL CHECK(season='2027-spring'),
 match_id TEXT NOT NULL REFERENCES matches(id), match_version INTEGER NOT NULL CHECK(match_version>=1), release_revision INTEGER NOT NULL CHECK(release_revision>=1),
 revision INTEGER NOT NULL CHECK(revision>=1), team_a TEXT NOT NULL REFERENCES teams(id), team_b TEXT NOT NULL REFERENCES teams(id) CHECK(team_b<>team_a),
 outcome TEXT NOT NULL CHECK(outcome IN('a_win','b_win','double_forfeit','void')),
 score_a INTEGER, score_b INTEGER, standings_effect TEXT NOT NULL CHECK(standings_effect IN('normal','single_forfeit','both_loss','both_eliminated','no_win_points','void')),
 source_kind TEXT NOT NULL CHECK(source_kind IN('live','ruling')), source_revision INTEGER NOT NULL CHECK(source_revision>=1), source_ref TEXT NOT NULL,
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 200), approved_by TEXT NOT NULL REFERENCES people(id), approved_at TEXT NOT NULL,
 CHECK((outcome='void' AND score_a IS NULL AND score_b IS NULL AND standings_effect='void') OR
 (outcome='double_forfeit' AND score_a=0 AND score_b=0 AND standings_effect IN('both_loss','both_eliminated','no_win_points')) OR
 (outcome='a_win' AND score_a IS NOT NULL AND score_b IS NOT NULL AND score_a BETWEEN 2 AND 4 AND score_b>=0 AND score_b<score_a AND standings_effect IN('normal','single_forfeit')) OR
 (outcome='b_win' AND score_a IS NOT NULL AND score_b IS NOT NULL AND score_b BETWEEN 2 AND 4 AND score_a>=0 AND score_a<score_b AND standings_effect IN('normal','single_forfeit'))),
 PRIMARY KEY(season,match_id,revision), UNIQUE(season,match_id,match_version,release_revision,source_kind,source_revision,source_ref)
);
CREATE TRIGGER IF NOT EXISTS oa_official_results_no_update BEFORE UPDATE ON oa_official_results BEGIN SELECT RAISE(ABORT,'immutable official result'); END;
CREATE TRIGGER IF NOT EXISTS oa_official_results_no_delete BEFORE DELETE ON oa_official_results BEGIN SELECT RAISE(ABORT,'immutable official result'); END;
CREATE VIEW IF NOT EXISTS oa_official_effective_results AS
 SELECT r.* FROM oa_official_results r WHERE revision=(SELECT MAX(x.revision) FROM oa_official_results x WHERE x.season=r.season AND x.match_id=r.match_id);
CREATE TABLE IF NOT EXISTS oa_official_stage_revisions (
 season TEXT NOT NULL CHECK(season='2027-spring'),stage_id TEXT NOT NULL CHECK(length(trim(stage_id)) BETWEEN 1 AND 40),revision INTEGER NOT NULL CHECK(revision>=1),
 config_json TEXT NOT NULL CHECK(json_valid(config_json)),actor_id TEXT NOT NULL REFERENCES people(id),created_at TEXT NOT NULL,
 PRIMARY KEY(season,stage_id,revision)
);
CREATE TRIGGER IF NOT EXISTS oa_official_stage_no_update BEFORE UPDATE ON oa_official_stage_revisions BEGIN SELECT RAISE(ABORT,'immutable stage rule'); END;
CREATE TRIGGER IF NOT EXISTS oa_official_stage_no_delete BEFORE DELETE ON oa_official_stage_revisions BEGIN SELECT RAISE(ABORT,'immutable stage rule'); END;
CREATE VIEW IF NOT EXISTS oa_official_current_stages AS
 SELECT s.* FROM oa_official_stage_revisions s WHERE revision=(SELECT MAX(t.revision) FROM oa_official_stage_revisions t WHERE t.season=s.season AND t.stage_id=s.stage_id);
CREATE TABLE IF NOT EXISTS oa_official_advancements (
 season TEXT NOT NULL CHECK(season='2027-spring'),stage_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>=1),stage_revision INTEGER NOT NULL CHECK(stage_revision>=1),
 evidence_hash TEXT NOT NULL CHECK(length(evidence_hash)=64),snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),pairs_json TEXT NOT NULL CHECK(json_valid(pairs_json)),
 actor_id TEXT NOT NULL REFERENCES people(id),approved_at TEXT NOT NULL,PRIMARY KEY(season,stage_id,revision),
 FOREIGN KEY(season,stage_id,stage_revision) REFERENCES oa_official_stage_revisions(season,stage_id,revision)
);
CREATE TRIGGER IF NOT EXISTS oa_official_advancements_no_update BEFORE UPDATE ON oa_official_advancements BEGIN SELECT RAISE(ABORT,'immutable advancement'); END;
CREATE TRIGGER IF NOT EXISTS oa_official_advancements_no_delete BEFORE DELETE ON oa_official_advancements BEGIN SELECT RAISE(ABORT,'immutable advancement'); END;
