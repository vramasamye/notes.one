const { contextBridge, ipcRenderer } = require('electron');

/**
 * Secure preload script that exposes only necessary APIs to the renderer process
 * This implements proper context isolation to prevent XSS attacks
 */

// Expose protected methods that allow the renderer process to use
// ipcRenderer without exposing the entire API
contextBridge.exposeInMainWorld('electronAPI', {
  // Database operations
  database: {
    getNotes: (limit, offset) => ipcRenderer.invoke('database-get-notes', limit, offset),
    searchNotes: (query, limit, offset) => ipcRenderer.invoke('database-search-notes', query, limit, offset),
    deleteNote: (noteId) => ipcRenderer.invoke('database-delete-note', noteId),
    addNote: (note) => ipcRenderer.invoke('database-add-note', note),
    getNotesCount: () => ipcRenderer.invoke('database-get-notes-count'),
    getSearchCount: (query) => ipcRenderer.invoke('database-search-count', query),
    updateNote: (noteId, content, tags) => ipcRenderer.invoke('database-update-note', noteId, content, tags),
    toggleSensitiveNote: (noteId) => ipcRenderer.invoke('database-toggle-sensitive-note', noteId),

    // Version history
    getNoteHistory: (noteId) => ipcRenderer.invoke('database-get-note-history', noteId),
    restoreNoteVersion: (noteId, version) => ipcRenderer.invoke('database-restore-note-version', noteId, version),

    // Tags
    getAllTags: () => ipcRenderer.invoke('database-get-all-tags'),
    addTag: (name, color) => ipcRenderer.invoke('database-add-tag', name, color),
    updateTag: (id, name, color) => ipcRenderer.invoke('database-update-tag', id, name, color),
    deleteTag: (id) => ipcRenderer.invoke('database-delete-tag', id),
    addTagsToNote: (noteId, tags) => ipcRenderer.invoke('database-add-tags-to-note', noteId, tags),

    // Stats and exports
    getStats: () => ipcRenderer.invoke('database-get-stats'),
    exportNotes: (format) => ipcRenderer.invoke('database-export-notes', format),

    // Storage optimization
    vacuum: () => ipcRenderer.invoke('database-vacuum'),
    compressOldNotes: (daysOld) => ipcRenderer.invoke('database-compress-old-notes', daysOld),
    deduplicate: () => ipcRenderer.invoke('database-deduplicate'),
    archiveOldNotes: (daysOld) => ipcRenderer.invoke('database-archive-old-notes', daysOld),
    getStorageStats: () => ipcRenderer.invoke('database-get-storage-stats'),
    runMaintenance: (options) => ipcRenderer.invoke('database-run-maintenance', options),

    // Migration
    backup: () => ipcRenderer.invoke('database-backup'),
    migrateExisting: (batchSize) => ipcRenderer.invoke('database-migrate-existing', batchSize),
    runFullMigration: () => ipcRenderer.invoke('database-run-full-migration'),
    verifyMigration: () => ipcRenderer.invoke('database-verify-migration'),
  },

  // Window control operations
  window: {
    close: () => ipcRenderer.invoke('window-close'),
    minimize: () => ipcRenderer.invoke('window-minimize'),
    maximize: () => ipcRenderer.invoke('window-maximize'),
  },

  // Settings operations
  settings: {
    get: () => ipcRenderer.invoke('get-settings'),
    save: (settings) => ipcRenderer.invoke('save-settings', settings),
    testShortcut: (shortcut) => ipcRenderer.invoke('test-shortcut', shortcut),
    checkAccessibility: () => ipcRenderer.invoke('check-accessibility'),
    openAccessibilitySettings: () => ipcRenderer.invoke('open-accessibility-settings'),
  },

  // Asset path
  getAssetsPath: () => ipcRenderer.invoke('get-assets-path'),

  // Debug
  debugDoubleKey: () => ipcRenderer.invoke('debug-double-key'),

  // Event listeners (one-way communication from main to renderer)
  on: {
    reloadNotes: (callback) => {
      ipcRenderer.on('reload-notes', callback);
      // Return unsubscribe function
      return () => ipcRenderer.removeListener('reload-notes', callback);
    },
    focusSearch: (callback) => {
      ipcRenderer.on('focus-search', callback);
      return () => ipcRenderer.removeListener('focus-search', callback);
    },
    shortcutChanged: (callback) => {
      ipcRenderer.on('shortcut-changed', callback);
      return () => ipcRenderer.removeListener('shortcut-changed', callback);
    },
    themeChanged: (callback) => {
      ipcRenderer.on('theme-changed', callback);
      return () => ipcRenderer.removeListener('theme-changed', callback);
    },
    settingsChanged: (callback) => {
      ipcRenderer.on('settings-changed', callback);
      return () => ipcRenderer.removeListener('settings-changed', callback);
    },
    updateProgress: (callback) => {
      ipcRenderer.on('update-progress', callback);
      return () => ipcRenderer.removeListener('update-progress', callback);
    },
  },

  // One-way messages to main process
  send: {
    closeSettings: () => ipcRenderer.send('close-settings'),
    settingsChanged: (settings) => ipcRenderer.send('settings-changed', settings),
    openSettingsWindow: () => ipcRenderer.send('open-settings-window'),
  },
});
