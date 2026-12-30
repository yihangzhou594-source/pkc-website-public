-- Separate internal intake. Never joins team documents or official result tables.
CREATE TABLE IF NOT EXISTS oa_staff_cases (
 id TEXT PRIMARY KEY, match_id TEXT NOT NULL REFERENCES matches(id), match_version INTEGER NOT NULL,
 reporter_id TEXT NOT NULL REFERENCES people(id), reporter_epoch INTEGER NOT NULL, reporter_role TEXT NOT NULL, reporter_team TEXT REFERENCES teams(id),
 subject_id TEXT NOT NULL REFERENCES people(id), subject_epoch INTEGER NOT NULL, subject_role TEXT NOT NULL,
 chair_involved INTEGER NOT NULL CHECK(chair_involved IN(0,1)), investigator_id TEXT REFERENCES people(id), investigator_epoch INTEGER,
 report TEXT NOT NULL, notified_facts TEXT, notified_basis TEXT, notified_at TEXT, statement TEXT, declined INTEGER CHECK(declined IS NULL OR declined IN(0,1)),
 recommendation TEXT, recommendation_reason TEXT, state TEXT NOT NULL CHECK(state IN('reported','designated','accepted','recused','notified','statement','recommended')),
 version INTEGER NOT NULL CHECK(version>=1), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 CHECK(reporter_id<>subject_id), CHECK((investigator_id IS NULL)=(investigator_epoch IS NULL))
);
CREATE INDEX IF NOT EXISTS oa_staff_case_match ON oa_staff_cases(match_id,updated_at);
CREATE INDEX IF NOT EXISTS oa_staff_case_investigator ON oa_staff_cases(investigator_id,updated_at);
CREATE TABLE IF NOT EXISTS oa_staff_case_events (
 case_id TEXT NOT NULL REFERENCES oa_staff_cases(id), version INTEGER NOT NULL, actor_id TEXT NOT NULL REFERENCES people(id), action TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(case_id,version)
);
CREATE TRIGGER IF NOT EXISTS oa_staff_case_event_no_update BEFORE UPDATE ON oa_staff_case_events BEGIN SELECT RAISE(ABORT,'staff event immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_staff_case_event_no_delete BEFORE DELETE ON oa_staff_case_events BEGIN SELECT RAISE(ABORT,'staff event immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_staff_case_snapshot_immutable BEFORE UPDATE ON oa_staff_cases WHEN NEW.match_id<>OLD.match_id OR NEW.match_version<>OLD.match_version OR NEW.reporter_id<>OLD.reporter_id OR NEW.reporter_epoch<>OLD.reporter_epoch OR NEW.reporter_role<>OLD.reporter_role OR NEW.reporter_team IS NOT OLD.reporter_team OR NEW.subject_id<>OLD.subject_id OR NEW.subject_epoch<>OLD.subject_epoch OR NEW.subject_role<>OLD.subject_role OR (NEW.chair_involved<>OLD.chair_involved AND NOT (OLD.chair_involved=0 AND NEW.chair_involved=1 AND OLD.state='reported' AND NEW.state='designated')) OR NEW.report<>OLD.report OR (OLD.investigator_id IS NOT NULL AND (NEW.investigator_id IS NOT OLD.investigator_id OR NEW.investigator_epoch IS NOT OLD.investigator_epoch)) OR NEW.version<>OLD.version+1 BEGIN SELECT RAISE(ABORT,'staff case immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_staff_case_no_delete BEFORE DELETE ON oa_staff_cases BEGIN SELECT RAISE(ABORT,'staff case immutable'); END;
