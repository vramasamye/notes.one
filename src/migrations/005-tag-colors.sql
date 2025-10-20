-- 005-tag-colors.sql
-- Add color support for tags

-- Add color column to tags table
ALTER TABLE tags ADD COLUMN color TEXT DEFAULT '#6366F1';

-- Insert default tags with colors
INSERT OR IGNORE INTO tags (name, color) VALUES ('Important', '#EF4444');
INSERT OR IGNORE INTO tags (name, color) VALUES ('Readlist', '#3B82F6');
