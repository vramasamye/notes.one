const { parentPort, workerData } = require('worker_threads');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const Database = require('better-sqlite3');

class DatabaseService {
  constructor(dbPath, password) {
    this.dbPath = dbPath;
    this.password = password;
    this.db = null;
  }

  initialize() {
    this.db = new Database(this.dbPath);

    // Set WAL mode for better concurrent access
    this.db.pragma('journal_mode = WAL');

    this.runMigrations();
  }

  runMigrations() {
    const migrationsPath = path.join(__dirname, 'migrations');
    const migrationFiles = fs.readdirSync(migrationsPath).sort();

    let currentVersion = 0;
    try {
      const row = this.db.prepare('SELECT version FROM user_version').get();
      if (row) {
        currentVersion = row.version;
      }
    } catch (e) {
        // user_version table doesn't exist, so we are at version 0
        this.db.exec('CREATE TABLE user_version (version INTEGER)');
        this.db.exec('INSERT INTO user_version (version) VALUES (0)');
    }

    for (const file of migrationFiles) {
      const version = parseInt(file.split('-')[0], 10);
      if (version > currentVersion) {
        const migration = fs.readFileSync(path.join(migrationsPath, file), 'utf8');
        this.db.exec(migration);
        this.db.prepare('UPDATE user_version SET version = ?').run(version);
      }
    }
  }

  addNote(note) {
    // Calculate content hash for new format
    const contentHash = crypto.createHash('sha256').update(note.content).digest('hex');

    const stmt = this.db.prepare(`
      INSERT INTO notes (content, source, url, timestamp, content_hash)
      VALUES (?, ?, ?, ?, ?)
    `);

    const result = stmt.run(
      note.content,
      note.source,
      note.url,
      note.timestamp,
      contentHash
    );

    const noteId = result.lastInsertRowid;

    if (note.tags && note.tags.length > 0) {
      this.addTagsToNote(noteId, note.tags);
    }

    return noteId;
  }

  // Batch insert for importing multiple notes efficiently
  addNotesBatch(notes) {
    const insertStmt = this.db.prepare(`
      INSERT INTO notes (content, source, url, timestamp, content_hash)
      VALUES (?, ?, ?, ?, ?)
    `);

    const insertBatch = this.db.transaction((notesToInsert) => {
      const insertedIds = [];
      for (const note of notesToInsert) {
        // Calculate content hash for each note
        const contentHash = crypto.createHash('sha256').update(note.content).digest('hex');

        const result = insertStmt.run(
          note.content,
          note.source,
          note.url,
          note.timestamp,
          contentHash
        );
        const noteId = result.lastInsertRowid;
        insertedIds.push(noteId);

        if (note.tags && note.tags.length > 0) {
          this.addTagsToNote(noteId, note.tags);
        }
      }
      return insertedIds;
    });

    return insertBatch(notes);
  }

  getNotes(limit = 50, offset = 0) {
    const stmt = this.db.prepare(`
      SELECT n.id, n.content, n.source, n.url, n.timestamp, n.created_at, n.is_sensitive,
             n.is_compressed, n.is_archived,
             GROUP_CONCAT(t.name) as tags
      FROM notes n
      LEFT JOIN note_tags nt ON n.id = nt.note_id
      LEFT JOIN tags t ON nt.tag_id = t.id
      WHERE n.is_deleted = FALSE AND n.is_archived = FALSE
      GROUP BY n.id
      ORDER BY n.timestamp DESC
      LIMIT ? OFFSET ?
    `);

    const notes = stmt.all(limit, offset);

    // Decompress compressed notes
    return notes.map(note => {
      if (note.is_compressed) {
        try {
          note.content = this.decompressContent(note.content);
        } catch (error) {
          console.error(`Failed to decompress note ${note.id}:`, error);
        }
      }
      return note;
    });
  }

  // PERFORMANCE OPTIMIZATION: Pre-group notes by date in the worker
  // This offloads the grouping logic from the renderer thread
  getNotesGroupedByDate(limit = 50, offset = 0) {
    const notes = this.getNotes(limit, offset);

    const grouped = {};
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    for (const note of notes) {
      const noteDate = new Date(note.timestamp);
      const noteDateOnly = new Date(noteDate.getFullYear(), noteDate.getMonth(), noteDate.getDate());

      let dateString;
      if (noteDateOnly.getTime() === today.getTime()) {
        dateString = 'Today';
      } else if (noteDateOnly.getTime() === yesterday.getTime()) {
        dateString = 'Yesterday';
      } else {
        dateString = noteDate.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: noteDate.getFullYear() !== now.getFullYear() ? 'numeric' : undefined
        });
      }

