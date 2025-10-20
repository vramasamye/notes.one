
const { Worker } = require('worker_threads');
const path = require('path');
const { app } = require('electron');
const CredentialsManager = require('./credentials-manager');

class NotesDatabase {
  constructor() {
    const userDataPath = app.getPath('userData');
    this.dbPath = path.join(userDataPath, 'notes.db');

    // Use secure credentials manager instead of hardcoded password
    this.credentialsManager = new CredentialsManager();
    this.password = this.credentialsManager.getDatabasePassword();

    this.worker = new Worker(path.join(__dirname, 'database-worker.js'), {
      workerData: {
        dbPath: this.dbPath,
        password: this.password,
      },
    });

    this.worker.on('error', (err) => {
      console.error('Database worker error:', err);
    });

    this.worker.on('exit', (code) => {
      if (code !== 0) {
        console.error(`Database worker stopped with exit code ${code}`);
      }
    });

    this.nextRequestId = 0;
    this.requests = new Map();

    this.worker.on('message', (message) => {
      const { id, result, error } = message;
      const request = this.requests.get(id);
      if (request) {
        this.requests.delete(id);
        if (error) {
          request.reject(new Error(error));
        } else {
          request.resolve(result);
        }
      }
    });
  }

  _call(method, ...args) {
    return new Promise((resolve, reject) => {
      const id = this.nextRequestId++;
      this.requests.set(id, { resolve, reject });
      this.worker.postMessage({ id, method, args });
    });
  }

  addNote(note) {
    return this._call('addNote', note);
  }

  addNotesBatch(notes) {
    return this._call('addNotesBatch', notes);
  }

  getNotes(limit = 50, offset = 0) {
    return this._call('getNotes', limit, offset);
  }

  searchNotes(query, limit = 50, offset = 0) {
    return this._call('searchNotes', query, limit, offset);
  }

  addTagsToNote(noteId, tags) {
    return this._call('addTagsToNote', noteId, tags);
  }

  getAllTags() {
    return this._call('getAllTags');
  }

  addTag(name, color) {
    return this._call('addTag', name, color);
  }

  updateTag(id, name, color) {
    return this._call('updateTag', id, name, color);
  }

  deleteTag(id) {
    return this._call('deleteTag', id);
  }

  getNotesCount() {
    return this._call('getNotesCount');
  }

  getSearchCount(query) {
    return this._call('getSearchCount', query);
  }

  deleteNote(id) {
    return this._call('deleteNote', id);
  }

  updateNote(id, content, tags) {
    return this._call('updateNote', id, content, tags);
  }

  toggleSensitiveNote(id) {
    return this._call('toggleSensitiveNote', id);
  }

  // Version history methods
  getNoteHistory(noteId) {
    return this._call('getNoteHistory', noteId);
  }

  restoreNoteVersion(noteId, version) {
    return this._call('restoreNoteVersion', noteId, version);
  }

  // Storage optimization methods
  vacuum() {
    return this._call('vacuum');
  }

  compressOldNotes(daysOld = 30) {
    return this._call('compressOldNotes', daysOld);
  }

  deduplicateNotes() {
    return this._call('deduplicateNotes');
  }

  archiveOldNotes(daysOld = 365) {
    return this._call('archiveOldNotes', daysOld);
  }

  getStorageStats() {
    return this._call('getStorageStats');
  }

  runMaintenance(options = {}) {
    return this._call('runMaintenance', options);
  }

  // Migration utilities
  backupDatabase() {
    return this._call('backupDatabase');
  }

  migrateExistingNotes(batchSize = 100) {
    return this._call('migrateExistingNotes', batchSize);
  }

  runFullMigration() {
    return this._call('runFullMigration');
  }

  verifyMigration() {
    return this._call('verifyMigration');
  }

  close() {
    return this._call('close');
  }
}

module.exports = NotesDatabase;
