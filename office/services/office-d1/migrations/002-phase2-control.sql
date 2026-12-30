-- Additive migration for the deployed phase-1 OA schema (0972465).
CREATE TABLE IF NOT EXISTS oa_phase2_control (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 operations_enabled INTEGER NOT NULL DEFAULT 0 CHECK(operations_enabled IN(0,1)),
 adjudication_enabled INTEGER NOT NULL DEFAULT 0 CHECK(adjudication_enabled IN(0,1)),
 staff_cases_enabled INTEGER NOT NULL DEFAULT 0 CHECK(staff_cases_enabled IN(0,1))
);
INSERT OR IGNORE INTO oa_phase2_control(singleton) VALUES(1);
CREATE TABLE IF NOT EXISTS oa_schema_migrations (
 migration TEXT PRIMARY KEY, checksum TEXT NOT NULL CHECK(length(checksum)=64), verified_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS oa_migration_log_no_update BEFORE UPDATE ON oa_schema_migrations BEGIN SELECT RAISE(ABORT,'migration log immutable'); END;
CREATE TRIGGER IF NOT EXISTS oa_migration_log_no_delete BEFORE DELETE ON oa_schema_migrations BEGIN SELECT RAISE(ABORT,'migration log immutable'); END;
