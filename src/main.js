const { app, BrowserWindow, globalShortcut, clipboard, dialog, systemPreferences } = require('electron');
const path = require('path');
const NotesDatabase = require('./database');
const SettingsManager = require('./settings');
const PlatformOperations = require('./platform-operations');
const AutoUpdaterManager = require('./auto-updater-manager');
const IpcHandlers = require('./ipc-handlers');
const TrayManager = require('./tray-manager');
const logger = require('./logger');

const { uIOhook, UiohookKey } = require('uiohook-napi');

const db = new NotesDatabase();
const platformOps = new PlatformOperations();

class NotesApp {
  constructor() {
    this.mainWindow = null;
    this.settingsWindow = null;
    this.encryptionWindow = null;
    this.tray = null;
    this.settings = new SettingsManager();
    this.currentShortcut = null;
    this.isDbInitialized = false;

    // Initialize managers
    this.autoUpdater = new AutoUpdaterManager();
    this.ipcHandlers = new IpcHandlers(db, this.settings);
    this.trayManager = new TrayManager();

    // Double key press detection
    this.lastKeyPressTime = 0;
    this.doubleKeyPressTimeout = 500; // 500ms window for double press
    this.isDoubleKeyEnabled = false;
    this.uiohookStarted = false;
    this.targetKeyCode = null; // Will store the keycode for the target key
    this.shortcutName = null; // Human-readable name for the shortcut

    // Capture de-duplication
    this.lastCapturedText = '';
    this.lastCapturedAt = 0;
  }

  async initialize() {
    try {
      logger.initialize();
      logger.info('Starting notes.one application', { 
        version: app.getVersion(),
        platform: process.platform,
        arch: process.arch
      });

      // Clean up old logs
      logger.cleanupOldLogs();

      // Check accessibility permissions (macOS only)
      if (process.platform === 'darwin') {
        const isTrusted = systemPreferences.isTrustedAccessibilityClient(true);
        if (!isTrusted) {
          logger.warn('Accessibility permissions not granted');
          dialog.showErrorBox(
            'Accessibility Permissions Required',
            'Please grant accessibility permissions to notes.one in System Settings > Privacy & Security > Accessibility, then restart the app.'
          );
        } else {
          logger.info('Accessibility permissions granted');
        }
      } else {
        // On Windows/Linux, just log that we're ready
        logger.info('Platform:', process.platform, '- Accessibility check not required');
      }

      await this.settings.initialize();
      logger.info('Settings initialized');

      this.isDbInitialized = true;

      this.setupGlobalShortcuts();
      this.ipcHandlers.setupHandlers(() => this.setupGlobalShortcuts());
      this.autoUpdater.initialize();
      this.createTray();
      this.setupMaintenanceScheduler();

      logger.info('Application initialization completed successfully');
    } catch (error) {
      logger.error('Failed to initialize application', error);
      dialog.showErrorBox('Initialization Error', 
        `Failed to start notes.one: ${error.message}\n\nCheck the logs for more details.`);
      app.quit();
    }
  }

