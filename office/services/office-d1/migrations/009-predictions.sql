-- Separate, empty spring viewer and live-report ledger. No legacy table writes.
CREATE TABLE IF NOT EXISTS oa_prediction_bindings (
 match_id TEXT NOT NULL REFERENCES matches(id),
 match_version INTEGER NOT NULL,
 release_revision INTEGER NOT NULL,
 series_id TEXT NOT NULL,
 match_key TEXT NOT NULL,
 left_id TEXT NOT NULL,
 right_id TEXT NOT NULL CHECK(right_id<>left_id),
 PRIMARY KEY(match_id,match_version,release_revision)
);
CREATE INDEX IF NOT EXISTS oa_prediction_live_key ON oa_prediction_bindings(series_id,match_key);

CREATE TABLE IF NOT EXISTS oa_prediction_votes (
 match_id TEXT NOT NULL REFERENCES matches(id),
 match_version INTEGER NOT NULL,
 release_revision INTEGER NOT NULL,
 subject TEXT NOT NULL,
 winner TEXT NOT NULL CHECK(winner IN('a','b')),
 score_a INTEGER,
 score_b INTEGER,
 saved_at TEXT NOT NULL,
 PRIMARY KEY(match_id,match_version,release_revision,subject)
);
CREATE INDEX IF NOT EXISTS oa_prediction_subject ON oa_prediction_votes(subject,saved_at);

CREATE TABLE IF NOT EXISTS oa_prediction_requests (
 subject TEXT NOT NULL,
 request_id TEXT NOT NULL,
 payload_hash TEXT NOT NULL,
 receipt TEXT NOT NULL,
 PRIMARY KEY(subject,request_id)
);

CREATE TABLE IF NOT EXISTS oa_prediction_charts (
 match_id TEXT NOT NULL,
 match_version INTEGER NOT NULL,
 release_revision INTEGER NOT NULL,
 game_id TEXT NOT NULL,
 revision INTEGER NOT NULL,
 sha TEXT NOT NULL,
 published_at TEXT NOT NULL,
 received_at TEXT NOT NULL,
 PRIMARY KEY(match_id,match_version,release_revision,game_id,revision),
 FOREIGN KEY(match_id,match_version,release_revision) REFERENCES oa_prediction_bindings(match_id,match_version,release_revision)
);

CREATE TABLE IF NOT EXISTS oa_prediction_results (
 match_id TEXT NOT NULL,
 match_version INTEGER NOT NULL,
 release_revision INTEGER NOT NULL,
 score_a INTEGER NOT NULL,
 score_b INTEGER NOT NULL,
 received_at TEXT NOT NULL,
 PRIMARY KEY(match_id,match_version,release_revision),
 FOREIGN KEY(match_id,match_version,release_revision) REFERENCES oa_prediction_bindings(match_id,match_version,release_revision)
);


CREATE TABLE IF NOT EXISTS oa_prediction_cancellations (
 match_id TEXT NOT NULL REFERENCES matches(id),
 match_version INTEGER NOT NULL,
 release_revision INTEGER NOT NULL,
 cancelled_at TEXT NOT NULL,
 reason TEXT NOT NULL CHECK(reason IN('双弃权','场次取消','赛果需复核')),
 PRIMARY KEY(match_id,match_version,release_revision)
);

-- Immutable report identity prevents an old live retry becoming a new correction.
CREATE TABLE IF NOT EXISTS oa_prediction_corrections (
 correction_id TEXT PRIMARY KEY NOT NULL CHECK(length(correction_id)=64),
 match_id TEXT NOT NULL,
 match_version INTEGER NOT NULL,
 release_revision INTEGER NOT NULL,
 game_id TEXT NOT NULL,
 chart_revision INTEGER NOT NULL,
 score_a INTEGER NOT NULL,
 score_b INTEGER NOT NULL,
 base_revision INTEGER NOT NULL CHECK(base_revision>=1),
 status TEXT NOT NULL CHECK(status IN('unchanged','pending','accepted','rejected','superseded')),
 reported_at TEXT NOT NULL,
 decided_by TEXT REFERENCES people(id),
 decided_at TEXT,
 CHECK((status IN('unchanged','pending') AND decided_by IS NULL AND decided_at IS NULL)
    OR (status IN('accepted','rejected','superseded') AND decided_by IS NOT NULL AND decided_at IS NOT NULL)),
 FOREIGN KEY(match_id,match_version,release_revision) REFERENCES oa_prediction_results(match_id,match_version,release_revision),
 FOREIGN KEY(match_id,match_version,release_revision,game_id,chart_revision)
  REFERENCES oa_prediction_charts(match_id,match_version,release_revision,game_id,revision)
);
CREATE INDEX IF NOT EXISTS oa_prediction_correction_queue
 ON oa_prediction_corrections(match_id,match_version,release_revision,status,base_revision,reported_at);
CREATE UNIQUE INDEX IF NOT EXISTS oa_prediction_correction_successor
 ON oa_prediction_corrections(match_id,match_version,release_revision,base_revision) WHERE status='accepted';

CREATE VIEW IF NOT EXISTS oa_prediction_effective_results AS
 SELECT r.match_id,r.match_version,r.release_revision,
  COALESCE(c.score_a,r.score_a) score_a,COALESCE(c.score_b,r.score_b) score_b,
  COALESCE(c.base_revision+1,1) result_revision
 FROM oa_prediction_results r
 LEFT JOIN oa_prediction_corrections c ON c.correction_id=(
  SELECT accepted.correction_id FROM oa_prediction_corrections accepted
  WHERE accepted.match_id=r.match_id AND accepted.match_version=r.match_version
   AND accepted.release_revision=r.release_revision AND accepted.status='accepted'
  ORDER BY accepted.base_revision DESC LIMIT 1
 );
