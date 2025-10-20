const { app, Tray, Menu, dialog, nativeImage } = require('electron');
const path = require('path');
const logger = require('./logger');

/**
 * Tray Manager
 * Handles system tray icon and menu
 */
class TrayManager {
  constructor() {
    this.tray = null;
    this.isDoubleKeyEnabled = false;
    this.shortcutName = null;
  }

  /**
   * Create and configure the system tray
   * @param {Object} callbacks - Callback functions for menu actions
   */
  create(callbacks) {
    const {
      onOpenNotes,
      onTestCapture,
      onCheckUpdates,
      onShowAbout,
      onShowDoubleKeyDebug,
      onQuit
    } = callbacks;

    const iconName = 'tray-icon.png';
    const iconPath = app.isPackaged
      ? path.join(process.resourcesPath, 'assets', iconName)
      : path.join(__dirname, '../assets', iconName);

    try {
      this.tray = new Tray(iconPath);
      logger.info('Tray icon loaded from:', iconPath);
    } catch (error) {
      logger.error('Error creating tray icon:', error);
      // Fallback to a simple text-based tray icon if image fails
      this.tray = new Tray(nativeImage.createEmpty());
      this.tray.setTitle('N');
    }

    this.updateMenu(callbacks);
    this.tray.setToolTip('notes.one - Background note capture');

    return this.tray;
  }

  /**
   * Update the tray menu
   * @param {Object} callbacks - Callback functions for menu actions
   */
  updateMenu(callbacks) {
    if (!this.tray) return;

    const {
      onOpenNotes,
      onTestCapture,
      onCheckUpdates,
      onShowAbout,
      onShowDoubleKeyDebug,
      onQuit
    } = callbacks;

    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Open Notes',
        click: onOpenNotes
      },
      { type: 'separator' },
      {
        label: 'Test Note Capture',
        click: onTestCapture
      },
      ...(this.isDoubleKeyEnabled ? [{
        label: `Debug Double Key (${this.shortcutName})`,
        click: onShowDoubleKeyDebug
      }] : []),
      { type: 'separator' },
      {
        label: 'Check for Updates',
        click: onCheckUpdates
      },
      {
        label: 'About notes.one',
        click: onShowAbout
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: onQuit
      }
    ]);

    this.tray.setContextMenu(contextMenu);
  }

  /**
   * Update double key debug menu state
   * @param {boolean} enabled - Whether double key is enabled
   * @param {string} shortcutName - Name of the shortcut
   * @param {Object} callbacks - Callback functions for menu actions
   */
  updateDoubleKeyState(enabled, shortcutName, callbacks) {
    this.isDoubleKeyEnabled = enabled;
    this.shortcutName = shortcutName;
    this.updateMenu(callbacks);
  }

  /**
   * Display a notification balloon
   * @param {string} message - Message to display
   */
  showNotification(message) {
    if (this.tray) {
      this.tray.displayBalloon({
        title: 'notes.one',
        content: message
      });
    }
  }

  /**
   * Show about dialog
   */
  showAboutDialog() {
    const packageJson = require('../package.json');
    const version = packageJson.version;
    const appName = packageJson.name;

    const iconName = 'app-logo.png';
    const iconPath = app.isPackaged
      ? path.join(process.resourcesPath, 'assets', iconName)
      : path.join(__dirname, '../assets', iconName);

    dialog.showMessageBox({
      type: 'info',
      title: 'About notes.one',
      message: `${appName}`,
      detail: `Version: ${version}\n\nLightweight background note capture for macOS.\n\nCapture selected text from any application using global shortcuts.`,
      buttons: ['OK'],
      defaultId: 0,
      icon: iconPath
    });
  }

  /**
   * Show double key debug information
   * @param {Object} debugInfo - Debug information object
   */
  showDoubleKeyDebugInfo(debugInfo) {
    dialog.showMessageBox({
      type: 'info',
      title: 'Double Key Debug Info',
      message: `Double Key Shortcut Status`,
      detail: `Shortcut: ${debugInfo.shortcutName} (${debugInfo.currentShortcut})\n` +
              `Target Key Code: ${debugInfo.targetKeyCode}\n` +
              `Double Key Enabled: ${debugInfo.isDoubleKeyEnabled}\n` +
              `uIOhook Started: ${debugInfo.uiohookStarted}\n` +
              `Last Key Press: ${debugInfo.lastKeyPressTime || 'None'}\n` +
              `Time Since Last Press: ${debugInfo.timeSinceLastPress}ms\n\n` +
              `Try pressing ${debugInfo.shortcutName} twice quickly to test.`,
      buttons: ['OK', 'Reset Timer'],
      defaultId: 0
    }).then((result) => {
      if (result.response === 1 && debugInfo.onReset) {
        // Reset timer
        debugInfo.onReset();
        logger.info('Double key timer reset by user');
      }
    });
  }

  /**
   * Cleanup tray resources
   */
  cleanup() {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}

module.exports = TrayManager;