  setupMaintenanceScheduler() {
    // Check for migration needs on startup (after 10 seconds)
    setTimeout(async () => {
      try {
        logger.info('Checking migration status...');

        // Check if user chose "Don't Ask Again"
        const currentSettings = this.settings.getSettings();
        if (currentSettings.skipMigrationPrompt) {
          logger.info('Migration prompt skipped by user preference');
          return;
        }

        const verification = await db.verifyMigration();

        if (!verification.integrity_ok && verification.notes_without_hash > 0) {
          logger.warn('Database needs migration', verification);

          // Show dialog to user
          const response = await dialog.showMessageBox({
            type: 'info',
            title: 'Database Migration Available',
            message: 'Storage Optimization Available',
            detail: `Your database has ${verification.total_notes} notes that can benefit from the new storage optimization system.\n\n` +
                    `Would you like to migrate now? This will:\n` +
                    `• Create a backup of your database\n` +
                    `• Add content hashes for deduplication\n` +
                    `• Enable compression for old notes\n` +
                    `• No data will be lost or modified\n\n` +
                    `Migration time: ~${Math.ceil(verification.total_notes / 1000)} seconds`,
            buttons: ['Migrate Now', 'Remind Me Later', 'Don\'t Ask Again'],
            defaultId: 0,
            cancelId: 1
          });

          if (response.response === 0) {
            // Run migration
            logger.info('User initiated migration');
            const migrationResult = await db.runFullMigration();

            if (migrationResult.success) {
              logger.info('Migration completed successfully', migrationResult);

              // Mark migration as complete - don't ask again
              this.settings.saveSettings({ skipMigrationPrompt: true });

              dialog.showMessageBox({
                type: 'info',
                title: 'Migration Complete',
                message: `Successfully migrated ${migrationResult.results.totalMigrated} notes!`,
                detail: `Backup saved at:\n${migrationResult.results.backup.backupPath}\n\n` +
                        `Your database is now optimized for storage efficiency.`,
                buttons: ['OK']
              });
            } else {
              logger.error('Migration failed', migrationResult);
              dialog.showErrorBox('Migration Error',
                `Migration failed: ${migrationResult.error}\n\nYour data is safe. Please check the logs.`);
            }
          } else if (response.response === 2) {
            // Don't ask again - save preference
            this.settings.saveSettings({ skipMigrationPrompt: true });
          }
        } else {
          logger.info('Database migration status OK', verification);
        }
      } catch (error) {
        logger.error('Migration check failed', error);
      }
    }, 10000);

    // Run maintenance once on startup (after 30 seconds)
    setTimeout(async () => {
      try {
        logger.info('Running scheduled database maintenance...');
        const result = await db.runMaintenance({
          compress: true,
          compressAfterDays: 30,
          deduplicate: false, // Don't auto-dedupe, let user trigger manually
          archive: false // Don't auto-archive
        });
        logger.info('Maintenance completed', result);
      } catch (error) {
        logger.error('Maintenance failed', error);
      }
    }, 30000);

    // Run maintenance daily (every 24 hours)
    setInterval(async () => {
      try {
        logger.info('Running daily database maintenance...');
        const result = await db.runMaintenance({
          compress: true,
          compressAfterDays: 30,
          deduplicate: false,
          archive: false
        });
        logger.info('Daily maintenance completed', result);
      } catch (error) {
        logger.error('Daily maintenance failed', error);
      }
    }, 24 * 60 * 60 * 1000); // 24 hours
  }


  setupGlobalShortcuts() {
    // Stop uIOhook monitoring if it was running
    this.stopUiohookMonitoring();
    this.isDoubleKeyEnabled = false;
    
    // Unregister existing shortcuts if any
    if (this.actualRegisteredKey) {
      globalShortcut.unregister(this.actualRegisteredKey);
      logger.info('Unregistered previous shortcut', { shortcut: this.actualRegisteredKey });
    }
    
    // Clean up any possible registered keys
    const possibleKeys = ['Right+Shift', 'RightShift', 'Shift', 'Right+Alt', 'RightAlt', 'Alt', 'Option', 'Right+Option', 'RightOption'];
    possibleKeys.forEach(key => {
      try {
        globalShortcut.unregister(key);
      } catch (e) {
        // Ignore errors for keys that weren't registered
      }
    });

    // Get shortcut from settings
    const shortcut = this.settings.getSetting('globalShortcut') || 'CommandOrControl+Shift+C';
    logger.info('Setting up global shortcut', { shortcut });
    
    // Check if double key press shortcuts are enabled
    if (shortcut === 'DoubleRightShift' || shortcut === 'DoubleRightAlt' || 
        shortcut === 'DoubleLeftShift' || shortcut === 'DoubleLeftAlt') {
      this.setupDoubleKeyShortcut(shortcut);
      this.currentShortcut = shortcut;
      return;
    }
    
    // Setup regular global shortcut
    try {
      const registered = globalShortcut.register(shortcut, () => {
        this.captureSelection();
      });
      
      if (registered) {
        this.currentShortcut = shortcut;
        this.actualRegisteredKey = shortcut;
        logger.info('Global shortcut registered successfully', { shortcut });
      } else {
        logger.error('Failed to register global shortcut', { shortcut });
        // Fallback to default if custom shortcut fails
        if (shortcut !== 'CommandOrControl+Shift+C') {
          const fallbackRegistered = globalShortcut.register('CommandOrControl+Shift+C', () => {
            this.captureSelection();
          });
          if (fallbackRegistered) {
            this.currentShortcut = 'CommandOrControl+Shift+C';
            this.actualRegisteredKey = 'CommandOrControl+Shift+C';
            logger.warn('Using fallback shortcut', { fallback: 'CommandOrControl+Shift+C' });
          }
        }
      }
    } catch (error) {
      logger.error('Error registering global shortcut', error);
    }
  }

