-- Closure approval and tombstone. No deletion of people, matches, orders or audit records.
CREATE TABLE IF NOT EXISTS oa_account_closures (
 request_id TEXT PRIMARY KEY, subject TEXT NOT NULL UNIQUE, fence_id TEXT NOT NULL UNIQUE,
 chair_id TEXT NOT NULL REFERENCES people(id), state TEXT NOT NULL CHECK(state IN('fenced','quarantined','auth_verified','completed')),
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS oa_account_closure_immutable BEFORE UPDATE ON oa_account_closures WHEN
 NEW.request_id<>OLD.request_id OR NEW.subject<>OLD.subject OR NEW.fence_id<>OLD.fence_id OR NEW.chair_id<>OLD.chair_id OR NEW.created_at<>OLD.created_at OR
 (CASE NEW.state WHEN 'fenced' THEN 0 WHEN 'quarantined' THEN 1 WHEN 'auth_verified' THEN 2 WHEN 'completed' THEN 3 END)<(CASE OLD.state WHEN 'fenced' THEN 0 WHEN 'quarantined' THEN 1 WHEN 'auth_verified' THEN 2 WHEN 'completed' THEN 3 END)
 BEGIN SELECT RAISE(ABORT,'account closure immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_account_closure_no_delete BEFORE DELETE ON oa_account_closures BEGIN SELECT RAISE(ABORT,'account closure immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_account_closure_people_insert BEFORE INSERT ON people WHEN NEW.external_provider='hkul-main' AND EXISTS(SELECT 1 FROM oa_account_closures WHERE subject=NEW.external_subject) BEGIN SELECT RAISE(ABORT,'account unavailable'); END;
CREATE TRIGGER IF NOT EXISTS oa_account_closure_people_update BEFORE UPDATE OF enabled,external_provider,external_subject ON people WHEN NEW.enabled=1 AND NEW.external_provider='hkul-main' AND EXISTS(SELECT 1 FROM oa_account_closures WHERE subject=NEW.external_subject) BEGIN SELECT RAISE(ABORT,'account unavailable'); END;
CREATE TRIGGER IF NOT EXISTS oa_account_closure_session BEFORE INSERT ON sessions WHEN EXISTS(SELECT 1 FROM people p JOIN oa_account_closures c ON c.subject=p.external_subject WHERE p.id=NEW.person_id AND p.external_provider='hkul-main') BEGIN SELECT RAISE(ABORT,'account unavailable'); END;
CREATE TRIGGER IF NOT EXISTS oa_account_closure_grant BEFORE INSERT ON oa_admin_grants WHEN EXISTS(SELECT 1 FROM people p JOIN oa_account_closures c ON c.subject=p.external_subject WHERE p.id=NEW.person_id AND p.external_provider='hkul-main') BEGIN SELECT RAISE(ABORT,'account unavailable'); END;
CREATE TRIGGER IF NOT EXISTS oa_account_closure_prediction_insert BEFORE INSERT ON oa_prediction_votes WHEN EXISTS(SELECT 1 FROM oa_account_closures WHERE subject=NEW.subject) BEGIN SELECT RAISE(ABORT,'account unavailable'); END;
CREATE TRIGGER IF NOT EXISTS oa_account_closure_prediction_update BEFORE UPDATE ON oa_prediction_votes WHEN EXISTS(SELECT 1 FROM oa_account_closures WHERE subject=NEW.subject) BEGIN SELECT RAISE(ABORT,'account unavailable'); END;
CREATE TRIGGER IF NOT EXISTS oa_account_closure_prediction_request BEFORE INSERT ON oa_prediction_requests WHEN EXISTS(SELECT 1 FROM oa_account_closures WHERE subject=NEW.subject) BEGIN SELECT RAISE(ABORT,'account unavailable'); END;
CREATE TRIGGER IF NOT EXISTS oa_account_closure_card BEFORE INSERT ON oa_card_file WHEN EXISTS(SELECT 1 FROM oa_account_closures WHERE subject=NEW.applicant) BEGIN SELECT RAISE(ABORT,'account unavailable'); END;

-- An approved release is possible ONLY before the D1 tombstone exists. This intent and
-- the permanent opposing fence trigger serialize reserve release vs future isolation.
CREATE TABLE IF NOT EXISTS oa_account_closure_releases(request_id TEXT PRIMARY KEY,subject TEXT NOT NULL,fence_id TEXT NOT NULL UNIQUE,chair_id TEXT NOT NULL REFERENCES people(id),created_at TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS oa_closure_release_no_fence BEFORE INSERT ON oa_account_closure_releases WHEN EXISTS(SELECT 1 FROM oa_account_closures WHERE request_id=NEW.request_id OR subject=NEW.subject) BEGIN SELECT RAISE(ABORT,'account already fenced'); END;
CREATE TRIGGER IF NOT EXISTS oa_closure_fence_no_release BEFORE INSERT ON oa_account_closures WHEN EXISTS(SELECT 1 FROM oa_account_closure_releases WHERE request_id=NEW.request_id OR fence_id=NEW.fence_id) BEGIN SELECT RAISE(ABORT,'closure release recorded'); END;
CREATE TRIGGER IF NOT EXISTS oa_closure_release_immutable_update BEFORE UPDATE ON oa_account_closure_releases BEGIN SELECT RAISE(ABORT,'closure release immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_closure_release_immutable_delete BEFORE DELETE ON oa_account_closure_releases BEGIN SELECT RAISE(ABORT,'closure release immutable'); END;
