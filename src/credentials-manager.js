const Store = require('electron-store').default || require('electron-store');
const crypto = require('crypto');
const { app } = require('electron');

/**
 * Secure credentials manager for storing sensitive data like database passwords
 * Uses electron-store with encryption
 */
class CredentialsManager {
  constructor() {
    // Generate encryption key based on machine ID for better security
    const encryptionKey = this.generateEncryptionKey();

    this.store = new Store({
      name: 'credentials',
      encryptionKey,
      // Store credentials in a separate file for better security
      cwd: app.getPath('userData'),
    });
  }

  /**
   * Generate a unique encryption key based on machine characteristics
   * This provides better security than a hardcoded key
   */
  generateEncryptionKey() {
    // Use machine ID or generate a persistent key
    const machineId = require('os').hostname() + require('os').platform();
    const hash = crypto.createHash('sha256');
    hash.update(machineId);
    hash.update('notes.one-encryption-salt-v1'); // Add application-specific salt
    return hash.digest('hex');
  }

  /**
   * Get the database password
   * If no password exists, generate a secure random one
   * @returns {string} The database password
   */
  getDatabasePassword() {
    let password = this.store.get('database.password');

    if (!password) {
      // Generate a secure random password
      password = this.generateSecurePassword();
      this.store.set('database.password', password);
    }

    return password;
  }

  /**
   * Generate a cryptographically secure random password
   * @returns {string} A secure random password
   */
  generateSecurePassword() {
    // Generate 32 bytes of random data and convert to base64
    return crypto.randomBytes(32).toString('base64');
  }

  /**
   * Set a new database password (use with caution - requires database re-encryption)
   * @param {string} newPassword - The new password to set
   */
  setDatabasePassword(newPassword) {
    if (!newPassword || newPassword.trim().length === 0) {
      throw new Error('Password cannot be empty');
    }
    this.store.set('database.password', newPassword);
  }

  /**
   * Check if a password has been set
   * @returns {boolean} True if password exists
   */
  hasPassword() {
    return this.store.has('database.password');
  }

  /**
   * Clear all stored credentials (use with extreme caution)
   */
  clearAll() {
    this.store.clear();
  }

  /**
   * Get a specific credential by key
   * @param {string} key - The credential key
   * @returns {string|null} The credential value or null if not found
   */
  getCredential(key) {
    return this.store.get(key) || null;
  }

  /**
   * Set a specific credential
   * @param {string} key - The credential key
   * @param {string} value - The credential value
   */
  setCredential(key, value) {
    this.store.set(key, value);
  }

  /**
   * Delete a specific credential
   * @param {string} key - The credential key
   */
  deleteCredential(key) {
    this.store.delete(key);
  }
}

module.exports = CredentialsManager;