  setupDoubleKeyShortcut(shortcutType) {
    // Use correct key codes from uIOhook constants
    if (shortcutType === 'DoubleRightShift') {
      this.targetKeyCode = UiohookKey.ShiftRight; // 54
      this.shortcutName = 'Right Shift';
    } else if (shortcutType === 'DoubleRightAlt') {
      this.targetKeyCode = UiohookKey.AltRight; // 3640  
      this.shortcutName = 'Right Alt/Option';
    } else if (shortcutType === 'DoubleLeftShift') {
      this.targetKeyCode = UiohookKey.Shift; // 42
      this.shortcutName = 'Left Shift';
    } else if (shortcutType === 'DoubleLeftAlt') {
      this.targetKeyCode = UiohookKey.Alt; // 56
      this.shortcutName = 'Left Alt/Option';
    } else {
      logger.error('Unknown double key shortcut type', { shortcutType });
      return;
    }
    
    logger.info('Setting up double key shortcut', { 
      shortcutType, 
      keyCode: this.targetKeyCode,
      keyName: this.shortcutName 
    });
    
    this.startUiohookMonitoring();
  }

  startUiohookMonitoring() {
    if (!uIOhook) {
      logger.error('uIOhook not available');
      return;
    }

    if (this.uiohookStarted) {
      logger.debug('uIOhook already started');
      return;
    }

    try {
      // Stop any existing uIOhook instance
      this.stopUiohookMonitoring();
      
      logger.info('Starting uIOhook monitoring', { 
        targetKeyCode: this.targetKeyCode,
        shortcutName: this.shortcutName 
      });
      
      uIOhook.start();
      
      uIOhook.on('keydown', (e) => {
        logger.debug('Key press detected', { keycode: e.keycode, target: this.targetKeyCode });
        if (e.keycode === this.targetKeyCode) {
          this.handleDoubleKeyPress();
        }
      });

      uIOhook.on('keyup', (e) => {
        // Optional: Add keyup handling for more precise detection
        logger.debug('Key release detected', { keycode: e.keycode });
      });

      this.uiohookStarted = true;
      this.isDoubleKeyEnabled = true;
      logger.info('uIOhook monitoring started successfully', { shortcutName: this.shortcutName });
      
    } catch (error) {
      logger.error('Error starting uiohook', error);
      dialog.showErrorBox(
        'Input Monitoring Permissions Required',
        `Please grant input monitoring permissions to notes.one in System Settings > Privacy & Security > Input Monitoring, then restart the app.\n\nThis is required for ${this.shortcutName} double-press detection.`
      );
    }
  }

  stopUiohookMonitoring() {
    if (uIOhook && this.uiohookStarted) {
      try {
        uIOhook.stop();
        this.uiohookStarted = false;
        console.log('uiohook monitoring stopped');
      } catch (error) {
        console.error('Error stopping uiohook:', error);
      }
    }
  }

