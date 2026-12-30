-- Fresh isolated D1 only. No legacy IDs, fixtures or personal identity data.
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS teams (
 id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(name)) BETWEEN 1 AND 60),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS people (
 id TEXT PRIMARY KEY, alias TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(alias)) BETWEEN 1 AND 40),
 role TEXT NOT NULL CHECK(role IN ('chair','admin','captain','member')), team_id TEXT REFERENCES teams(id) ON DELETE RESTRICT,
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), version INTEGER NOT NULL CHECK(version>=1), epoch INTEGER NOT NULL CHECK(epoch>=1),
 key_hash TEXT NOT NULL UNIQUE CHECK(length(key_hash)=64), external_provider TEXT, external_subject TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 CHECK((external_provider IS NULL)=(external_subject IS NULL)), UNIQUE(external_provider,external_subject),
 CHECK((role IN ('chair','admin') AND team_id IS NULL) OR (role IN ('captain','member') AND team_id IS NOT NULL)),
 CHECK(role<>'chair' OR enabled=1)
);
CREATE UNIQUE INDEX IF NOT EXISTS sole_chair ON people(role) WHERE role='chair';
CREATE UNIQUE INDEX IF NOT EXISTS active_captain ON people(team_id) WHERE role='captain' AND enabled=1;
CREATE TABLE IF NOT EXISTS sessions (
 hash TEXT PRIMARY KEY CHECK(length(hash)=64), person_id TEXT NOT NULL REFERENCES people(id), epoch INTEGER NOT NULL,
 expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS invites (
 id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64), alias TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(alias)) BETWEEN 1 AND 40),
 role TEXT NOT NULL CHECK(role IN ('admin','captain','member')), team_id TEXT REFERENCES teams(id), expires_at TEXT NOT NULL,
 used_at TEXT, revoked_at TEXT, version INTEGER NOT NULL CHECK(version>=1), created_by TEXT NOT NULL REFERENCES people(id), created_at TEXT NOT NULL,
 CHECK((role='admin' AND team_id IS NULL) OR (role IN ('captain','member') AND team_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS release_control (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), internal_enabled INTEGER NOT NULL CHECK(internal_enabled IN (0,1)) DEFAULT 0
);
INSERT OR IGNORE INTO release_control(singleton,internal_enabled) VALUES(1,0);
CREATE TABLE IF NOT EXISTS matches (
 id TEXT PRIMARY KEY, code TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(code)) BETWEEN 1 AND 40),
 round INTEGER NOT NULL CHECK(round BETWEEN 1 AND 50), stage TEXT NOT NULL CHECK(length(trim(stage)) BETWEEN 1 AND 40),
 team_a TEXT NOT NULL REFERENCES teams(id), team_b TEXT NOT NULL REFERENCES teams(id),
 best_of INTEGER NOT NULL CHECK(best_of IN(3,5,7)), scheduled_at TEXT NOT NULL,
 referee_id TEXT NOT NULL REFERENCES people(id), referee_epoch INTEGER NOT NULL CHECK(referee_epoch>=1), director_id TEXT REFERENCES people(id), director_epoch INTEGER, commentator_id TEXT REFERENCES people(id), commentator_epoch INTEGER,
 published INTEGER NOT NULL CHECK(published IN (0,1)) DEFAULT 0, version INTEGER NOT NULL CHECK(version>=1), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 CHECK((director_id IS NULL)=(director_epoch IS NULL)), CHECK((commentator_id IS NULL)=(commentator_epoch IS NULL)), CHECK(team_a<>team_b), CHECK(director_id IS NULL OR director_id<>referee_id), CHECK(commentator_id IS NULL OR commentator_id<>referee_id),
 CHECK(director_id IS NULL OR commentator_id IS NULL OR director_id<>commentator_id)
);
CREATE INDEX IF NOT EXISTS matches_time ON matches(scheduled_at);
CREATE INDEX IF NOT EXISTS matches_teams_a ON matches(team_a);
CREATE INDEX IF NOT EXISTS matches_teams_b ON matches(team_b);
CREATE TABLE IF NOT EXISTS documents (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN('report','reschedule','forfeit','appeal','briefing','checkin','duty','violation','notice')),
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 120), match_id TEXT NOT NULL REFERENCES matches(id), team_id TEXT REFERENCES teams(id),
 match_version INTEGER NOT NULL CHECK(match_version>=1), author_id TEXT NOT NULL REFERENCES people(id), author_epoch INTEGER NOT NULL,
 reviewer_id TEXT REFERENCES people(id), reviewer_epoch INTEGER, cap_a TEXT REFERENCES people(id), cap_b TEXT REFERENCES people(id),
 cap_a_epoch INTEGER, cap_b_epoch INTEGER,
 state TEXT NOT NULL CHECK(state IN ('draft','submitted','review_assigned','reviewed','approved','sent')), version INTEGER NOT NULL CHECK(version>=1),
 body TEXT NOT NULL CHECK(json_valid(body)), review_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 CHECK(reviewer_id IS NULL OR reviewer_id<>author_id), CHECK((reviewer_id IS NULL)=(reviewer_epoch IS NULL)),
 CHECK((cap_a IS NULL)=(cap_a_epoch IS NULL)), CHECK((cap_b IS NULL)=(cap_b_epoch IS NULL))
);
CREATE INDEX IF NOT EXISTS documents_author ON documents(author_id,updated_at);
CREATE INDEX IF NOT EXISTS documents_reviewer ON documents(reviewer_id,updated_at);
CREATE INDEX IF NOT EXISTS documents_match ON documents(match_id,updated_at);
CREATE TABLE IF NOT EXISTS receipts (
 doc_id TEXT NOT NULL REFERENCES documents(id), doc_version INTEGER NOT NULL, recipient_id TEXT NOT NULL REFERENCES people(id),
 team_id TEXT NOT NULL REFERENCES teams(id), sent_at TEXT NOT NULL, acked_at TEXT,
 PRIMARY KEY(doc_id,recipient_id)
);
CREATE INDEX IF NOT EXISTS receipts_person ON receipts(recipient_id,doc_id);
CREATE TABLE IF NOT EXISTS audit (
 id TEXT PRIMARY KEY, actor_id TEXT REFERENCES people(id), action TEXT NOT NULL, target TEXT NOT NULL, at TEXT NOT NULL,
 proof INTEGER NOT NULL CHECK(proof=1)
);
CREATE INDEX IF NOT EXISTS audit_target ON audit(target,at);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'audit immutable'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'audit immutable'); END;
CREATE TRIGGER IF NOT EXISTS no_chair_role_change BEFORE UPDATE OF role,enabled,team_id ON people WHEN OLD.role='chair' AND (NEW.role<>OLD.role OR NEW.enabled<>1 OR NEW.team_id IS NOT NULL) BEGIN SELECT RAISE(ABORT,'chair immutable'); END;
CREATE TRIGGER IF NOT EXISTS receipt_immutable BEFORE UPDATE ON receipts WHEN NEW.doc_id<>OLD.doc_id OR NEW.doc_version<>OLD.doc_version OR NEW.recipient_id<>OLD.recipient_id OR NEW.team_id<>OLD.team_id OR NEW.sent_at<>OLD.sent_at OR OLD.acked_at IS NOT NULL OR NEW.acked_at IS NULL BEGIN SELECT RAISE(ABORT,'receipt immutable'); END;
CREATE TRIGGER IF NOT EXISTS receipt_no_delete BEFORE DELETE ON receipts BEGIN SELECT RAISE(ABORT,'receipt immutable'); END;
