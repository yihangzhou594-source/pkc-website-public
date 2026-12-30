-- Candidate only. Requires independent approval before any remote execution.
CREATE TABLE IF NOT EXISTS oa_card_result_outbox (
 decision_id TEXT PRIMARY KEY,
 case_id TEXT NOT NULL UNIQUE REFERENCES oa_card_file(id),
 applicant TEXT,
 application_version INTEGER NOT NULL,
 pics_version TEXT,
 card_version TEXT,
 result TEXT NOT NULL CHECK(result IN ('approved','returned')),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN('pending','sending','sent','stale','closed','conflict','manual')),
 attempts INTEGER NOT NULL DEFAULT 0,
 next_at TEXT NOT NULL,
 lease_at TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS oa_card_result_ready ON oa_card_result_outbox(state,next_at,lease_at);

CREATE TABLE IF NOT EXISTS oa_card_operations_health (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 pending INTEGER NOT NULL,
 oldest_due_at TEXT,
 last_attempt TEXT NOT NULL,
 last_verified_at TEXT,
 failed_attempts INTEGER NOT NULL,
 incident_since TEXT,
 notification TEXT NOT NULL CHECK(notification IN('not_needed','not_configured','failed','sent'))
);