  handleDoubleKeyPress() {
    const currentTime = Date.now();
    const timeSinceLastPress = this.lastKeyPressTime ? currentTime - this.lastKeyPressTime : 0;
    
    logger.debug('Double key press handler triggered', { 
      currentTime, 
      lastKeyPressTime: this.lastKeyPressTime, 
      timeDiff: timeSinceLastPress,
      threshold: this.doubleKeyPressTimeout,
      shortcutName: this.shortcutName
    });
    
    if (this.lastKeyPressTime && timeSinceLastPress < this.doubleKeyPressTimeout) {
      // Double press detected
      logger.info('Double key press detected - triggering note capture', { 
        timeBetweenPresses: timeSinceLastPress,
        threshold: this.doubleKeyPressTimeout,
        shortcutName: this.shortcutName
      });
      
      this.captureSelection();
      this.lastKeyPressTime = 0; // Reset to prevent triple press
    } else {
      // First press or too much time passed
      logger.debug('Single key press recorded', { 
        timeDiff: timeSinceLastPress,
        threshold: this.doubleKeyPressTimeout,
        shortcutName: this.shortcutName
      });
      this.lastKeyPressTime = currentTime;
    }
  }

  setupFallbackShortcut() {
    try {
      globalShortcut.register('CommandOrControl+Shift+C', () => {
        this.captureSelection();
      });
      this.currentShortcut = 'CommandOrControl+Shift+C';
      this.isDoubleKeyEnabled = false;
    } catch (error) {
      console.error('Error setting up fallback shortcut:', error);
    }
  }

  async captureSelection() {
    logger.debug('Note capture triggered');
    
    if (!this.isDbInitialized) {
      logger.warn('Database not initialized, skipping capture');
      return;
    }
    
    try {
      // Avoid capturing from inside our own app to prevent duplicates
      if (this.mainWindow && this.mainWindow.isVisible() && this.mainWindow.isFocused()) {
        logger.info('Capture skipped: app is focused');
        return;
      }
      
      const originalClipboard = clipboard.readText();
      clipboard.clear();

      try {
        logger.debug('Executing copy command...');

        // Use secure platform operations module
        platformOps.simulateCopyCommand();

        await new Promise(resolve => setTimeout(resolve, 150));

        const selectedText = clipboard.readText();
        logger.debug('Text captured from clipboard', { length: selectedText?.length || 0 });

        if (selectedText && selectedText.trim()) {
          const sourceInfo = await platformOps.getActiveWindowInfo();

          // Skip if source is our own app (dev or packaged) to avoid duplicates
          const appName = (sourceInfo.source || '').toLowerCase();
          if (appName === 'electron' || appName === 'notes.one') {
            logger.info('Capture skipped: source is notes.one/electron');
            clipboard.writeText(originalClipboard);
            return;
          }

          // De-duplicate same content captured within 10 seconds
          const now = Date.now();
          if (selectedText.trim() === this.lastCapturedText && now - this.lastCapturedAt < 10000) {
            logger.info('Capture skipped: duplicate within 10s window');
            clipboard.writeText(originalClipboard);
            return;
          }
          const note = {
            content: selectedText.trim(),
            source: sourceInfo.source,
            url: sourceInfo.url,
            timestamp: new Date().toISOString()
          };
          
          await db.addNote(note);
          
          logger.info('Note saved successfully', { 
            source: sourceInfo.source, 
            contentLength: selectedText.trim().length,
            hasUrl: !!sourceInfo.url
          });
          
          // Update last capture trackers
          this.lastCapturedText = selectedText.trim();
          this.lastCapturedAt = now;

          this.showNotification('Note saved!');
          if (this.mainWindow) {
            this.mainWindow.webContents.send('reload-notes');
          }
        } else {
          logger.warn('No text was captured or clipboard was empty');
        }
        
        clipboard.writeText(originalClipboard);
        
      } catch (copyError) {
        logger.error('Failed to copy text', copyError);
        dialog.showErrorBox('Error', 'Failed to copy selected text. Make sure the app has Accessibility permissions.');
        clipboard.writeText(originalClipboard);
      }
      
    } catch (error) {
      logger.error('Failed to capture selection', error);
    }
  }

  /**
   * Get source information - delegated to PlatformOperations for security
   * @deprecated Use platformOps.getActiveWindowInfo() directly
   */
  async getSourceInfo() {
    return await platformOps.getActiveWindowInfo();
  }

