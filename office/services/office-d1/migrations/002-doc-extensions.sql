-- Additive migration: preserve the original deployed documents.kind constraint.
-- Apply before the phase-2 Worker; old documents are not updated or backfilled.
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS document_extensions (
  document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE RESTRICT,
  original_kind TEXT NOT NULL CHECK(original_kind IN ('availability','schedule_notice','case_notice','decision','result_notice','rules_notice','forfeit_ruling','captain_change','withdrawal'))
);
CREATE TRIGGER IF NOT EXISTS doc_extension_valid_insert BEFORE INSERT ON document_extensions
WHEN NOT EXISTS (
  SELECT 1 FROM documents d WHERE d.id=NEW.document_id AND d.version=1 AND d.state='draft'
  AND d.kind=CASE NEW.original_kind
    WHEN 'availability' THEN 'report' WHEN 'captain_change' THEN 'report' WHEN 'withdrawal' THEN 'report'
    WHEN 'forfeit_ruling' THEN 'forfeit' WHEN 'schedule_notice' THEN 'notice' WHEN 'result_notice' THEN 'notice'
    WHEN 'rules_notice' THEN 'notice' WHEN 'case_notice' THEN 'violation' WHEN 'decision' THEN 'violation'
  END
  AND ((NEW.original_kind IN ('schedule_notice','result_notice','rules_notice') AND d.team_id IS NULL)
       OR (NEW.original_kind NOT IN ('schedule_notice','result_notice','rules_notice') AND d.team_id IS NOT NULL))
  AND json_extract(d.body,'$._extensionKind') IS NEW.original_kind
  AND json_type(d.body,'$.fields')='object'
)
BEGIN SELECT RAISE(ABORT,'extension immutable mapping'); END;
CREATE TRIGGER IF NOT EXISTS doc_extension_no_update BEFORE UPDATE ON document_extensions
BEGIN SELECT RAISE(ABORT,'extension immutable'); END;
CREATE TRIGGER IF NOT EXISTS doc_extension_no_delete BEFORE DELETE ON document_extensions
BEGIN SELECT RAISE(ABORT,'extension immutable'); END;
-- A v1 Worker would interpret an extension row as its canonical type. Prevent
-- accidental v1 draft overwrite: only the v2 server writes the reserved marker.
-- Existing unextended records are unaffected. Rollback after extended records
-- exist still requires the processing release gate to stay off; never expose a
-- v1 UI as an equivalent reader of these records.
CREATE TRIGGER IF NOT EXISTS doc_extension_protect_body BEFORE UPDATE ON documents
WHEN EXISTS(SELECT 1 FROM document_extensions x WHERE x.document_id=OLD.id AND (
  NEW.kind IS NOT OLD.kind OR NEW.team_id IS NOT OLD.team_id OR NEW.match_id IS NOT OLD.match_id OR
  json_extract(NEW.body,'$._extensionKind') IS NOT x.original_kind OR json_type(NEW.body,'$.fields') IS NOT 'object'))
BEGIN SELECT RAISE(ABORT,'extension immutable marker or scope'); END;
