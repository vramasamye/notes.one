const { app, dialog, shell, BrowserWindow } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const logger = require('./logger');

/**
 * Auto-updater manager
 * Handles application updates including checking, downloading, and installing
 */
class AutoUpdaterManager {
  constructor() {
    this.updateProgressWindow = null;
    this.isManualUpdateCheck = false;
    this.mainWindow = null; // Will be set by NotesApp
  }

  /**
   * Initialize auto-updater with configuration
   */
  initialize() {
    // Configure auto-updater settings
    autoUpdater.autoDownload = false; // Don't auto-download, ask user first
    autoUpdater.autoInstallOnAppQuit = true;

    // Development vs Production handling
    if (!app.isPackaged) {
      logger.info('Development mode - auto-updater disabled');
      return;
    }

    this.setupEventHandlers();
    this.scheduleUpdateChecks();
  }

  /**
   * Set the main window reference for modal dialogs
   * @param {BrowserWindow} window - Main application window
   */
  setMainWindow(window) {
    this.mainWindow = window;
  }

  /**
   * Setup auto-updater event handlers
   */
  setupEventHandlers() {
    autoUpdater.on('checking-for-update', () => {
      logger.info('Checking for updates...');
    });

    autoUpdater.on('update-available', (info) => {
      logger.info('Update available', { version: info.version, releaseDate: info.releaseDate });
      this.handleUpdateAvailable(info);
    });

    autoUpdater.on('update-not-available', (info) => {
      logger.info('No updates available', { currentVersion: app.getVersion(), info });
      this.handleNoUpdate();
    });

    autoUpdater.on('error', (err) => {
      logger.error('Auto-updater error', err);
      this.handleUpdateError();
    });

    autoUpdater.on('download-progress', (progressObj) => {
      this.handleDownloadProgress(progressObj);
    });

    autoUpdater.on('update-downloaded', (info) => {
      logger.info('Update downloaded successfully', { version: info.version });
      this.handleUpdateDownloaded(info);
    });
  }

  /**
   * Schedule automatic update checks
   */
  scheduleUpdateChecks() {
    // Check for updates 3 seconds after app starts
    setTimeout(() => {
      this.isManualUpdateCheck = false;
      logger.info('Automatic update check starting...');
      autoUpdater.checkForUpdatesAndNotify();
    }, 3000);

    // Check for updates every 6 hours
    setInterval(() => {
      this.isManualUpdateCheck = false;
      logger.info('Periodic update check starting...');
      autoUpdater.checkForUpdatesAndNotify();
    }, 6 * 60 * 60 * 1000);
  }

  /**
   * Manually trigger update check (called from menu)
   */
  checkForUpdates() {
    logger.info('Manual update check triggered');
    this.isManualUpdateCheck = true;
    autoUpdater.checkForUpdatesAndNotify();
  }

  /**
   * Handle update available
   * @param {Object} info - Update information
   */
  handleUpdateAvailable(info) {
    dialog.showMessageBox({
      type: 'info',
      title: 'Update Available',
      message: `A new version (${info.version}) is available.`,
      detail: 'Would you like to download and install it now?',
      buttons: ['Download Now', 'View Release Notes', 'Remind Me Later'],
      defaultId: 0,
      cancelId: 2
    }).then((result) => {
      if (result.response === 0) {
        // Download now
        autoUpdater.downloadUpdate();
        this.showUpdateProgress();
      } else if (result.response === 1) {
        // View release notes
        shell.openExternal(`https://github.com/yourusername/notes.one/releases/tag/v${info.version}`);
      }
      // Response 2 (Remind Me Later) does nothing
    });
  }

  /**
   * Handle no update available
   */
  handleNoUpdate() {
    // Only show dialog for manual update checks, not automatic ones
    if (this.isManualUpdateCheck) {
      dialog.showMessageBox({
        type: 'info',
        title: 'No Updates',
        message: 'You have the latest version!',
        detail: `Current version: ${app.getVersion()}`,
        buttons: ['OK']
      });
    }
  }

  /**
   * Handle update error
   */
  handleUpdateError() {
    // Only show error dialog for manual update checks, not automatic ones
    if (this.isManualUpdateCheck) {
      dialog.showMessageBox({
        type: 'error',
        title: 'Update Error',
        message: 'Error checking for updates',
        detail: 'Please try again later or check your internet connection.',
        buttons: ['OK']
      });
    }
    if (this.updateProgressWindow) {
      this.updateProgressWindow.close();
      this.updateProgressWindow = null;
    }
  }

