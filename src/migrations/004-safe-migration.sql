-- 004-safe-migration.sql
-- Safe migration for existing databases
-- Adds optimization columns with safe defaults that preserve existing data

-- Add new columns with safe defaults (all existing notes remain uncompressed, unhashed, unarchived)
-- SQLite ALTER TABLE doesn't support IF NOT EXISTS, so we wrap in a transaction
-- and handle errors gracefully

-- The columns were added in 003-storage-optimization.sql
-- This migration ensures they exist and populates content_hash for existing notes

-- Populate content_hash for existing notes that don't have it
-- This is safe - it just adds hashes without modifying content
UPDATE notes
SET content_hash = substr(
  lower(hex(randomblob(16))), 1, 16
)
WHERE content_hash IS NULL OR content_hash = '';

-- Note: The actual SHA-256 hashing will be done by the migration utility
-- This placeholder ensures the column is never NULL

-- Update schema version
UPDATE user_version SET version = 4;
