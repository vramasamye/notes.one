const { ipcMain, systemPreferences, shell, dialog } = require('electron');

/**
 * IPC Handlers Manager
 * Centralizes all IPC communication handlers between main and renderer processes
 */
class IpcHandlers {
  constructor(db, settingsManager) {
    this.db = db;
    this.settingsManager = settingsManager;
    this.mainWindow = null;
    this.settingsWindow = null;
  }

  /**
   * Set window references
   * @param {Object} windows - Object containing window references
   */
  setWindows(windows) {
    this.mainWindow = windows.mainWindow;
    this.settingsWindow = windows.settingsWindow;
  }

  /**
   * Setup all IPC handlers
   * @param {Function} onShortcutChange - Callback when shortcut settings change
   */
  setupHandlers(onShortcutChange) {
    this.setupDatabaseHandlers();
    this.setupWindowHandlers();
    this.setupSettingsHandlers(onShortcutChange);
    this.setupUtilityHandlers();
  }

  /**
   * Setup database-related IPC handlers
   */
  setupDatabaseHandlers() {
    // Basic CRUD operations
    ipcMain.handle('database-get-notes', async (event, limit, offset) => {
      const notes = await this.db.getNotes(limit, offset);
      const count = await this.db.getNotesCount();
      return { notes, count };
    });

    ipcMain.handle('database-search-notes', async (event, query, limit, offset) => {
      const notes = await this.db.searchNotes(query, limit, offset);
      const count = await this.db.getSearchCount(query);
      return { notes, count };
    });

    ipcMain.handle('database-delete-note', async (event, noteId) => {
      return await this.db.deleteNote(noteId);
    });

    ipcMain.handle('database-add-note', async (event, note) => {
      return await this.db.addNote(note);
    });

    ipcMain.handle('database-update-note', async (event, noteId, content, tags) => {
      if (this.db.updateNote) {
        return await this.db.updateNote(noteId, content, tags);
      }
      return false;
    });

    ipcMain.handle('database-toggle-sensitive-note', async (event, noteId) => {
      if (this.db.toggleSensitiveNote) {
        return await this.db.toggleSensitiveNote(noteId);
      }
      return null;
    });

    // Version history handlers
    ipcMain.handle('database-get-note-history', async (event, noteId) => {
      if (this.db.getNoteHistory) {
        return await this.db.getNoteHistory(noteId);
      }
      return [];
    });

    ipcMain.handle('database-restore-note-version', async (event, noteId, version) => {
      if (this.db.restoreNoteVersion) {
        return await this.db.restoreNoteVersion(noteId, version);
      }
      return false;
    });

    // Tag handlers
    ipcMain.handle('database-get-all-tags', async () => {
      return await this.db.getAllTags();
    });

    ipcMain.handle('database-add-tag', async (event, name, color) => {
      return await this.db.addTag(name, color);
    });

    ipcMain.handle('database-update-tag', async (event, id, name, color) => {
      return await this.db.updateTag(id, name, color);
    });

    ipcMain.handle('database-delete-tag', async (event, id) => {
      return await this.db.deleteTag(id);
    });

    ipcMain.handle('database-add-tags-to-note', async (event, noteId, tags) => {
      return await this.db.addTagsToNote(noteId, tags);
    });

    // Stats and export
    ipcMain.handle('database-get-stats', async () => {
      return this.db.getStats();
    });

    ipcMain.handle('database-export-notes', async (event, format = 'json') => {
      return this.db.exportNotes(format);
    });

    // Storage optimization handlers
    ipcMain.handle('database-vacuum', async () => {
      return await this.db.vacuum();
    });

    ipcMain.handle('database-compress-old-notes', async (event, daysOld = 30) => {
      return await this.db.compressOldNotes(daysOld);
    });

    ipcMain.handle('database-deduplicate', async () => {
      return await this.db.deduplicateNotes();
    });

    ipcMain.handle('database-archive-old-notes', async (event, daysOld = 365) => {
      return await this.db.archiveOldNotes(daysOld);
    });

    ipcMain.handle('database-get-storage-stats', async () => {
      return await this.db.getStorageStats();
    });

    ipcMain.handle('database-run-maintenance', async (event, options = {}) => {
      return await this.db.runMaintenance(options);
    });

    // Migration handlers
    ipcMain.handle('database-backup', async () => {
      return await this.db.backupDatabase();
    });

    ipcMain.handle('database-migrate-existing', async (event, batchSize = 100) => {
      return await this.db.migrateExistingNotes(batchSize);
    });

    ipcMain.handle('database-run-full-migration', async () => {
      return await this.db.runFullMigration();
    });

    ipcMain.handle('database-verify-migration', async () => {
      return await this.db.verifyMigration();
    });
  }

