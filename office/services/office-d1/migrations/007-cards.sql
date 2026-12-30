-- Separate from documents, matches, and existing student verification.
CREATE TABLE IF NOT EXISTS oa_card_scope (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  jurisdiction TEXT NOT NULL CHECK(jurisdiction='2027-spring'),
  delete_at TEXT NOT NULL CHECK(length(delete_at)=24 AND delete_at IS strftime('%Y-%m-%dT%H:%M:%fZ',delete_at)),
  pics_version TEXT NOT NULL,
  card_version TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS oa_card_deadline_no_extension
BEFORE UPDATE OF delete_at ON oa_card_scope
WHEN NEW.delete_at>OLD.delete_at
BEGIN SELECT RAISE(ABORT,'student card deadline cannot extend'); END;
CREATE TRIGGER IF NOT EXISTS oa_card_deadline_no_replacement
BEFORE INSERT ON oa_card_scope
WHEN EXISTS(SELECT 1 FROM oa_card_scope WHERE singleton=1)
BEGIN SELECT RAISE(ABORT,'student card deadline already set'); END;
CREATE TRIGGER IF NOT EXISTS oa_card_deadline_no_deletion
BEFORE DELETE ON oa_card_scope
BEGIN SELECT RAISE(ABORT,'student card deadline cannot be removed'); END;
CREATE TABLE IF NOT EXISTS oa_card_upload_claim (
  application_hash TEXT PRIMARY KEY,
  applicant_hash TEXT NOT NULL,
  issued_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS oa_card_claim_limit ON oa_card_upload_claim(applicant_hash,issued_at);
CREATE TRIGGER IF NOT EXISTS oa_card_claim_admission
BEFORE INSERT ON oa_card_upload_claim
WHEN NOT EXISTS(SELECT 1 FROM oa_card_scope WHERE singleton=1 AND delete_at>NEW.issued_at AND delete_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
 OR (SELECT count(*) FROM oa_card_upload_claim WHERE applicant_hash=NEW.applicant_hash AND issued_at>strftime('%Y-%m-%dT%H:%M:%fZ',NEW.issued_at,'-60 minutes'))>=4
BEGIN SELECT RAISE(ABORT,'student card claim constraint'); END;
CREATE TABLE IF NOT EXISTS oa_card_operator (
  person_id TEXT PRIMARY KEY REFERENCES people(id),
  person_epoch INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  granted_by TEXT NOT NULL REFERENCES people(id),
  changed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS oa_card_recusal (
  person_id TEXT NOT NULL REFERENCES people(id),
  case_id TEXT NOT NULL,
  PRIMARY KEY(person_id,case_id)
);
CREATE TABLE IF NOT EXISTS oa_card_file (
  id TEXT PRIMARY KEY,
  applicant TEXT,
  application_version INTEGER,
  pics_version TEXT,
  card_version TEXT,
  nonce_hash TEXT UNIQUE,
  object_key TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN('reserved','uploading','ready','retired','purging','deleted')),
  status_at TEXT NOT NULL,
  next_clear_at TEXT NOT NULL,
  byte_count INTEGER,
  decision TEXT CHECK(decision IS NULL OR decision IN ('approved','returned')),
  reason_code TEXT CHECK(reason_code IS NULL OR reason_code IN ('manual_checked','unreadable','date','mismatch','missing')),
  UNIQUE(applicant,application_version)
);
CREATE INDEX IF NOT EXISTS oa_card_due ON oa_card_file(state,next_clear_at);
CREATE TABLE IF NOT EXISTS oa_card_audit (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  actor_id TEXT,
  action TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS oa_card_history ON oa_card_audit(case_id,at);

CREATE TABLE IF NOT EXISTS oa_card_purge_checkpoint (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  cursor TEXT,
  last_attempt TEXT NOT NULL,
  errors INTEGER NOT NULL CHECK(errors>=0)
);
CREATE TABLE IF NOT EXISTS oa_card_read_proof (
  case_id TEXT NOT NULL REFERENCES oa_card_file(id),
  actor_id TEXT NOT NULL REFERENCES people(id),
  person_epoch INTEGER NOT NULL,
  person_version INTEGER NOT NULL,
  grant_revision INTEGER NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY(case_id,actor_id)
);
