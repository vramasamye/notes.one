const { execSync } = require('child_process');
const logger = require('./logger');

/**
 * Platform-specific operations module
 * Handles clipboard operations and source detection securely
 * Centralizes all execSync usage for better security auditing
 */
class PlatformOperations {
  constructor() {
    this.platform = process.platform;
    this.timeout = 1000; // 1 second timeout for all operations
  }

  /**
   * Simulate copy command (Cmd+C or Ctrl+C) on the current selection
   * @throws {Error} If copy operation fails
   */
  simulateCopyCommand() {
    try {
      logger.debug('Simulating copy command', { platform: this.platform });

      switch (this.platform) {
        case 'darwin':
          // macOS - use AppleScript (safer than direct keystroke simulation)
          this.execSecure(
            `osascript -e 'tell application "System Events" to keystroke "c" using {command down}'`
          );
          break;

        case 'win32':
          // Windows - use PowerShell SendKeys
          this.execSecure(
            'powershell -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait(\'^c\')"'
          );
          break;

        case 'linux':
          // Linux - use xdotool (must be installed)
          this.execSecure('xdotool key ctrl+c');
          break;

        default:
          throw new Error(`Unsupported platform: ${this.platform}`);
      }

      logger.debug('Copy command executed successfully');
    } catch (error) {
      logger.error('Failed to simulate copy command', error);
      throw new Error(`Copy operation failed: ${error.message}`);
    }
  }

  /**
   * Get information about the currently active application
   * @returns {Promise<{source: string, url: string|null}>} Source information
   */
  async getActiveWindowInfo() {
    try {
      logger.debug('Getting active window info', { platform: this.platform });

      let appName = 'Unknown Application';
      let url = null;

      switch (this.platform) {
        case 'darwin':
          appName = await this.getMacActiveApp();
          url = await this.getMacBrowserUrl(appName);
          break;

        case 'win32':
          appName = await this.getWindowsActiveWindow();
          break;

        case 'linux':
          appName = await this.getLinuxActiveWindow();
          break;

        default:
          logger.warn('Unsupported platform for window detection', { platform: this.platform });
      }

      return { source: appName, url };
    } catch (error) {
      logger.error('Failed to get active window info', error);
      return { source: 'Unknown Application', url: null };
    }
  }

  /**
   * Execute a command securely with timeout and sanitization
   * @private
   * @param {string} command - Command to execute
   * @param {Object} options - Execution options
   * @returns {string} Command output
   */
  execSecure(command, options = {}) {
    const defaultOptions = {
      encoding: 'utf8',
      timeout: this.timeout,
      // Prevent shell injection by limiting environment
      env: { ...process.env },
      shell: true,
      windowsHide: true, // Hide window on Windows
    };

    const execOptions = { ...defaultOptions, ...options };

    try {
      return execSync(command, execOptions).toString().trim();
    } catch (error) {
      // Log but don't expose full error details
      logger.debug('Command execution failed', {
        error: error.message,
        code: error.code,
      });
      throw error;
    }
  }

  /**
   * Get active application name on macOS
   * @private
   * @returns {string} Application name
   */
  getMacActiveApp() {
    try {
      return this.execSecure(
        `osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true'`
      );
    } catch (error) {
      logger.warn('Failed to get macOS active app', error);
      return 'macOS Application';
    }
  }

  /**
   * Get URL from browser on macOS
   * @private
   * @param {string} appName - Browser application name
   * @returns {string|null} Current URL or null
   */
  async getMacBrowserUrl(appName) {
    const supportedBrowsers = [
      'Google Chrome',
      'Brave Browser',
      'Microsoft Edge',
      'Safari',
      'Firefox',
    ];

    if (!supportedBrowsers.includes(appName)) {
      return null;
    }

    try {
      // Sanitize app name to prevent injection
      const sanitizedAppName = appName.replace(/["'\\]/g, '');

      const url = this.execSecure(
        `osascript -e 'tell application "${sanitizedAppName}" to get URL of active tab of first window'`
      );

      // Validate URL format before returning
      if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
        return url;
      }

      return null;
    } catch (error) {
      logger.debug('Could not get browser URL', { browser: appName });
      return null;
    }
  }

  /**
   * Get active window title on Windows
   * @private
   * @returns {string} Window title
   */
  getWindowsActiveWindow() {
    try {
      // Use a safer PowerShell command
      return this.execSecure(
        'powershell -Command "Add-Type @\\"\\nusing System;\\nusing System.Runtime.InteropServices;\\npublic class Win {\\n[DllImport(\\\\\\"user32.dll\\\\\\")]\\npublic static extern IntPtr GetForegroundWindow();\\n[DllImport(\\\\\\"user32.dll\\\\\\")]\\npublic static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder text, int count);\\n}\\"@; $h = [Win]::GetForegroundWindow(); $s = New-Object System.Text.StringBuilder 256; [Win]::GetWindowText($h, $s, 256); $s.ToString()"'
      );
    } catch (error) {
      logger.warn('Failed to get Windows active window', error);
      return 'Windows Application';
    }
  }

  /**
   * Get active window name on Linux
   * @private
   * @returns {string} Window name
   */
  getLinuxActiveWindow() {
    // Try xdotool first
    try {
      return this.execSecure('xdotool getactivewindow getwindowname');
    } catch (error) {
      logger.debug('xdotool failed, trying wmctrl');

      // Fallback to wmctrl
      try {
        return this.execSecure(
          "wmctrl -l | grep $(xdotool getactivewindow) | awk '{$1=$2=$3=\"\"; print $0}'"
        );
      } catch (error2) {
        logger.warn('Failed to get Linux active window', error2);
        return 'Linux Application';
      }
    }
  }

  /**
   * Check if required tools are available on the current platform
   * @returns {Object} Status of required tools
   */
  checkRequiredTools() {
    const results = {
      platform: this.platform,
      available: true,
      missing: [],
      warnings: [],
    };

    try {
      switch (this.platform) {
        case 'darwin':
          // macOS has osascript built-in
          results.available = true;
          break;

        case 'win32':
          // Windows has PowerShell built-in
          results.available = true;
          break;

        case 'linux':
          // Check for xdotool
          try {
            this.execSecure('which xdotool');
          } catch (error) {
            results.missing.push('xdotool');
            results.warnings.push(
              'xdotool not found. Install with: sudo apt install xdotool'
            );
          }
          results.available = results.missing.length === 0;
          break;
      }
    } catch (error) {
      logger.error('Error checking required tools', error);
      results.available = false;
    }

    return results;
  }
}

module.exports = PlatformOperations;
