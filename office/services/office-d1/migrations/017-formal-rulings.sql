-- Formal decisions: append-only approved effects, distinct recorded delivery and effective event.
CREATE TABLE IF NOT EXISTS oa_formal_rulings (
 id TEXT PRIMARY KEY, match_id TEXT NOT NULL REFERENCES matches(id), match_version INTEGER NOT NULL,
 source_kind TEXT NOT NULL CHECK(source_kind IN('adjudication','staff','document')), source_id TEXT NOT NULL, source_version INTEGER NOT NULL,
 supersedes_id TEXT REFERENCES oa_formal_rulings(id), effect_json TEXT NOT NULL CHECK(json_valid(effect_json)),
 authority_id TEXT NOT NULL REFERENCES people(id), authority_epoch INTEGER NOT NULL, reviewer_id TEXT NOT NULL REFERENCES people(id), reviewer_epoch INTEGER NOT NULL,
 cap_a TEXT REFERENCES people(id), cap_a_epoch INTEGER, cap_b TEXT REFERENCES people(id), cap_b_epoch INTEGER,
 subject_id TEXT REFERENCES people(id), subject_epoch INTEGER, basis TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(source_kind,source_id,source_version), CHECK((subject_id IS NULL)=(subject_epoch IS NULL)),
 CHECK((cap_a IS NULL)=(cap_a_epoch IS NULL)), CHECK((cap_b IS NULL)=(cap_b_epoch IS NULL)), CHECK((source_kind='staff')=(subject_id IS NOT NULL)),
 CHECK(source_kind='staff' OR (cap_a IS NOT NULL AND cap_b IS NOT NULL AND cap_a<>cap_b))
);
CREATE INDEX IF NOT EXISTS oa_formal_rulings_match ON oa_formal_rulings(match_id,match_version);
CREATE INDEX IF NOT EXISTS oa_formal_rulings_parent ON oa_formal_rulings(supersedes_id);
CREATE TABLE IF NOT EXISTS oa_formal_ruling_events (
 ruling_id TEXT NOT NULL REFERENCES oa_formal_rulings(id), action TEXT NOT NULL CHECK(action IN('issued','delivered_a','delivered_b','delivered_subject','effective','ack_a','ack_b','ack_subject','appeal_a','appeal_b','appeal_subject','appeal_resolved')),
 actor_id TEXT NOT NULL REFERENCES people(id), at TEXT NOT NULL, details_json TEXT NOT NULL CHECK(json_valid(details_json)), PRIMARY KEY(ruling_id,action)
);
CREATE TRIGGER IF NOT EXISTS oa_formal_rulings_no_update BEFORE UPDATE ON oa_formal_rulings BEGIN SELECT RAISE(ABORT,'formal ruling immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_formal_rulings_no_delete BEFORE DELETE ON oa_formal_rulings BEGIN SELECT RAISE(ABORT,'formal ruling immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_formal_ruling_events_no_update BEFORE UPDATE ON oa_formal_ruling_events BEGIN SELECT RAISE(ABORT,'formal ruling event immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_formal_ruling_events_no_delete BEFORE DELETE ON oa_formal_ruling_events BEGIN SELECT RAISE(ABORT,'formal ruling event immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_formal_ruling_effective_guard BEFORE INSERT ON oa_formal_ruling_events WHEN NEW.action='effective' AND NOT EXISTS(
 SELECT 1 FROM oa_formal_rulings r WHERE r.id=NEW.ruling_id AND r.authority_id=NEW.actor_id
 AND EXISTS(SELECT 1 FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action='issued')
 AND ((r.source_kind='staff' AND EXISTS(SELECT 1 FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action='delivered_subject'))
 OR (r.source_kind<>'staff' AND EXISTS(SELECT 1 FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action='delivered_a') AND EXISTS(SELECT 1 FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action='delivered_b')))
 AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings z JOIN oa_formal_ruling_events e ON e.ruling_id=z.id AND e.action='effective' WHERE z.supersedes_id=r.supersedes_id)
) BEGIN SELECT RAISE(ABORT,'formal ruling delivery or current effect required'); END;
