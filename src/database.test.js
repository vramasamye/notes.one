const NotesDatabase = require('./database');

jest.mock('electron', () => ({
  app: {
    getPath: jest.fn(() => '/tmp'),
  },
}));

// Mock electron-store
jest.mock('electron-store', () => {
  return jest.fn().mockImplementation(() => ({
    get: jest.fn((key) => {
      if (key === 'database.password') {
        return 'test-secure-password-mock';
      }
      return null;
    }),
    set: jest.fn(),
    has: jest.fn(() => true),
    delete: jest.fn(),
    clear: jest.fn(),
  }));
});

// Mock the worker
jest.mock('worker_threads', () => ({
  Worker: jest.fn(() => ({
    on: jest.fn(),
    postMessage: jest.fn(),
    terminate: jest.fn(),
  })),
}));

describe('NotesDatabase', () => {
  let db;

  beforeEach(() => {
    db = new NotesDatabase();
  });

  afterEach(() => {
    db.close();
  });

  test('should call worker for addNote', async () => {
    const note = { content: 'test' };
    db._call = jest.fn();
    await db.addNote(note);
    expect(db._call).toHaveBeenCalledWith('addNote', note);
  });

  test('should call worker for getNotes', async () => {
    db._call = jest.fn();
    await db.getNotes(10, 5);
    expect(db._call).toHaveBeenCalledWith('getNotes', 10, 5);
  });

  test('should call worker for searchNotes', async () => {
    db._call = jest.fn();
    await db.searchNotes('query', 10, 5);
    expect(db._call).toHaveBeenCalledWith('searchNotes', 'query', 10, 5);
  });

  test('should call worker for deleteNote', async () => {
    db._call = jest.fn();
    await db.deleteNote(1);
    expect(db._call).toHaveBeenCalledWith('deleteNote', 1);
  });

  test('should call worker for updateNote', async () => {
    db._call = jest.fn();
    await db.updateNote(1, 'new content', ['tag1']);
    expect(db._call).toHaveBeenCalledWith('updateNote', 1, 'new content', ['tag1']);
  });
});