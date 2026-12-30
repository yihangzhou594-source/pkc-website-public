-- Additive dual-identity candidate: one people row may hold an independent
-- admin grant while remaining a current-season player/captain. Existing people,
-- sessions, roles and history stay untouched; active admin sessions are marked
-- in a separate table. Default state is unchanged (no grants, no active marks).
CREATE TABLE IF NOT EXISTS oa_admin_grants (
  person_id TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
  granted_by TEXT NOT NULL REFERENCES people(id),
  granted_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS oa_session_identities (
  session_hash TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE,
  active_role TEXT NOT NULL CHECK(active_role='admin')
);
-- A grant is only valid for an enabled current player row, never chair/admin.
CREATE TRIGGER IF NOT EXISTS oa_admin_grant_scope_insert
BEFORE INSERT ON oa_admin_grants
WHEN NOT EXISTS(SELECT 1 FROM people WHERE id=NEW.person_id AND enabled=1 AND role IN ('captain','member') AND team_id IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'admin grant scope'); END;
CREATE TRIGGER IF NOT EXISTS oa_admin_grant_scope_update
BEFORE UPDATE ON oa_admin_grants
WHEN NOT EXISTS(SELECT 1 FROM people WHERE id=NEW.person_id AND enabled=1 AND role IN ('captain','member') AND team_id IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'admin grant scope'); END;
-- If a granted player later becomes a pure admin or is disabled, drop the grant.
CREATE TRIGGER IF NOT EXISTS oa_admin_grant_cleanup
AFTER UPDATE OF role,team_id,enabled ON people
WHEN (NEW.role NOT IN ('captain','member') OR NEW.team_id IS NULL OR NEW.enabled<>1)
  AND EXISTS(SELECT 1 FROM oa_admin_grants WHERE person_id=NEW.id)
BEGIN DELETE FROM oa_admin_grants WHERE person_id=NEW.id; END;