      if (!grouped[dateString]) {
        grouped[dateString] = [];
      }
      grouped[dateString].push(note);
    }

    return grouped;
  }

  // PERFORMANCE OPTIMIZATION: Calculate filter counts in the worker
  // This prevents the renderer from iterating through all notes
  getFilterCounts() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const last7Days = new Date(today);
    last7Days.setDate(last7Days.getDate() - 7);
    const last30Days = new Date(today);
    last30Days.setDate(last30Days.getDate() - 30);

    // Use SQL queries for better performance
    const totalStmt = this.db.prepare('SELECT COUNT(*) as count FROM notes WHERE is_deleted = FALSE AND is_archived = FALSE');
    const todayStmt = this.db.prepare(`
      SELECT COUNT(*) as count FROM notes
      WHERE is_deleted = FALSE AND is_archived = FALSE
      AND date(timestamp) = date('now', 'localtime')
    `);
    const last7DaysStmt = this.db.prepare(`
      SELECT COUNT(*) as count FROM notes
      WHERE is_deleted = FALSE AND is_archived = FALSE
      AND timestamp >= ?
    `);
    const last30DaysStmt = this.db.prepare(`
      SELECT COUNT(*) as count FROM notes
      WHERE is_deleted = FALSE AND is_archived = FALSE
      AND timestamp >= ?
    `);

    return {
      total: totalStmt.get().count,
      today: todayStmt.get().count,
      last7Days: last7DaysStmt.get(last7Days.toISOString()).count,
      last30Days: last30DaysStmt.get(last30Days.toISOString()).count
    };
  }

  searchNotes(query, limit = 50, offset = 0) {
    const stmt = this.db.prepare(`
      SELECT n.id, n.content, n.source, n.url, n.timestamp, n.created_at, n.is_sensitive,
             n.is_compressed, n.is_archived,
             GROUP_CONCAT(t.name) as tags
      FROM notes n
      JOIN notes_fts fts ON n.id = fts.rowid
      LEFT JOIN note_tags nt ON n.id = nt.note_id
      LEFT JOIN tags t ON nt.tag_id = t.id
      WHERE fts.notes_fts MATCH ? AND n.is_deleted = FALSE AND n.is_archived = FALSE
      GROUP BY n.id
      ORDER BY n.timestamp DESC
      LIMIT ? OFFSET ?
    `);

    const notes = stmt.all(query, limit, offset);

    // Decompress compressed notes
    return notes.map(note => {
      if (note.is_compressed) {
        try {
          note.content = this.decompressContent(note.content);
        } catch (error) {
          console.error(`Failed to decompress note ${note.id}:`, error);
        }
      }
      return note;
    });
  }

  addTagsToNote(noteId, tags) {
    const insertTag = this.db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)');
    const getTagId = this.db.prepare('SELECT id FROM tags WHERE name = ?');
    const insertNoteTag = this.db.prepare('INSERT OR IGNORE INTO note_tags (note_id, tag_id) VALUES (?, ?)');

    const addTags = this.db.transaction((noteId, tags) => {
      for (const tagName of tags) {
        insertTag.run(tagName);
        const tag = getTagId.get(tagName);
        if (tag) {
          insertNoteTag.run(noteId, tag.id);
        }
      }
    });

    addTags(noteId, tags);
  }

  getAllTags() {
    const stmt = this.db.prepare('SELECT id, name, color FROM tags ORDER BY name');
    return stmt.all();
  }

  addTag(name, color) {
    try {
      const stmt = this.db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)');
      const result = stmt.run(name, color);
      return { success: true, id: result.lastInsertRowid };
    } catch (error) {
      if (error.message.includes('UNIQUE constraint failed')) {
        return { success: false, error: 'Tag already exists' };
      }
      return { success: false, error: error.message };
    }
  }

  updateTag(id, name, color) {
    try {
      const stmt = this.db.prepare('UPDATE tags SET name = ?, color = ? WHERE id = ?');
      const result = stmt.run(name, color, id);
      return { success: result.changes > 0 };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  deleteTag(id) {
    try {
      // First, remove all associations with this tag
      const deleteAssociations = this.db.prepare('DELETE FROM note_tags WHERE tag_id = ?');
      deleteAssociations.run(id);

      // Then delete the tag itself
      const stmt = this.db.prepare('DELETE FROM tags WHERE id = ?');
      const result = stmt.run(id);
      return { success: result.changes > 0 };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  getNotesCount() {
    const stmt = this.db.prepare('SELECT COUNT(*) as count FROM notes WHERE is_deleted = FALSE');
    const result = stmt.get();
    return result ? result.count : 0;
  }

  getSearchCount(query) {
    const stmt = this.db.prepare(`
      SELECT COUNT(DISTINCT n.id) as count
      FROM notes n
      JOIN notes_fts fts ON n.id = fts.rowid
      WHERE fts.notes_fts MATCH ? AND n.is_deleted = FALSE
    `);

    const result = stmt.get(query);
    return result ? result.count : 0;
  }

  deleteNote(id) {
    const stmt = this.db.prepare('UPDATE notes SET is_deleted = TRUE WHERE id = ?');
    const result = stmt.run(id);
    return result.changes > 0;
  }

  updateNote(id, content, tags) {
    const stmt = this.db.prepare('UPDATE notes SET content = ? WHERE id = ?');
    const result = stmt.run(content, id);
    const success = result.changes > 0;

    if (success) {
      const deleteStmt = this.db.prepare('DELETE FROM note_tags WHERE note_id = ?');
      deleteStmt.run(id);

      if (tags && tags.length > 0) {
        this.addTagsToNote(id, tags);
      }
    }

    return success;
  }

  toggleSensitiveNote(id) {
    const getStmt = this.db.prepare('SELECT is_sensitive FROM notes WHERE id = ?');
    const note = getStmt.get(id);

    if (!note) {
      return null;
    }

    const newSensitiveStatus = !note.is_sensitive;
    const newSensitiveStatusInt = newSensitiveStatus ? 1 : 0;
    const stmt = this.db.prepare('UPDATE notes SET is_sensitive = ? WHERE id = ?');
    const result = stmt.run(newSensitiveStatusInt, id);
    const success = result.changes > 0;

    return success ? newSensitiveStatus : null;
  }

  // ========== STORAGE OPTIMIZATION METHODS ==========

  // Generate content hash for deduplication
  generateContentHash(content) {
    return crypto.createHash('sha256').update(content).digest('hex').substring(0, 16);
  }

  // Compress content using gzip
  compressContent(content) {
    return zlib.gzipSync(content).toString('base64');
  }

  // Decompress content
  decompressContent(compressed) {
    return zlib.gunzipSync(Buffer.from(compressed, 'base64')).toString();
  }

  // Run VACUUM to reclaim space
  vacuum() {
    try {
      this.db.exec('VACUUM');
      this.db.prepare('UPDATE storage_stats SET last_vacuum = CURRENT_TIMESTAMP WHERE id = 1').run();
      return { success: true, message: 'Database vacuumed successfully' };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  // Compress old notes (older than 30 days, not already compressed)
  compressOldNotes(daysOld = 30) {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysOld);
    const cutoffISO = cutoffDate.toISOString();

    const notesToCompress = this.db.prepare(`
      SELECT id, content FROM notes
      WHERE is_compressed = 0
      AND is_deleted = 0
      AND timestamp < ?
      AND length(content) > 100
      LIMIT 1000
    `).all(cutoffISO);

    let compressed = 0;
    let spaceSaved = 0;

    const updateStmt = this.db.prepare(`
      UPDATE notes SET content = ?, is_compressed = 1, content_hash = ? WHERE id = ?
    `);

    const compressNotes = this.db.transaction((notes) => {
      for (const note of notes) {
        const originalSize = Buffer.byteLength(note.content, 'utf8');
        const compressedContent = this.compressContent(note.content);
        const compressedSize = Buffer.byteLength(compressedContent, 'utf8');
        const hash = this.generateContentHash(note.content);

        // Only compress if it actually saves space (compression ratio > 20%)
        if (compressedSize < originalSize * 0.8) {
          updateStmt.run(compressedContent, hash, note.id);
          compressed++;
          spaceSaved += (originalSize - compressedSize);
        }
      }
    });

    compressNotes(notesToCompress);

    this.db.prepare(`
      UPDATE storage_stats SET
        compressed_notes = (SELECT COUNT(*) FROM notes WHERE is_compressed = 1),
        last_compression = CURRENT_TIMESTAMP
      WHERE id = 1
    `).run();

    return {
      success: true,
      compressed,
      spaceSavedKB: Math.round(spaceSaved / 1024),
      total: notesToCompress.length
    };
  }

  // Detect and merge duplicate notes
  deduplicateNotes() {
    // Find notes with same content hash
    const duplicates = this.db.prepare(`
      SELECT content_hash, COUNT(*) as count, GROUP_CONCAT(id) as ids
      FROM notes
      WHERE content_hash IS NOT NULL
      AND is_deleted = 0
      GROUP BY content_hash
      HAVING count > 1
    `).all();

    let merged = 0;

    const deleteStmt = this.db.prepare('UPDATE notes SET is_deleted = 1 WHERE id = ?');

    const mergeDuplicates = this.db.transaction((dupes) => {
      for (const dupe of dupes) {
        const ids = dupe.ids.split(',').map(id => parseInt(id));
        // Keep the oldest note, delete the rest
        const [keepId, ...deleteIds] = ids;

        for (const id of deleteIds) {
          deleteStmt.run(id);
          merged++;
        }
      }
    });

    mergeDuplicates(duplicates);

    this.db.prepare('UPDATE storage_stats SET last_dedup = CURRENT_TIMESTAMP WHERE id = 1').run();

    return {
      success: true,
      merged,
      duplicateGroups: duplicates.length
    };
  }

  // Archive old notes (older than 1 year)
  archiveOldNotes(daysOld = 365) {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysOld);
    const cutoffISO = cutoffDate.toISOString();

    const result = this.db.prepare(`
      UPDATE notes
      SET is_archived = 1
      WHERE timestamp < ?
      AND is_archived = 0
      AND is_deleted = 0
    `).run(cutoffISO);

    return {
      success: true,
      archived: result.changes
    };
  }

  // Get storage statistics
  getStorageStats() {
    const stats = this.db.prepare('SELECT * FROM storage_stats WHERE id = 1').get();

    // Get actual database file size
    try {
      const dbStats = fs.statSync(this.dbPath);
      stats.db_size_bytes = dbStats.size;
      stats.db_size_mb = (dbStats.size / 1024 / 1024).toFixed(2);
    } catch (error) {
      stats.db_size_bytes = 0;
      stats.db_size_mb = '0.00';
    }

    // Calculate compression ratio
    const totalNotes = this.db.prepare('SELECT COUNT(*) as count FROM notes WHERE is_deleted = 0').get().count;
    stats.total_notes = totalNotes;
    stats.compression_ratio = totalNotes > 0
      ? ((stats.compressed_notes / totalNotes) * 100).toFixed(1) + '%'
      : '0%';

    return stats;
  }

  // ========== MIGRATION UTILITIES ==========

  // Create backup of database
  backupDatabase() {
    try {
      const backupPath = this.dbPath + '.backup.' + Date.now();
      const fs = require('fs');
      fs.copyFileSync(this.dbPath, backupPath);
      return {
        success: true,
        backupPath,
        message: `Backup created at ${backupPath}`
      };
    } catch (error) {
      return {
        success: false,
        error: error.message
      };
    }
  }

  // Migrate existing notes to add content hashes (safe, non-destructive)
  migrateExistingNotes(batchSize = 100) {
    // Get notes without proper content hash
    const notesToMigrate = this.db.prepare(`
      SELECT id, content, is_compressed
      FROM notes
      WHERE (content_hash IS NULL OR length(content_hash) < 16)
      AND is_deleted = 0
      LIMIT ?
    `).all(batchSize);

    if (notesToMigrate.length === 0) {
      return {
        success: true,
        migrated: 0,
        message: 'All notes already migrated'
      };
    }

    let migrated = 0;
    const updateStmt = this.db.prepare('UPDATE notes SET content_hash = ? WHERE id = ?');

    const migrate = this.db.transaction((notes) => {
      for (const note of notes) {
        // Decompress if needed to get actual content for hashing
        let content = note.content;
        if (note.is_compressed) {
          try {
            content = this.decompressContent(content);
          } catch (error) {
            console.error(`Failed to decompress note ${note.id} for migration:`, error);
            continue;
          }
        }

        // Generate proper SHA-256 hash
        const hash = this.generateContentHash(content);
        updateStmt.run(hash, note.id);
        migrated++;
      }
    });

    migrate(notesToMigrate);

    return {
      success: true,
      migrated,
      remaining: this.db.prepare(`
        SELECT COUNT(*) as count FROM notes
        WHERE (content_hash IS NULL OR length(content_hash) < 16)
        AND is_deleted = 0
      `).get().count,
      batchSize
    };
  }

  // Run full migration process with progress tracking
  runFullMigration() {
    const results = {
      backup: null,
      migration: [],
      totalMigrated: 0
    };

    // Step 1: Create backup
    results.backup = this.backupDatabase();
    if (!results.backup.success) {
      return {
        success: false,
        error: 'Backup failed: ' + results.backup.error,
        results
      };
    }

    // Step 2: Migrate in batches of 1000
    let batch = 1;
    let batchResult;
    do {
      batchResult = this.migrateExistingNotes(1000);
      results.migration.push({
        batch,
        migrated: batchResult.migrated,
        remaining: batchResult.remaining
      });
      results.totalMigrated += batchResult.migrated;
      batch++;

      // Safety limit: max 100 batches (100,000 notes)
      if (batch > 100) {
        break;
      }
    } while (batchResult.remaining > 0);

    return {
      success: true,
      results,
      message: `Successfully migrated ${results.totalMigrated} notes. Backup saved at ${results.backup.backupPath}`
    };
  }

  // Verify migration integrity
  verifyMigration() {
    const stats = {
      total_notes: 0,
      notes_with_hash: 0,
      notes_without_hash: 0,
      notes_compressed: 0,
      notes_archived: 0,
      integrity_ok: true,
      issues: []
    };

    // Count total notes
    stats.total_notes = this.db.prepare('SELECT COUNT(*) as count FROM notes WHERE is_deleted = 0').get().count;

    // Count notes with hash
    stats.notes_with_hash = this.db.prepare(`
      SELECT COUNT(*) as count FROM notes
      WHERE content_hash IS NOT NULL
      AND length(content_hash) >= 16
      AND is_deleted = 0
    `).get().count;

    stats.notes_without_hash = stats.total_notes - stats.notes_with_hash;

    // Count compressed notes
    stats.notes_compressed = this.db.prepare('SELECT COUNT(*) as count FROM notes WHERE is_compressed = 1').get().count;

    // Count archived notes
    stats.notes_archived = this.db.prepare('SELECT COUNT(*) as count FROM notes WHERE is_archived = 1').get().count;

    // Check for issues
    if (stats.notes_without_hash > 0) {
      stats.integrity_ok = false;
      stats.issues.push(`${stats.notes_without_hash} notes missing content hash`);
    }

    // Verify compressed notes can be decompressed
    const compressedSample = this.db.prepare(`
      SELECT id, content FROM notes
      WHERE is_compressed = 1
      LIMIT 10
    `).all();

    let decompressionErrors = 0;
    for (const note of compressedSample) {
      try {
        this.decompressContent(note.content);
      } catch (error) {
        decompressionErrors++;
      }
    }

    if (decompressionErrors > 0) {
      stats.integrity_ok = false;
      stats.issues.push(`${decompressionErrors} compressed notes failed decompression test`);
    }

    return stats;
  }

  // Automatic maintenance routine (run periodically)
  runMaintenance(options = {}) {
    const results = {
      vacuum: null,
      compression: null,
      deduplication: null,
      archive: null
    };

    // Check if maintenance is needed (don't run more than once per day)
    const stats = this.getStorageStats();
    const lastVacuum = stats.last_vacuum ? new Date(stats.last_vacuum) : null;
    const daysSinceVacuum = lastVacuum ? (Date.now() - lastVacuum.getTime()) / (1000 * 60 * 60 * 24) : 999;

    // Run VACUUM if database is over 10MB and hasn't been vacuumed in 7 days
    if (options.forceVacuum || (stats.db_size_bytes > 10 * 1024 * 1024 && daysSinceVacuum > 7)) {
      results.vacuum = this.vacuum();
    }

    // Compress old notes if enabled
    if (options.compress !== false) {
      results.compression = this.compressOldNotes(options.compressAfterDays || 30);
    }

    // Deduplicate if enabled
    if (options.deduplicate === true) {
      results.deduplication = this.deduplicateNotes();
    }

    // Archive if enabled
    if (options.archive === true) {
      results.archive = this.archiveOldNotes(options.archiveAfterDays || 365);
    }

    return {
      success: true,
      results,
      statsAfter: this.getStorageStats()
    };
  }

  close() {
    return new Promise((resolve, reject) => {
      if (this.db) {
        try {
          this.db.close();
          resolve(true);
        } catch (error) {
          reject(error);
        }
      } else {
        resolve(true); // Nothing to close
      }
    });
  }
}

const { dbPath, password } = workerData;
const dbService = new DatabaseService(dbPath, password);

try {
  dbService.initialize();

  parentPort.on('message', async (message) => {
    const { id, method, args } = message;

    if (method === 'close') {
      try {
        await dbService.close();
        parentPort.postMessage({ id, result: true });
        process.exit(0);
      } catch (error) {
        parentPort.postMessage({ id, error: error.message });
        process.exit(1);
      }
      return;
    }

    try {
      const result = await dbService[method](...args);
      parentPort.postMessage({ id, result });
    } catch (error) {
      parentPort.postMessage({ id, error: error.message });
    }
  });
} catch (error) {
  console.error('Failed to initialize database worker:', error);
  process.exit(1);
}