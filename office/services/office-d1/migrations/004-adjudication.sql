-- Internal candidate cases only. Additive; never update match results, rankings, or official disciplinary status.
CREATE TABLE IF NOT EXISTS oa_adjudications (
 id TEXT PRIMARY KEY, match_id TEXT NOT NULL REFERENCES matches(id), match_version INTEGER NOT NULL CHECK(match_version>=1),
 case_key TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN('forfeit','penalty')),
 author_id TEXT NOT NULL REFERENCES people(id), author_epoch INTEGER NOT NULL,
 cap_a TEXT NOT NULL REFERENCES people(id), cap_a_epoch INTEGER NOT NULL, cap_b TEXT NOT NULL REFERENCES people(id), cap_b_epoch INTEGER NOT NULL,
 target_side TEXT CHECK(target_side IN('a','b')), game_no INTEGER CHECK(game_no BETWEEN 1 AND 7), deductions_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(deductions_json)),
 maximum_ban INTEGER NOT NULL DEFAULT 0 CHECK(maximum_ban BETWEEN 0 AND 5), description TEXT NOT NULL DEFAULT '',
 opponent_consent INTEGER CHECK(opponent_consent IN(0,1)), consent_by TEXT REFERENCES people(id), consent_at TEXT,
 investigator_id TEXT REFERENCES people(id), investigator_epoch INTEGER, stage_format TEXT CHECK(stage_format IN('swiss','knockout')), format_basis TEXT,
 recommendation_json TEXT CHECK(recommendation_json IS NULL OR json_valid(recommendation_json)),
 state TEXT NOT NULL CHECK(state IN('collecting','assigned','recommended','approved')), version INTEGER NOT NULL CHECK(version>=1),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(match_id,match_version,case_key), CHECK(cap_a<>cap_b),
 CHECK((investigator_id IS NULL)=(investigator_epoch IS NULL)), CHECK(investigator_id IS NULL OR investigator_id<>author_id),
 CHECK((opponent_consent IS NULL)=(consent_by IS NULL)), CHECK((opponent_consent IS NULL)=(consent_at IS NULL)),
 CHECK((kind='forfeit' AND target_side IS NULL AND game_no IS NULL AND maximum_ban=0 AND case_key='forfeit') OR (kind='penalty' AND target_side IS NOT NULL AND game_no IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS oa_adjudications_match ON oa_adjudications(match_id,match_version);
CREATE TABLE IF NOT EXISTS oa_forfeit_requests (
 case_id TEXT NOT NULL REFERENCES oa_adjudications(id), side TEXT NOT NULL CHECK(side IN('a','b')),
 actor_id TEXT NOT NULL REFERENCES people(id), actor_epoch INTEGER NOT NULL, requested_at TEXT NOT NULL,
 timing TEXT NOT NULL CHECK(timing IN('oa_prestart','manual_review')), operation_id TEXT,
 reason TEXT NOT NULL, PRIMARY KEY(case_id,side)
);
CREATE TRIGGER IF NOT EXISTS oa_forfeit_requests_no_update BEFORE UPDATE ON oa_forfeit_requests BEGIN SELECT RAISE(ABORT,'forfeit request immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_forfeit_requests_no_delete BEFORE DELETE ON oa_forfeit_requests BEGIN SELECT RAISE(ABORT,'forfeit request immutable'); END;
CREATE TABLE IF NOT EXISTS oa_adjudication_events (
 case_id TEXT NOT NULL REFERENCES oa_adjudications(id), version INTEGER NOT NULL CHECK(version>=1), actor_id TEXT NOT NULL REFERENCES people(id),
 action TEXT NOT NULL, at TEXT NOT NULL, details_json TEXT NOT NULL CHECK(json_valid(details_json)), PRIMARY KEY(case_id,version)
);
CREATE TRIGGER IF NOT EXISTS oa_adjudication_events_no_update BEFORE UPDATE ON oa_adjudication_events BEGIN SELECT RAISE(ABORT,'adjudication event immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_adjudication_events_no_delete BEFORE DELETE ON oa_adjudication_events BEGIN SELECT RAISE(ABORT,'adjudication event immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_adjudication_scope_immutable BEFORE UPDATE ON oa_adjudications WHEN NEW.id<>OLD.id OR NEW.match_id<>OLD.match_id OR NEW.match_version<>OLD.match_version OR NEW.case_key<>OLD.case_key OR NEW.kind<>OLD.kind OR NEW.author_id<>OLD.author_id OR NEW.author_epoch<>OLD.author_epoch OR NEW.cap_a<>OLD.cap_a OR NEW.cap_a_epoch<>OLD.cap_a_epoch OR NEW.cap_b<>OLD.cap_b OR NEW.cap_b_epoch<>OLD.cap_b_epoch OR NEW.target_side IS NOT OLD.target_side OR NEW.game_no IS NOT OLD.game_no OR NEW.deductions_json<>OLD.deductions_json OR NEW.maximum_ban<>OLD.maximum_ban OR NEW.description<>OLD.description OR NEW.created_at<>OLD.created_at OR NEW.version<>OLD.version+1 OR (OLD.opponent_consent IS NOT NULL AND (NEW.opponent_consent IS NOT OLD.opponent_consent OR NEW.consent_by IS NOT OLD.consent_by OR NEW.consent_at IS NOT OLD.consent_at)) BEGIN SELECT RAISE(ABORT,'adjudication scope immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_adjudication_no_delete BEFORE DELETE ON oa_adjudications BEGIN SELECT RAISE(ABORT,'adjudication case immutable'); END;