  showNotification(message) {
    this.trayManager.showNotification(message);
  }

  createTray() {
    // Use TrayManager for tray creation and management
    this.tray = this.trayManager.create({
      onOpenNotes: () => this.createMainWindow(),
      onTestCapture: () => this.testNoteCapture(),
      onCheckUpdates: () => this.autoUpdater.checkForUpdates(),
      onShowAbout: () => this.trayManager.showAboutDialog(),
      onShowDoubleKeyDebug: () => this.showDoubleKeyDebugInfo(),
      onQuit: () => app.quit()
    });
  }

  /**
   * Update tray menu to reflect double key state
   */
  updateTrayMenu() {
    this.trayManager.updateDoubleKeyState(
      this.isDoubleKeyEnabled,
      this.shortcutName,
      {
        onOpenNotes: () => this.createMainWindow(),
        onTestCapture: () => this.testNoteCapture(),
        onCheckUpdates: () => this.autoUpdater.checkForUpdates(),
        onShowAbout: () => this.trayManager.showAboutDialog(),
        onShowDoubleKeyDebug: () => this.showDoubleKeyDebugInfo(),
        onQuit: () => app.quit()
      }
    );
  }

  async testNoteCapture() {
    console.log('Manual test triggered');
    
    if (!this.isDbInitialized) {
      console.log('Database not initialized, cannot create test note');
      this.showNotification('Database not initialized');
      return;
    }
    
    const testNote = {
      content: `Test note created at ${new Date().toLocaleTimeString()}`,
      source: 'Manual Test',
      timestamp: new Date().toISOString()
    };
    
    try {
      await db.addNote(testNote);
      console.log('Test note saved successfully');
      this.showNotification('Test note saved!');
    } catch (error) {
      console.error('Failed to save test note:', error);
    }
  }

  showDoubleKeyDebugInfo() {
    const debugInfo = {
      isDoubleKeyEnabled: this.isDoubleKeyEnabled,
      uiohookStarted: this.uiohookStarted,
      targetKeyCode: this.targetKeyCode,
      shortcutName: this.shortcutName,
      currentShortcut: this.currentShortcut,
      lastKeyPressTime: this.lastKeyPressTime,
      timeSinceLastPress: this.lastKeyPressTime ? Date.now() - this.lastKeyPressTime : 'N/A',
      onReset: () => {
        this.lastKeyPressTime = 0;
      }
    };

    this.trayManager.showDoubleKeyDebugInfo(debugInfo);
  }

  createMainWindow(openSearch = false) {
    if (this.mainWindow) {
      this.mainWindow.webContents.send('reload-notes');
      this.mainWindow.focus();
      return;
    }

    const iconName = 'app-logo.png';
    const windowIcon = app.isPackaged
      ? path.join(process.resourcesPath, 'assets', iconName)
      : path.join(__dirname, '../assets', iconName);

    this.mainWindow = new BrowserWindow({
      width: 1200,
      height: 800,
      minWidth: 900,
      minHeight: 600,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: path.join(__dirname, '../dist/preload.bundle.js')
      },
      icon: windowIcon,
      show: false,
      titleBarStyle: 'hiddenInset', // Hide native controls since we have custom ones
      frame: false // Remove the frame entirely for custom controls
    });

    this.mainWindow.once('ready-to-show', () => {
      this.mainWindow.show();
      this.mainWindow.focus();
    });

    // Notify managers of window creation
    this.autoUpdater.setMainWindow(this.mainWindow);
    this.ipcHandlers.setWindows({ mainWindow: this.mainWindow, settingsWindow: this.settingsWindow });

    // Choose which UI version to load based on environment variable or setting
    const useShadcnUI = process.env.USE_SHADCN_UI === 'true' || this.settings.getSetting('useShadcnUI', false);
    const htmlFile = useShadcnUI ? 'index-shadcn.html' : 'index.html';
    
    this.mainWindow.loadFile(path.join(__dirname, 'renderer/index.html'));

