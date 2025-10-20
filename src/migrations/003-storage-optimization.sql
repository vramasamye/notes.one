-- 003-storage-optimization.sql
-- Storage optimization: compression, deduplication, archiving

-- Add compression flag to notes table
ALTER TABLE notes ADD COLUMN is_compressed INTEGER DEFAULT 0;

-- Add hash column for deduplication
ALTER TABLE notes ADD COLUMN content_hash TEXT;

-- Add archive flag for old notes
ALTER TABLE notes ADD COLUMN is_archived INTEGER DEFAULT 0;

-- Create index on content hash for deduplication
CREATE INDEX IF NOT EXISTS idx_notes_content_hash ON notes(content_hash) WHERE content_hash IS NOT NULL;

-- Create index on archived notes
CREATE INDEX IF NOT EXISTS idx_notes_archived ON notes(is_archived) WHERE is_archived = 0;

-- Storage statistics table
CREATE TABLE IF NOT EXISTS storage_stats (
  id INTEGER PRIMARY KEY CHECK (id = 1), -- Only one row allowed
  total_notes INTEGER DEFAULT 0,
  compressed_notes INTEGER DEFAULT 0,
  archived_notes INTEGER DEFAULT 0,
  deleted_notes INTEGER DEFAULT 0,
  last_vacuum DATETIME,
  last_compression DATETIME,
  last_dedup DATETIME,
  db_size_bytes INTEGER DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Initialize storage stats
INSERT OR IGNORE INTO storage_stats (id) VALUES (1);

-- Trigger to update stats on note insert
CREATE TRIGGER IF NOT EXISTS stats_after_note_insert AFTER INSERT ON notes BEGIN
  UPDATE storage_stats SET
    total_notes = total_notes + 1,
    updated_at = CURRENT_TIMESTAMP
  WHERE id = 1;
END;

-- Trigger to update stats on note delete
CREATE TRIGGER IF NOT EXISTS stats_after_note_delete AFTER UPDATE ON notes
WHEN NEW.is_deleted = 1 AND OLD.is_deleted = 0 BEGIN
  UPDATE storage_stats SET
    deleted_notes = deleted_notes + 1,
    updated_at = CURRENT_TIMESTAMP
  WHERE id = 1;
END;

-- Trigger to update stats on note archive
CREATE TRIGGER IF NOT EXISTS stats_after_note_archive AFTER UPDATE ON notes
WHEN NEW.is_archived = 1 AND OLD.is_archived = 0 BEGIN
  UPDATE storage_stats SET
    archived_notes = archived_notes + 1,
    updated_at = CURRENT_TIMESTAMP
  WHERE id = 1;
END;

-- Update schema version
UPDATE user_version SET version = 3;
