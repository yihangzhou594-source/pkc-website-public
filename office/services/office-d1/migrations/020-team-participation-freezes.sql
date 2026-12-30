-- Season-scoped formal participation disposition, independent of historical accepted roster.
CREATE TABLE IF NOT EXISTS oa_team_participation_authority (
 season TEXT NOT NULL, team_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN('active','withdrawn','disqualified')),
 status_revision INTEGER NOT NULL CHECK((status='active' AND status_revision=0) OR (status<>'active' AND status_revision=1)),
 as_of TEXT NOT NULL, PRIMARY KEY(season,team_id),
 FOREIGN KEY(season,team_id) REFERENCES oa_accepted_roster_teams(season,team_id)
);
CREATE TABLE IF NOT EXISTS oa_team_participation_sync_state (
 season TEXT PRIMARY KEY, healthy INTEGER NOT NULL CHECK(healthy IN(0,1)), as_of TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>=0)
);
CREATE TRIGGER IF NOT EXISTS oa_team_participation_authority_monotonic BEFORE UPDATE ON oa_team_participation_authority
 WHEN OLD.season<>NEW.season OR OLD.team_id<>NEW.team_id OR OLD.status_revision>NEW.status_revision OR
 (OLD.status_revision=1 AND OLD.status<>NEW.status) OR OLD.as_of>NEW.as_of
 BEGIN SELECT RAISE(ABORT,'participation authority monotonic'); END;
CREATE TRIGGER IF NOT EXISTS oa_team_participation_authority_no_delete BEFORE DELETE ON oa_team_participation_authority
 BEGIN SELECT RAISE(ABORT,'participation authority immutable'); END;
CREATE TABLE IF NOT EXISTS oa_team_participation_decisions (
 id TEXT PRIMARY KEY, season TEXT NOT NULL, team_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN('withdrawn','disqualified')),
 decision_ref TEXT NOT NULL CHECK(length(decision_ref) BETWEEN 1 AND 128 AND decision_ref NOT GLOB '*[^A-Za-z0-9:_./-]*'), reason TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES people(id), actor_epoch INTEGER NOT NULL,
 created_at TEXT NOT NULL, UNIQUE(season,decision_ref), FOREIGN KEY(season,team_id) REFERENCES oa_accepted_roster_teams(season,team_id)
);
CREATE TABLE IF NOT EXISTS oa_team_participation_decision_events (
 decision_id TEXT NOT NULL REFERENCES oa_team_participation_decisions(id), action TEXT NOT NULL CHECK(action IN('reviewed','rejected','cancelled','effective')),
 actor_id TEXT NOT NULL REFERENCES people(id), actor_epoch INTEGER NOT NULL, at TEXT NOT NULL, reference TEXT NOT NULL, roster_conflict_key TEXT CHECK(roster_conflict_key IS NULL OR length(roster_conflict_key)=64),
 PRIMARY KEY(decision_id,action)
);
CREATE TABLE IF NOT EXISTS oa_team_participation_freezes (
 season TEXT NOT NULL, team_id TEXT NOT NULL, event_id TEXT NOT NULL UNIQUE REFERENCES oa_team_participation_decisions(id),
 kind TEXT NOT NULL CHECK(kind IN('withdrawn','disqualified')), state TEXT NOT NULL CHECK(state IN('pending','confirmed')),
 decision_ref TEXT NOT NULL CHECK(length(decision_ref) BETWEEN 1 AND 128 AND decision_ref NOT GLOB '*[^A-Za-z0-9:_./-]*'), reason TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES people(id), created_at TEXT NOT NULL, confirmed_at TEXT,
 PRIMARY KEY(season,team_id), UNIQUE(season,decision_ref), FOREIGN KEY(season,team_id) REFERENCES oa_accepted_roster_teams(season,team_id),
 CHECK((state='confirmed')=(confirmed_at IS NOT NULL))
);
CREATE TRIGGER IF NOT EXISTS oa_team_participation_decisions_no_update BEFORE UPDATE ON oa_team_participation_decisions BEGIN SELECT RAISE(ABORT,'participation decision immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_team_participation_decisions_no_delete BEFORE DELETE ON oa_team_participation_decisions BEGIN SELECT RAISE(ABORT,'participation decision immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_team_participation_decisions_events_no_update BEFORE UPDATE ON oa_team_participation_decision_events BEGIN SELECT RAISE(ABORT,'participation decision event immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_team_participation_decisions_events_no_delete BEFORE DELETE ON oa_team_participation_decision_events BEGIN SELECT RAISE(ABORT,'participation decision event immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_team_participation_effective_guard BEFORE INSERT ON oa_team_participation_decision_events WHEN NEW.action='effective' AND NOT EXISTS(
 SELECT 1 FROM oa_team_participation_decisions d JOIN oa_team_participation_decision_events r ON r.decision_id=d.id AND r.action='reviewed'
 JOIN people p ON p.id=r.actor_id WHERE d.id=NEW.decision_id AND d.actor_id=NEW.actor_id AND d.actor_epoch=NEW.actor_epoch
 AND (r.roster_conflict_key IS NULL OR NOT EXISTS(SELECT 1 FROM oa_accepted_roster_members m WHERE m.season=d.season AND m.subject_key=r.roster_conflict_key)) AND r.actor_id<>d.actor_id AND p.enabled=1 AND p.epoch=r.actor_epoch AND ((p.role='admin' AND p.team_id IS NULL) OR
 (p.role IN('captain','member') AND p.team_id<>'spring27:'||d.team_id AND EXISTS(SELECT 1 FROM oa_admin_grants g WHERE g.person_id=p.id)))
 AND NOT EXISTS(SELECT 1 FROM oa_team_participation_decision_events z WHERE z.decision_id=d.id AND z.action IN('rejected','cancelled'))
 ) BEGIN SELECT RAISE(ABORT,'participation effective requires independent review'); END;
CREATE TRIGGER IF NOT EXISTS oa_team_participation_freezes_effective_guard BEFORE INSERT ON oa_team_participation_freezes WHEN NOT EXISTS(
 SELECT 1 FROM oa_team_participation_decisions d JOIN oa_team_participation_decision_events e ON e.decision_id=d.id AND e.action='effective'
 WHERE d.id=NEW.event_id AND d.season=NEW.season AND d.team_id=NEW.team_id AND d.kind=NEW.kind AND d.decision_ref=NEW.decision_ref AND d.reason=NEW.reason AND d.actor_id=NEW.actor_id
 ) BEGIN SELECT RAISE(ABORT,'participation freeze requires effective decision'); END;
CREATE TRIGGER IF NOT EXISTS oa_team_participation_freezes_monotonic BEFORE UPDATE ON oa_team_participation_freezes WHEN
 OLD.season<>NEW.season OR OLD.team_id<>NEW.team_id OR OLD.event_id<>NEW.event_id OR OLD.kind<>NEW.kind OR OLD.decision_ref<>NEW.decision_ref OR OLD.reason<>NEW.reason OR OLD.actor_id<>NEW.actor_id OR OLD.created_at<>NEW.created_at OR OLD.state<>'pending' OR NEW.state<>'confirmed'
 BEGIN SELECT RAISE(ABORT,'participation freeze immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_team_participation_freezes_no_delete BEFORE DELETE ON oa_team_participation_freezes BEGIN SELECT RAISE(ABORT,'participation freeze immutable'); END;
