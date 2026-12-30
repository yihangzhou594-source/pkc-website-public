-- Immutable identity-bound one-click card review. No applicant identity, card image, or OAuth bearer is stored here.
CREATE TABLE IF NOT EXISTS oa_card_review_workflow (
 decision_id TEXT PRIMARY KEY REFERENCES oa_card_result_outbox(decision_id), case_id TEXT NOT NULL UNIQUE REFERENCES oa_card_file(id),
 actor_id TEXT NOT NULL REFERENCES people(id), actor_epoch INTEGER NOT NULL, actor_version INTEGER NOT NULL, grant_revision INTEGER NOT NULL,
 reviewer_subject TEXT NOT NULL, reason_code TEXT NOT NULL CHECK(reason_code IN('manual_checked','unreadable','date','mismatch','missing')),
 note TEXT NOT NULL CHECK(length(note)=0 OR length(note) BETWEEN 2 AND 150), note_hash TEXT NOT NULL CHECK(length(note_hash)=64),
 state TEXT NOT NULL CHECK(state IN('pending','awaiting_reviewer','finalized','manual_review','completed_independently')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS oa_card_review_workflow_immutable BEFORE UPDATE ON oa_card_review_workflow WHEN
 OLD.decision_id<>NEW.decision_id OR OLD.case_id<>NEW.case_id OR OLD.actor_id<>NEW.actor_id OR OLD.actor_epoch<>NEW.actor_epoch OR OLD.actor_version<>NEW.actor_version OR OLD.grant_revision<>NEW.grant_revision OR OLD.reviewer_subject<>NEW.reviewer_subject OR OLD.reason_code<>NEW.reason_code OR OLD.note_hash<>NEW.note_hash OR OLD.created_at<>NEW.created_at OR
 (OLD.state NOT IN('pending','awaiting_reviewer') AND OLD.state<>NEW.state) OR (OLD.state='awaiting_reviewer' AND NEW.state='pending') OR (OLD.note<>NEW.note AND NEW.note<>'')
 BEGIN SELECT RAISE(ABORT,'card review workflow immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_card_review_workflow_no_delete BEFORE DELETE ON oa_card_review_workflow BEGIN SELECT RAISE(ABORT,'card review workflow immutable'); END;