  /**
   * Handle download progress
   * @param {Object} progressObj - Progress information
   */
  handleDownloadProgress(progressObj) {
    const logData = {
      percent: Math.round(progressObj.percent),
      transferred: this.formatBytes(progressObj.transferred),
      total: this.formatBytes(progressObj.total),
      speed: this.formatBytes(progressObj.bytesPerSecond)
    };
    logger.debug('Update download progress', logData);

    // Update progress window if open
    if (this.updateProgressWindow) {
      this.updateProgressWindow.webContents.send('update-progress', {
        percent: Math.round(progressObj.percent),
        transferred: this.formatBytes(progressObj.transferred),
        total: this.formatBytes(progressObj.total),
        speed: this.formatBytes(progressObj.bytesPerSecond)
      });
    }
  }

  /**
   * Handle update downloaded
   * @param {Object} info - Update information
   */
  handleUpdateDownloaded(info) {
    if (this.updateProgressWindow) {
      this.updateProgressWindow.close();
      this.updateProgressWindow = null;
    }

    dialog.showMessageBox({
      type: 'info',
      title: 'Update Ready',
      message: `Version ${info.version} has been downloaded and is ready to install.`,
      detail: 'The application will restart to apply the update. All open windows will be closed.',
      buttons: ['Restart Now', 'Restart Later'],
      defaultId: 0
    }).then((result) => {
      if (result.response === 0) {
        autoUpdater.quitAndInstall();
      }
    });
  }

  /**
   * Show update progress window
   */
  showUpdateProgress() {
    if (this.updateProgressWindow) {
      this.updateProgressWindow.focus();
      return;
    }

    this.updateProgressWindow = new BrowserWindow({
      width: 400,
      height: 200,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: path.join(__dirname, 'preload.js')
      },
      title: 'Downloading Update',
      resizable: false,
      minimizable: false,
      maximizable: false,
      show: false,
      modal: true,
      parent: this.mainWindow
    });

    this.updateProgressWindow.once('ready-to-show', () => {
      this.updateProgressWindow.show();
    });

    const progressHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Downloading Update</title>
        <style>
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            margin: 0;
            padding: 30px;
            background: #f5f5f5;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            height: calc(100vh - 60px);
          }
          .progress-container {
            width: 100%;
            max-width: 300px;
            text-align: center;
          }
          .progress-bar {
            width: 100%;
            height: 8px;
            background: #e0e0e0;
            border-radius: 4px;
            overflow: hidden;
            margin: 20px 0;
          }
          .progress-fill {
            height: 100%;
            background: #007AFF;
            width: 0%;
            transition: width 0.3s ease;
          }
          .progress-text {
            color: #333;
            font-size: 14px;
            margin-bottom: 10px;
          }
          .progress-details {
            color: #666;
            font-size: 12px;
          }
        </style>
      </head>
      <body>
        <div class="progress-container">
          <div class="progress-text">Downloading update...</div>
          <div class="progress-bar">
            <div class="progress-fill" id="progressFill"></div>
          </div>
          <div class="progress-details" id="progressDetails">Preparing download...</div>
        </div>

        <script>
          // Use the secure electronAPI exposed via preload script
          if (window.electronAPI && window.electronAPI.on) {
            window.electronAPI.on.updateProgress((event, data) => {
              document.getElementById('progressFill').style.width = data.percent + '%';
              document.getElementById('progressDetails').textContent =
                data.percent + '% (' + data.transferred + '/' + data.total + ') at ' + data.speed + '/s';
            });
          }
        </script>
      </body>
      </html>
    `;

    this.updateProgressWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(progressHtml)}`);

    this.updateProgressWindow.on('closed', () => {
      this.updateProgressWindow = null;
    });
  }

  /**
   * Format bytes to human-readable string
   * @param {number} bytes - Number of bytes
   * @returns {string} Formatted string
   */
  formatBytes(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  /**
   * Cleanup resources
   */
  cleanup() {
    if (this.updateProgressWindow) {
      this.updateProgressWindow.close();
      this.updateProgressWindow = null;
    }
  }
}

module.exports = AutoUpdaterManager;