    // Open external links in default browser, not inside the app
    this.mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        shell.openExternal(url);
        return { action: 'deny' };
      }
      return { action: 'allow' };
    });
    this.mainWindow.webContents.on('will-navigate', (event, url) => {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        event.preventDefault();
        shell.openExternal(url);
      }
    });

    if (openSearch) {
      this.mainWindow.webContents.once('did-finish-load', () => {
        this.mainWindow.webContents.send('focus-search');
      });
    }

    this.mainWindow.webContents.on('did-finish-load', () => {
      const currentSettings = this.settings.getSettings();
      this.mainWindow.webContents.send('theme-changed', currentSettings.theme);
    });

    this.mainWindow.on('closed', () => {
      this.mainWindow = null;
    });
  }

  createSettingsWindow() {
    if (this.settingsWindow) {
      this.settingsWindow.focus();
      return;
    }

    this.settingsWindow = new BrowserWindow({
      width: 600,
      height: 700,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: path.join(__dirname, '../dist/preload.bundle.js')
      },
      title: 'Settings - notes.one',
      resizable: false,
      minimizable: false,
      maximizable: false,
      show: false,
      modal: true,
      parent: this.mainWindow,
      titleBarStyle: 'hiddenInset'
    });

    this.settingsWindow.once('ready-to-show', () => {
      this.settingsWindow.show();
      this.settingsWindow.focus();
    });

    this.settingsWindow.loadFile(path.join(__dirname, 'renderer/settings.html'));

    this.settingsWindow.on('closed', () => {
      this.settingsWindow = null;
    });
  }

  cleanup() {
    if (this.actualRegisteredKey) {
      globalShortcut.unregister(this.actualRegisteredKey);
      logger.info('Cleanup: Unregistered shortcut', { shortcut: this.actualRegisteredKey });
    }
    this.stopUiohookMonitoring();

    // Cleanup managers
    this.autoUpdater.cleanup();
    this.trayManager.cleanup();
    this.ipcHandlers.cleanup();

    if (db) {
      db.close();
    }
  }
}

const notesApp = new NotesApp();

// Single instance lock - prevent multiple instances of the app
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  logger.info('Another instance is already running. Quitting this instance.');
  app.quit();
} else {
  app.on('second-instance', (event, commandLine, workingDirectory) => {
    // Someone tried to run a second instance, focus our window if it exists
    logger.info('Second instance attempted to start. Focusing main window.');
    if (notesApp.mainWindow) {
      if (notesApp.mainWindow.isMinimized()) {
        notesApp.mainWindow.restore();
      }
      notesApp.mainWindow.focus();
      notesApp.mainWindow.show();
    }
  });
}

app.whenReady().then(() => {
  // Set Dock icon to app logo on macOS (dev and packaged)
  try {
    if (process.platform === 'darwin' && app.dock) {
      const iconCandidates = [
        app.isPackaged
          ? path.join(process.resourcesPath, 'assets', 'icon.icns')
          : path.join(__dirname, '../assets', 'icon.icns'),
        app.isPackaged
          ? path.join(process.resourcesPath, 'assets', 'app-logo.png')
          : path.join(__dirname, '../assets', 'app-logo.png')
      ];
      const { nativeImage } = require('electron');
      for (const candidate of iconCandidates) {
        const img = nativeImage.createFromPath(candidate);
        if (img && !img.isEmpty()) {
          app.dock.setIcon(img);
          break;
        }
      }
    }
  } catch {} // Ignore errors if dock is not available or icon path is invalid
  // When running packaged with LSUIElement, Dock is hidden by the system.
  // In dev, still hide Dock immediately to avoid showing Electron icon.
  if (!app.isPackaged && process.platform === 'darwin' && app.dock) {
    try { app.dock.hide(); } catch {} // Ignore errors if dock is not available
  }
  notesApp.initialize();
});

app.on('window-all-closed', (e) => {
  e.preventDefault();
});

app.on('before-quit', () => {
  notesApp.cleanup();
});

module.exports = NotesApp;