  /**
   * Setup window control handlers
   */
  setupWindowHandlers() {
    ipcMain.handle('window-close', () => {
      if (this.mainWindow) {
        this.mainWindow.close();
      }
    });

    ipcMain.handle('window-minimize', () => {
      if (this.mainWindow) {
        this.mainWindow.minimize();
      }
    });

    ipcMain.handle('window-maximize', () => {
      if (this.mainWindow) {
        if (this.mainWindow.isMaximized()) {
          this.mainWindow.unmaximize();
        } else {
          this.mainWindow.maximize();
        }
      }
    });

    ipcMain.on('close-settings', () => {
      if (this.settingsWindow) {
        this.settingsWindow.close();
      }
    });

    ipcMain.on('settings-changed', (event, settings) => {
      if (this.mainWindow) {
        this.mainWindow.webContents.send('settings-changed', settings);
      }
    });

    ipcMain.on('open-settings-window', () => {
      // This will be handled by NotesApp.createSettingsWindow
    });
  }

  /**
   * Setup settings-related handlers
   * @param {Function} onShortcutChange - Callback when shortcut settings change
   */
  setupSettingsHandlers(onShortcutChange) {
    ipcMain.handle('get-settings', () => {
      return this.settingsManager.getSettings();
    });

    ipcMain.handle('save-settings', async (event, newSettings) => {
      const result = await this.settingsManager.saveSettings(newSettings);
      if (result.success && onShortcutChange) {
        // Trigger shortcut re-registration
        onShortcutChange(newSettings);

        // Update shortcut hint in main window if open
        if (this.mainWindow) {
          this.mainWindow.webContents.send('shortcut-changed', newSettings.globalShortcut);
          this.mainWindow.webContents.send('theme-changed', newSettings.theme);
        }
      }
      return result;
    });

    ipcMain.handle('test-shortcut', async (event, shortcut) => {
      const { globalShortcut } = require('electron');

      try {
        // Handle double key shortcuts differently
        if (shortcut === 'DoubleRightShift' || shortcut === 'DoubleRightAlt' ||
            shortcut === 'DoubleLeftShift' || shortcut === 'DoubleLeftAlt') {
          return { success: true, shortcut };
        } else {
          // Test regular shortcuts normally
          const canRegister = globalShortcut.register(shortcut, () => {});
          if (canRegister) {
            globalShortcut.unregister(shortcut);
            return { success: true, shortcut };
          } else {
            return { success: false, error: 'Shortcut is already in use by another application' };
          }
        }
      } catch (error) {
        return { success: false, error: error.message };
      }
    });
  }

  /**
   * Setup utility handlers
   */
  setupUtilityHandlers() {
    const { app } = require('electron');
    const path = require('path');

    ipcMain.handle('check-accessibility', () => {
      if (process.platform === 'darwin') {
        return systemPreferences.isTrustedAccessibilityClient(false);
      }
      // On Windows/Linux, always return true as accessibility permissions work differently
      return true;
    });

    ipcMain.handle('open-accessibility-settings', () => {
      if (process.platform === 'darwin') {
        shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
      } else if (process.platform === 'win32') {
        // Windows - open accessibility settings
        shell.openExternal('ms-settings:easeofaccess-keyboard');
      } else {
        // Linux - provide information
        dialog.showMessageBox({
          type: 'info',
          title: 'Accessibility Settings',
          message: 'Please ensure your system allows applications to monitor keyboard input.\n\nOn most Linux systems, this requires installing xdotool:\nsudo apt install xdotool'
        });
      }
    });

    // Asset path handler for logo resolution
    ipcMain.handle('get-assets-path', () => {
      if (app.isPackaged) {
        return path.join(process.resourcesPath, 'assets');
      } else {
        return path.join(__dirname, '../assets');
      }
    });

    // Debug handler for testing double key detection
    ipcMain.handle('debug-double-key', () => {
      // This will be implemented by NotesApp which has access to shortcut state
      return {};
    });
  }

  /**
   * Cleanup handlers (if needed)
   */
  cleanup() {
    // IPC handlers are automatically cleaned up when the app quits
    // This method is here for future extensibility
  }
}

module.exports = IpcHandlers;
