
-- 002-add-fts.sql

-- Create FTS table for notes
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
  content,
  source,
  url,
  content='notes',
  content_rowid='id'
);

-- Trigger to keep FTS table in sync with notes table
CREATE TRIGGER IF NOT EXISTS notes_after_insert AFTER INSERT ON notes BEGIN
  INSERT INTO notes_fts(rowid, content, source, url) VALUES (new.id, new.content, new.source, new.url);
END;

CREATE TRIGGER IF NOT EXISTS notes_after_delete AFTER DELETE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, content, source, url) VALUES ('delete', old.id, old.content, old.source, old.url);
END;

CREATE TRIGGER IF NOT EXISTS notes_after_update AFTER UPDATE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, content, source, url) VALUES ('delete', old.id, old.content, old.source, old.url);
  INSERT INTO notes_fts(rowid, content, source, url) VALUES (new.id, new.content, new.source, new.url);
END;

-- Update schema version
INSERT INTO user_version (version) VALUES (2) ON CONFLICT(rowid) DO UPDATE SET version = 2;
