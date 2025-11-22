// Use secure electronAPI provided by preload script instead of direct require
const { database, window: windowAPI, settings: settingsAPI, getAssetsPath, on, send } = window.electronAPI;
const VirtualScroller = require('./virtual-scroller');
const FocusTrap = require('./focus-trap');
const DetailPane = require('./detail-pane');

class NotesRenderer {
  constructor() {
    this.currentFilter = 'all';
    this.currentSearch = '';
    this.allNotes = [];
    this.filteredNotes = [];
    this.isLoading = false;
    this.customTitles = {};
    this.globalHideSensitive = this.loadGlobalHideState(); // Load from localStorage
    this.allTags = [];
    this.virtualScroller = null;
    this.activeFocusTrap = null;
    this.detailPane = null; // Will be initialized after DOM is ready

    this.initialize();
  }
  
  async initialize() {
    // Make instance globally available for error handling
    window.notesRenderer = this;

    await this.initializeElements();
    this.attachEventListeners();

    // Initialize detail pane
    this.detailPane = new DetailPane(this);

    // Load and apply saved theme
    try {
      const settings = await settingsAPI.get();
      if (settings && settings.theme) {
        this.applyTheme(settings.theme);
      }
    } catch (error) {
      console.error('Failed to load theme:', error);
    }

    this.loadNotes();
    this.loadTags();
    this.updateFilterCounts();
  }

  async initializeElements() {
    // Fix logo path for packaged app
    const logoImg = document.querySelector('.app-logo');
    if (logoImg) {
      try {
        const assetsPath = await getAssetsPath();
        logoImg.src = `file://${assetsPath}/logo.svg`;
      } catch (error) {
        console.error('Failed to get assets path, falling back to relative path:', error);
        // Fallback to relative path
        logoImg.src = '../assets/logo.svg';
      }
    }
    
    // Header elements
    this.searchInput = document.getElementById('searchInput');
    this.clearSearchBtn = document.getElementById('clearSearch');
    this.createNoteBtn = document.getElementById('createNoteBtn');
    this.settingsBtn = document.getElementById('settingsBtn');
    this.darkModeToggle = document.getElementById('darkModeToggle');
    this.sidebarToggle = document.getElementById('sidebarToggle');
    this.globalHideBtn = document.getElementById('globalHideBtn');
    this.shortcutHint = document.getElementById('shortcutHint');
    this.shortcutCurrent = document.getElementById('shortcutCurrent');
    
    // Content header elements (removed in spacious design)
    this.contentTitle = null;
    this.contentCount = null;
    this.exportBtn = null;
    this.viewModeBtn = null;
    
    // Main content elements
    this.notesList = document.getElementById('notesList');
    this.loadingState = document.getElementById('loadingState');
    this.emptyState = document.getElementById('emptyState');
    this.dateBadge = document.getElementById('dateBadge');
    
    // Sidebar elements
    this.sidebar = document.querySelector('.macos-sidebar');
    this.filterItems = document.querySelectorAll('.macos-filter-item');
    this.allNotesCount = document.getElementById('allNotesCount');
    this.todayCount = document.getElementById('todayCount');
    this.last7DaysCount = document.getElementById('last7DaysCount');
    this.last30DaysCount = document.getElementById('last30DaysCount');
    this.tagList = document.getElementById('tagList');
    
    // Update global hide button state
    if (this.globalHideBtn) {
      const svgElement = this.globalHideBtn.querySelector('svg');
      if (svgElement && this.globalHideSensitive) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', '1');
        line.setAttribute('y1', '1');
        line.setAttribute('x2', '23');
        line.setAttribute('y2', '23');
        svgElement.appendChild(line);
        this.globalHideBtn.title = 'Show all sensitive notes';
      }
    }
    
    // Settings panel elements
    this.settingsOverlay = document.getElementById('settingsOverlay');
    this.settingsClose = document.getElementById('settingsClose');
    this.inShortcut = document.getElementById('inShortcut');
    this.inTestShortcut = document.getElementById('inTestShortcut');
    this.inShortcutStatus = document.getElementById('inShortcutStatus');
    this.inOpenAccess = document.getElementById('inOpenAccess');
    this.inAccessStatus = document.getElementById('inAccessStatus');
    this.inSave = document.getElementById('inSave');
    this.inCancel = document.getElementById('inCancel');
    this.inVersionHistory = document.getElementById('inVersionHistory');
    this.currentSettings = {};
    this.originalSettings = {};

    // Tag management elements
    this.tagManagementList = document.getElementById('tagManagementList');
    this.newTagName = document.getElementById('newTagName');
    this.newTagColor = document.getElementById('newTagColor');
    this.addTagBtn = document.getElementById('addTagBtn');
  }

  attachEventListeners() {
    // Search functionality
    this.searchInput.addEventListener('input', this.debounce(this.handleSearch.bind(this), 150));
    this.clearSearchBtn.addEventListener('click', this.clearSearch.bind(this));

    // Create note button
    if (this.createNoteBtn) {
      this.createNoteBtn.addEventListener('click', () => this.showCreateNoteModal());
    }

    // Settings button (open in-app panel)
    this.settingsBtn.addEventListener('click', () => this.showSettingsPanel());

    // Dark mode toggle
    if (this.darkModeToggle) {
      this.darkModeToggle.addEventListener('click', () => this.toggleDarkMode());
    }

    // Sidebar toggle
    this.sidebarToggle.addEventListener('click', this.toggleSidebar.bind(this));
    
    // Filter items
    this.filterItems.forEach(item => {
      item.addEventListener('click', (e) => {
        const filter = item.dataset.filter;
        this.setActiveFilter(filter);
      });
    });
    
    // Global hide/show button
    if (this.globalHideBtn) {
      this.globalHideBtn.addEventListener('click', () => this.toggleAllSensitiveNotes());
    }
    
    // Enhanced keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.clearSearch();
        this.closeNoteModal();
      }
      
      // Focus search with Cmd/Ctrl + F
      if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
        e.preventDefault();
        this.searchInput.focus();
        this.searchInput.select();
      }
      
      // Clear search with Cmd/Ctrl + K
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        this.clearSearch();
      }
      
      // Toggle sidebar with Cmd/Ctrl + B
      if ((e.metaKey || e.ctrlKey) && e.key === 'b') {
        e.preventDefault();
        this.toggleSidebar();
      }
    });

    // Window control listeners
    const closeBtn = document.querySelector('.traffic-light.close');
    const minimizeBtn = document.querySelector('.traffic-light.minimize');
    const maximizeBtn = document.querySelector('.traffic-light.maximize');
    
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        windowAPI.close();
      });
    }
    
    if (minimizeBtn) {
      minimizeBtn.addEventListener('click', () => {
        windowAPI.minimize();
      });
    }
    
    if (maximizeBtn) {
      maximizeBtn.addEventListener('click', () => {
        windowAPI.maximize();
      });
    }

    // IPC event listeners
    on.focusSearch(() => {
      this.searchInput.focus();
    });

    on.reloadNotes(() => {
      this.loadNotes();
    });

    on.themeChanged((event, theme) => {
      this.applyTheme(theme);
    });

    // Update shortcut hint when settings change
    on.settingsChanged((event, settings) => {
      if (settings && settings.globalShortcut) {
        this.updateShortcutHint(settings.globalShortcut);
      }
    });

    // Use throttled scroll handler for better performance
    this.notesList.addEventListener('scroll', this.throttle(this.handleScroll.bind(this), 16));
    
    // Close modal when clicking outside
    document.addEventListener('click', (e) => {
      if (e.target.classList.contains('modal-overlay')) {
        this.closeNoteModal();
      }
    });

    // Content header listeners (removed in spacious design)
    // Export and view mode buttons removed for cleaner interface

    // In-app settings listeners
    if (this.settingsOverlay) {
      this.settingsClose.addEventListener('click', () => this.hideSettingsPanel());
      this.inCancel.addEventListener('click', () => this.hideSettingsPanel());
      this.inSave.addEventListener('click', () => this.savePanelSettings());
      this.inTestShortcut.addEventListener('click', () => this.testPanelShortcut());
      this.inShortcut.addEventListener('change', () => this.onPanelChanged());
      this.inOpenAccess.addEventListener('click', async () => {
        await settingsAPI.openAccessibilitySettings();
      });

      // Tag management listeners
      if (this.addTagBtn) {
        this.addTagBtn.addEventListener('click', () => this.handleAddTag());
      }
      if (this.newTagName) {
        this.newTagName.addEventListener('keypress', (e) => {
          if (e.key === 'Enter') {
            this.handleAddTag();
          }
        });
      }
    }
  }

  debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func.apply(this, args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  }

  // Add throttle for scroll events
  throttle(func, limit) {
    let inThrottle;
    return function(...args) {
      if (!inThrottle) {
        func.apply(this, args);
        inThrottle = true;
        setTimeout(() => inThrottle = false, limit);
      }
    };
  }

  async loadNotes() {
    if (this.isLoading) return;

    this.isLoading = true;
    this.showLoading();

    try {
      console.log('Loading notes from database...');
      // Optimize initial load: Load only 100 notes initially instead of 1000
      // Virtual scroller will load more as user scrolls
      const result = await database.getNotes( 100, 0);
      console.log('Database result:', result);
      
      this.allNotes = result.notes || [];
      console.log(`Loaded ${this.allNotes.length} notes`);
      
      // Load custom titles with better error handling
      try {
        const storedTitles = localStorage.getItem('customNoteTitles');
        this.customTitles = storedTitles ? JSON.parse(storedTitles) : {};
        // Clean up old titles to prevent memory leak (keep only last 1000)
        this.cleanupCustomTitles();
      } catch (error) {
        console.warn('Failed to load custom titles:', error);
        this.customTitles = {};
        // Clear corrupted data
        localStorage.removeItem('customNoteTitles');
      }
      
      // Initialize shortcut hint from current settings
      try {
        const currentSettings = await settingsAPI.get();
        this.updateShortcutHint(currentSettings?.globalShortcut || 'CommandOrControl+Shift+C');
      } catch (error) {
        console.warn('Failed to load settings:', error);
        this.updateShortcutHint('CommandOrControl+Shift+C');
      }
      
      this.applyCurrentFilter();
      this.updateFilterCounts();
    } catch (error) {
      console.error('Error loading notes:', error);
      this.showError('Failed to load notes. Please try refreshing the application.');
    } finally {
      this.isLoading = false;
    }
  }

  loadGlobalHideState() {
    try {
      const stored = localStorage.getItem('globalHideSensitive');
      return stored !== null ? stored === 'true' : true; // Default to true
    } catch (error) {
      console.warn('Failed to load global hide state:', error);
      return true;
    }
  }

  saveGlobalHideState(state) {
    try {
      localStorage.setItem('globalHideSensitive', String(state));
    } catch (error) {
      console.warn('Failed to save global hide state:', error);
    }
  }

  cleanupCustomTitles() {
    const MAX_CUSTOM_TITLES = 1000;
    const titleKeys = Object.keys(this.customTitles);

    if (titleKeys.length > MAX_CUSTOM_TITLES) {
      // Get all note IDs currently in the database
      const currentNoteIds = new Set(this.allNotes.map(note => String(note.id)));

      // Remove titles for notes that no longer exist
      const cleanedTitles = {};
      let count = 0;

      for (const noteId of titleKeys) {
        if (currentNoteIds.has(noteId) && count < MAX_CUSTOM_TITLES) {
          cleanedTitles[noteId] = this.customTitles[noteId];
          count++;
        }
      }

      this.customTitles = cleanedTitles;
      localStorage.setItem('customNoteTitles', JSON.stringify(this.customTitles));
      console.log(`Cleaned up custom titles: ${titleKeys.length} -> ${count}`);
    }
  }

  updateFilterCounts() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const last7Days = new Date(today);
    last7Days.setDate(last7Days.getDate() - 7);
    const last30Days = new Date(today);
    last30Days.setDate(last30Days.getDate() - 30);

    let todayCount = 0;
    let yesterdayCount = 0;
    let last7DaysCount = 0;
    let last30DaysCount = 0;

    this.allNotes.forEach(note => {
      const noteDate = new Date(note.timestamp);
      const noteDateOnly = new Date(noteDate.getFullYear(), noteDate.getMonth(), noteDate.getDate());

      if (noteDateOnly.getTime() === today.getTime()) {
        todayCount++;
      } else if (noteDateOnly.getTime() === yesterday.getTime()) {
        yesterdayCount++;
      }

      if (noteDate >= last7Days) {
        last7DaysCount++;
      }

      if (noteDate >= last30Days) {
        last30DaysCount++;
      }
    });

    // Update counts in UI
    if (this.allNotesCount) this.allNotesCount.textContent = String(this.allNotes.length);
    if (this.todayCount) this.todayCount.textContent = String(todayCount);
    if (this.last7DaysCount) this.last7DaysCount.textContent = String(last7DaysCount);
    if (this.last30DaysCount) this.last30DaysCount.textContent = String(last30DaysCount);

    // Update tag counts
    const tagCounts = {};
    this.allNotes.forEach(note => {
      if (note.tags) {
        const tags = note.tags.split(',').map(t => t.trim()).filter(t => t);
        tags.forEach(tag => {
          tagCounts[tag] = (tagCounts[tag] || 0) + 1;
        });
      }
    });

    // Update tag badge counts in sidebar
    this.allTags.forEach(tagObj => {
      const count = tagCounts[tagObj.name] || 0;
      const badgeElement = this.tagList.querySelector(`[data-tag="${tagObj.name}"]`);
      if (badgeElement) {
        badgeElement.textContent = String(count);
      }
    });
  }

  setActiveFilter(filter) {
    // Update active state
    this.filterItems.forEach(item => {
      item.classList.toggle('active', item.dataset.filter === filter);
    });
    
    this.currentFilter = filter;
    this.applyCurrentFilter();
  }

  updateContentTitle(filter) {
    // Content title removed - this method is no longer needed
    // but keeping for compatibility
  }

  async exportNotes() {
    try {
      const format = 'json'; // Could be made configurable
      const data = await database.exportNotes( format);
      
      // Create and download file
      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `notes-export-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      
      this.showNotification('Notes exported successfully!');
    } catch (error) {
      console.error('Export failed:', error);
      this.showNotification('Export failed. Please try again.');
    }
  }

  toggleViewMode() {
    // Placeholder for view mode toggle (list/grid/compact)
    console.log('View mode toggle - to be implemented');
  }

  showNotification(message) {
    // Create a modern toast notification
    const toast = document.createElement('div');
    toast.className = 'toast-notification';
    toast.textContent = message;
    toast.style.cssText = `
      position: fixed;
      top: 100px;
      right: 32px;
      background: var(--glass-bg);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      border: 1px solid var(--border-light);
      border-radius: 12px;
      padding: 12px 20px;
      color: var(--text-primary);
      font-size: 14px;
      font-weight: 500;
      box-shadow: var(--shadow-lg);
      z-index: 10000;
      transform: translateX(100%);
      transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
    `;
    
    document.body.appendChild(toast);
    
    // Animate in
    setTimeout(() => {
      toast.style.transform = 'translateX(0)';
    }, 10);
    
    // Animate out and remove
    setTimeout(() => {
      toast.style.transform = 'translateX(100%)';
      setTimeout(() => {
        if (toast.parentNode) {
          toast.parentNode.removeChild(toast);
        }
      }, 300);
    }, 3000);
  }

  

  applyCurrentFilter() {
    let filtered = this.allNotes;

    // Apply search filter first
    if (this.currentSearch) {
      const searchLower = this.currentSearch.toLowerCase();
      filtered = filtered.filter(note =>
        note.content.toLowerCase().includes(searchLower) ||
        (note.source && note.source.toLowerCase().includes(searchLower))
      );
    }

    // Apply date/tag filter
    if (!this.currentSearch) { // Only apply filter if not searching
      // Check if current filter is a tag
      const isTagFilter = this.allTags && this.allTags.some(tag => tag.name === this.currentFilter);

      if (isTagFilter) {
        filtered = this.filterNotesByTag(filtered, this.currentFilter);
      } else {
        filtered = this.filterNotesByDate(filtered, this.currentFilter);
      }
    }

    this.filteredNotes = filtered;
    this.renderNotes();
  }

  filterNotesByTag(notes, tagName) {
    return notes.filter(note => {
      if (!note.tags) return false;
      const noteTags = note.tags.split(',').map(t => t.trim());
      return noteTags.includes(tagName);
    });
  }

  filterNotesByDate(notes, filter) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const last7Days = new Date(today);
    last7Days.setDate(last7Days.getDate() - 7);
    const last30Days = new Date(today);
    last30Days.setDate(last30Days.getDate() - 30);

    return notes.filter(note => {
      const noteDate = new Date(note.timestamp);
      const noteDateOnly = new Date(noteDate.getFullYear(), noteDate.getMonth(), noteDate.getDate());

      switch (filter) {
        case 'all':
          return true;
        case 'today':
          return noteDateOnly.getTime() === today.getTime();
        case 'last7days':
          return noteDate >= last7Days;
        case 'last30days':
          return noteDate >= last30Days;
        default:
          return true;
      }
    });
  }

  handleScroll() {
    // Infinite load
    if (this.notesList.scrollTop + this.notesList.clientHeight >= this.notesList.scrollHeight - 200) {
      this.loadMoreNotes();
    }

    // Update floating date badge
    this.updateDateBadgeOnScroll();
  }

  updateDateBadgeOnScroll() {
    if (!this.dateBadge) return;

    const headers = this.notesList.querySelectorAll('.note-group-header');
    if (headers.length === 0) {
      this.dateBadge.style.opacity = '0';
      return;
    }

    let current = null;
    const containerTop = this.notesList.getBoundingClientRect().top;

    headers.forEach(h => {
      const rect = h.getBoundingClientRect();
      if (rect.top - containerTop <= 50) {
        current = h.textContent.trim();
      }
    });

    if (current && this.dateBadge.textContent !== current) {
      // Use opacity for smooth transitions instead of display
      this.dateBadge.style.opacity = '1';
      this.dateBadge.textContent = current;
    } else if (!current) {
      this.dateBadge.style.opacity = '0';
    }

    // Keep all inline headers visible - don't hide them
  }

  async loadMoreNotes() {
    if (this.isLoading || this.allNotes.length === 0) return;

    this.isLoading = true;
    const offset = this.allNotes.length;
    try {
      const result = await database.getNotes( 50, offset);
      if (result.notes.length > 0) {
        this.allNotes = this.allNotes.concat(result.notes);
        this.applyCurrentFilter();
      }
    } catch (error) {
      this.isLoading = false;
    }
  }

  async loadTags() {
    try {
      this.allTags = await database.getAllTags();
      // Create a tag color map for easy lookup
      this.tagColors = {};
      this.allTags.forEach(tag => {
        this.tagColors[tag.name] = tag.color || '#6366F1';
      });
      this.renderTags();
    } catch (error) {
      console.error('Error loading tags:', error);
    }
  }

  renderTags() {
    if (!this.tagList) return;
    this.tagList.innerHTML = '';
    this.allTags.forEach(tagObj => {
      const tagElement = document.createElement('div');
      tagElement.className = 'macos-filter-item';
      tagElement.dataset.filter = tagObj.name;
      const tagColor = tagObj.color || '#6366F1';
      tagElement.innerHTML = `
        <div class="filter-content">
          <div class="sidebar-tag-color" style="background-color: ${this.escapeHtml(tagColor)}"></div>
          <span class="filter-label">${this.escapeHtml(tagObj.name)}</span>
        </div>
        <span class="macos-badge" data-tag="${this.escapeHtml(tagObj.name)}">0</span>
      `;
      tagElement.addEventListener('click', () => {
        this.setActiveFilter(tagObj.name);
      });
      this.tagList.appendChild(tagElement);
    });
  }

  renderNotes() {
    console.log(`Rendering notes: ${this.filteredNotes.length} filtered notes`);
    this.hideAllStates();

    if (this.filteredNotes.length === 0) {
      console.log('No filtered notes, showing empty state');
      this.showEmptyState();
      return;
    }

    // Use virtual scrolling for large lists (>100 notes)
    if (this.filteredNotes.length > 100) {
      this.renderNotesVirtual();
    } else {
      this.renderNotesNormal();
    }

    // Refresh badge after render
    this.updateDateBadgeOnScroll();
  }

  renderNotesNormal() {
    // Group notes by date
    const groupedNotes = this.groupNotesByDate(this.filteredNotes);

    // Clear the notes list
    this.notesList.innerHTML = '';

    // Render each group
    for (const group in groupedNotes) {
      const groupContainer = document.createElement('div');
      groupContainer.className = 'note-group';

      const groupHeader = document.createElement('h3');
      groupHeader.className = 'note-group-header';
      groupHeader.textContent = group;
      groupContainer.appendChild(groupHeader);

      groupedNotes[group].forEach((note, index) => {
        const noteElement = this.createNoteElement(note);
        noteElement.style.animationDelay = `${index * 50}ms`;
        groupContainer.appendChild(noteElement);
      });

      this.notesList.appendChild(groupContainer);
    }
  }

  renderNotesVirtual() {
    // Destroy existing virtual scroller if present
    if (this.virtualScroller) {
      this.virtualScroller.destroy();
    }

    // Initialize virtual scroller
    this.virtualScroller = new VirtualScroller({
      container: this.notesList,
      itemHeight: 200, // Approximate note height
      buffer: 5, // Render 5 extra items above/below
      renderItem: (note, index) => {
        const noteElement = this.createNoteElement(note);
        noteElement.style.animationDelay = '0ms'; // Disable staggered animation for virtual scroll
        return noteElement;
      }
    });

    // Set items to render
    this.virtualScroller.setItems(this.filteredNotes);
  }

  groupNotesByDate(notes) {
    const grouped = {};
    notes.forEach(note => {
      const dateString = this.formatDate(new Date(note.timestamp));
      if (!grouped[dateString]) {
        grouped[dateString] = [];
      }
      grouped[dateString].push(note);
    });
    return grouped;
  }

  createNoteElement(note) {
    // PERFORMANCE OPTIMIZATION: Use template cloning instead of innerHTML
    // This is significantly faster for creating many note elements
    const template = document.getElementById('noteTemplate');
    if (!template) {
      console.error('Note template not found!');
      // Fallback to old method if template missing
      return this.createNoteElementFallback(note);
    }

    const noteElement = template.content.cloneNode(true).querySelector('.note-item');
    noteElement.dataset.noteId = note.id;

    const timestamp = new Date(note.timestamp);
    const timeString = this.formatTime(timestamp);

    const customTitle = this.customTitles[String(note.id)];
    const displayTitle = customTitle || this.createNoteTitle(note.content);

    // Handle sensitive notes (convert integer to boolean)
    const isSensitive = !!note.is_sensitive;
    const isLong = note.content.length > 300;

    // Populate template elements using data-note-part attributes
    const titleEl = noteElement.querySelector('[data-note-part="title"]');
    const contentEl = noteElement.querySelector('[data-note-part="content"]');
    const sourceEl = noteElement.querySelector('[data-note-part="source"]');
    const timeEl = noteElement.querySelector('[data-note-part="time"]');
    const tagsEl = noteElement.querySelector('[data-note-part="tags"]');
    const urlEl = noteElement.querySelector('[data-note-part="url"]');
    const expandBtn = noteElement.querySelector('[data-note-part="expand-btn"]');
    const toggleSensitiveBtn = noteElement.querySelector('[data-note-part="toggle-sensitive"]');
    const historyBtn = noteElement.querySelector('[data-note-part="history"]');

    // Set title
    titleEl.textContent = displayTitle;

    // Set content
    if (isSensitive && this.globalHideSensitive) {
      contentEl.innerHTML = '<span class="redacted-content">********</span>';
      contentEl.classList.add('sensitive');
    } else {
      const truncatedContent = isLong ? note.content.substring(0, 300) + '...' : note.content;
      contentEl.innerHTML = this.highlightSearch(truncatedContent);
      if (isLong) {
        contentEl.classList.add('truncated');
      }
    }

    // Set source and time
    sourceEl.textContent = note.source || 'Unknown';
    timeEl.textContent = timeString;
    timeEl.title = timestamp.toLocaleString();

    // Set URL if exists
    if (note.url) {
      urlEl.href = note.url;
      urlEl.title = note.url;
      urlEl.textContent = this.shortenUrl(note.url);
      urlEl.style.display = '';
    }

    // Set tags
    if (note.tags) {
      const tags = note.tags.split(',');
      tagsEl.innerHTML = tags.map(tag => {
        const tagColor = this.tagColors && this.tagColors[tag] ? this.tagColors[tag] : '#6366F1';
        return `<button class="tag-btn" data-tag="${this.escapeHtml(tag)}" style="--tag-color: ${tagColor}">${this.escapeHtml(tag)}</button>`;
      }).join('');
    }

    // Show/hide expand button
    if (isLong && !isSensitive) {
      expandBtn.style.display = '';
    }

    // Update sensitive button
    toggleSensitiveBtn.title = isSensitive ? 'Show note' : 'Hide note';
    if (isSensitive) {
      const svg = toggleSensitiveBtn.querySelector('svg');
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', '1');
      line.setAttribute('y1', '1');
      line.setAttribute('x2', '23');
      line.setAttribute('y2', '23');
      svg.appendChild(line);
    }

    // Show/hide history button
    const enableHistory = (this.currentSettings && this.currentSettings.enableVersionHistory);
    if (enableHistory && historyBtn) {
      historyBtn.style.display = '';
    }

    // Get button references for event listeners
    const editBtn = noteElement.querySelector('[data-note-part="edit"]');
    const copyBtn = noteElement.querySelector('[data-note-part="copy"]');
    const deleteBtn = noteElement.querySelector('[data-note-part="delete"]');

    toggleSensitiveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleSensitiveNote(note.id);
    });

    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.editNote(note);
    });

    if (historyBtn) {
      historyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.showNoteHistory(note);
      });
    }

    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      // For sensitive notes, we might want to confirm before copying
      if (isSensitive) {
        this.showConfirmDialog('Copy Sensitive Note', 'This note is marked as sensitive. Are you sure you want to copy its content?')
          .then(confirmed => {
            if (confirmed) {
              this.copyToClipboard(note.content, copyBtn);
            }
          });
      } else {
        this.copyToClipboard(note.content, copyBtn);
      }
    });

    deleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.deleteNote(note.id);
    });

    if (expandBtn) {
      expandBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleNoteExpansion(noteElement, note, expandBtn);
      });
    }

    // Add click handler to open note in detail pane
    noteElement.addEventListener('click', (e) => {
      // Ignore if clicking on action buttons or expand button
      if (e.target.closest('.note-action-btn') || e.target.closest('.expand-btn')) {
        return;
      }

      if (this.detailPane) {
        this.detailPane.show(note);
      }
    });

    return noteElement;
  }

  createNoteTitle(content) {
    // Extract first line or first 30 characters as title
    const firstLine = content.split('\n')[0];
    const title = firstLine.length > 30 ? firstLine.substring(0, 30) + '...' : firstLine;
    return title;
  }

  toggleNoteExpansion(noteElement, note, button) {
    const contentElement = noteElement.querySelector('.note-content');
    const isExpanded = button.dataset.expanded === 'true';
    
    if (isExpanded) {
      contentElement.innerHTML = this.highlightSearch(note.content.substring(0, 300) + '...');
      contentElement.classList.add('truncated');
      button.textContent = 'Show more';
      button.dataset.expanded = 'false';
    } else {
      contentElement.innerHTML = this.highlightSearch(note.content);
      contentElement.classList.remove('truncated');
      button.textContent = 'Show less';
      button.dataset.expanded = 'true';
    }
  }

  formatTime(date) {
    return date.toLocaleTimeString('en-US', { 
      hour: '2-digit', 
      minute: '2-digit',
      hour12: true 
    });
  }

  formatDate(date) {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    
    if (date.toDateString() === today.toDateString()) {
      return 'Today';
    } else if (date.toDateString() === yesterday.toDateString()) {
      return 'Yesterday';
    } else {
      return date.toLocaleDateString('en-US', { 
        month: 'short', 
        day: 'numeric',
        year: date.getFullYear() !== today.getFullYear() ? 'numeric' : undefined
      });
    }
  }

  highlightSearch(content) {
    if (!this.currentSearch) return this.escapeHtml(content);
    
    const escapedContent = this.escapeHtml(content);
    const searchRegex = new RegExp(`(${this.escapeRegex(this.currentSearch)})`, 'gi');
    return escapedContent.replace(searchRegex, '<span class="search-highlight">$1</span>');
  }

  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  escapeRegex(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  async handleSearch() {
    const query = this.searchInput.value.trim();

    if (query === this.currentSearch) return;

    this.currentSearch = query;
    this.clearSearchBtn.style.display = query ? 'block' : 'none';

    if (query) {
      // Show skeleton loading for better UX
      if (query.length > 2) {
        this.showSkeletonLoading();
      } else {
        this.showLoading();
      }
      
      this.isLoading = true;
      try {
        // Optimize search: Load only 100 results initially
        const result = await database.searchNotes( query, 100, 0);
        this.filteredNotes = result.notes || [];
        this.renderNotes();
        
        // Update search suggestions
        this.updateSearchSuggestions(query);
      } catch (error) {
        console.error('Error searching notes:', error);
        this.showError('Failed to search notes. Please try again.');
      } finally {
        this.isLoading = false;
      }
    } else {
      this.applyCurrentFilter();
    }
  }

  updateSearchSuggestions(query) {
    // Store recent searches for suggestions
    const recentSearches = JSON.parse(localStorage.getItem('recentSearches') || '[]');
    if (query && !recentSearches.includes(query)) {
      recentSearches.unshift(query);
      // Keep only last 10 searches
      if (recentSearches.length > 10) {
        recentSearches.pop();
      }
      localStorage.setItem('recentSearches', JSON.stringify(recentSearches));
    }
  }

  clearSearch() {
    this.searchInput.value = '';
    this.currentSearch = '';
    this.clearSearchBtn.style.display = 'none';
    this.applyCurrentFilter();
    this.searchInput.focus();
  }

  async toggleAllSensitiveNotes() {
    // Toggle the global state
    this.globalHideSensitive = !this.globalHideSensitive;

    // Persist the state
    this.saveGlobalHideState(this.globalHideSensitive);

    // Update the button icon and title
    if (this.globalHideBtn) {
      const svgElement = this.globalHideBtn.querySelector('svg');
      if (svgElement) {
        // Clear the SVG
        svgElement.innerHTML = '';
        
        // Create the base eye icon
        const path1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path1.setAttribute('d', 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z');
        svgElement.appendChild(path1);
        
        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', '12');
        circle.setAttribute('cy', '12');
        circle.setAttribute('r', '3');
        svgElement.appendChild(circle);
        
        // Add the line if hiding (sensitive notes are hidden)
        if (this.globalHideSensitive) {
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('x1', '1');
          line.setAttribute('y1', '1');
          line.setAttribute('x2', '23');
          line.setAttribute('y2', '23');
          svgElement.appendChild(line);
          this.globalHideBtn.title = 'Show all sensitive notes';
        } else {
          this.globalHideBtn.title = 'Hide all sensitive notes';
        }
      }
    }
    
    // Smoothly update all notes instead of re-rendering
    this.updateAllSensitiveNotesDisplay();
  }

  updateAllSensitiveNotesDisplay() {
    // Update all sensitive notes in the DOM with smooth transitions
    const sensitiveNotes = document.querySelectorAll('.note-item');
    
    sensitiveNotes.forEach(noteElement => {
      const noteId = parseInt(noteElement.dataset.noteId);
      const note = this.filteredNotes.find(n => n.id === noteId);
      
      if (note && note.is_sensitive) {
        const contentElement = noteElement.querySelector('.note-content');
        const toggleButton = noteElement.querySelector('.toggle-sensitive');
        
        if (contentElement && toggleButton) {
          if (this.globalHideSensitive) {
            // Hide sensitive content
            contentElement.innerHTML = '<span class="redacted-content">********</span>';
            contentElement.classList.add('sensitive');
            // Remove expand button with fade out
            const expandBtn = noteElement.querySelector('.expand-btn');
            if (expandBtn) {
              expandBtn.style.opacity = '0';
              setTimeout(() => {
                if (expandBtn.parentNode) {
                  expandBtn.parentNode.removeChild(expandBtn);
                }
              }, 200);
            }
          } else {
            // Show sensitive content
            const isLong = note.content.length > 300;
            const truncatedContent = isLong ? note.content.substring(0, 300) + '...' : note.content;
            contentElement.innerHTML = this.highlightSearch(truncatedContent);
            contentElement.classList.remove('sensitive');
            // Add expand button if needed
            if (isLong && !noteElement.querySelector('.expand-btn')) {
              const expandBtn = document.createElement('button');
              expandBtn.className = 'expand-btn';
              expandBtn.setAttribute('data-expanded', 'false');
              expandBtn.textContent = 'Show more';
              expandBtn.style.opacity = '0';
              contentElement.parentNode.insertBefore(expandBtn, contentElement.nextSibling);
              // Fade in
              setTimeout(() => {
                expandBtn.style.opacity = '1';
              }, 10);
              
              // Attach event listener
              expandBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleNoteExpansion(noteElement, note, expandBtn);
              });
            }
          }
        }
      }
    });
  }

  async deleteNote(noteId) {
    // Custom confirm dialog to avoid Electron default icon
    const confirmed = await this.showConfirmDialog('Delete Note', 'Are you sure you want to delete this note?');
    if (!confirmed) return;

    const noteElement = document.querySelector(`[data-note-id="${noteId}"]`);
    if (noteElement) {
      noteElement.classList.add('deleting');
    }

    try {
      const success = await database.deleteNote( noteId);
      if (success) {
        // Remove from local arrays
        this.allNotes = this.allNotes.filter(note => note.id !== noteId);
        this.filteredNotes = this.filteredNotes.filter(note => note.id !== noteId);

        // Smoothly remove the note element without re-rendering
        if (noteElement) {
          setTimeout(() => {
            noteElement.remove();

            // Update counts
            this.updateFilterCounts();

            // Show empty state if no notes left
            if (this.filteredNotes.length === 0) {
              this.showEmptyState();
            }
          }, 400);
        } else {
          // If note element not found, update UI
          this.updateFilterCounts();
          if (this.filteredNotes.length === 0) {
            this.showEmptyState();
          }
        }
      } else {
        if (noteElement) {
          noteElement.classList.remove('deleting');
        }
        this.showNotification('Failed to delete note', 'error');
      }
    } catch (error) {
      console.error('Error deleting note:', error);
      if (noteElement) {
        noteElement.classList.remove('deleting');
      }
      this.showNotification('Failed to delete note', 'error');
    }
  }

  async toggleSensitiveNote(noteId) {
    try {
      const newSensitiveStatus = await database.toggleSensitiveNote( noteId);
      if (newSensitiveStatus !== null) {
        // Update local arrays (convert boolean to integer for consistency with database)
        const newSensitiveStatusInt = newSensitiveStatus ? 1 : 0;
        this.allNotes = this.allNotes.map(note => 
          note.id === noteId ? { ...note, is_sensitive: newSensitiveStatusInt } : note
        );
        this.filteredNotes = this.filteredNotes.map(note => 
          note.id === noteId ? { ...note, is_sensitive: newSensitiveStatusInt } : note
        );
        
        // Update only the specific note element instead of re-rendering everything
        const noteElement = document.querySelector(`[data-note-id="${noteId}"]`);
        if (noteElement) {
          // Find the note in our arrays
          const note = this.filteredNotes.find(n => n.id === noteId);
          if (note) {
            // Update the sensitive status display
            const contentElement = noteElement.querySelector('.note-content');
            const toggleButton = noteElement.querySelector('.toggle-sensitive');
            
            if (contentElement && toggleButton) {
              // Update the button title and icon
              toggleButton.title = newSensitiveStatus ? 'Show note' : 'Hide note';
              
              // Update the SVG icon
              const svgElement = toggleButton.querySelector('svg');
              if (svgElement) {
                if (newSensitiveStatus) {
                  // Add the line for sensitive notes
                  const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                  line.setAttribute('x1', '1');
                  line.setAttribute('y1', '1');
                  line.setAttribute('x2', '23');
                  line.setAttribute('y2', '23');
                  svgElement.appendChild(line);
                } else {
                  // Remove the line for non-sensitive notes
                  const line = svgElement.querySelector('line');
                  if (line) {
                    svgElement.removeChild(line);
                  }
                }
              }
              
              // Update the content display with smooth transitions
              if (newSensitiveStatus) {
                // Show redacted content
                contentElement.innerHTML = '<span class="redacted-content">********</span>';
                contentElement.classList.add('sensitive');
                // Remove expand button if it exists
                const expandBtn = noteElement.querySelector('.expand-btn');
                if (expandBtn) {
                  expandBtn.style.opacity = '0';
                  setTimeout(() => {
                    if (expandBtn.parentNode) {
                      expandBtn.parentNode.removeChild(expandBtn);
                    }
                  }, 200);
                }
              } else {
                // Show actual content
                const isLong = note.content.length > 300;
                const truncatedContent = isLong ? note.content.substring(0, 300) + '...' : note.content;
                contentElement.innerHTML = this.highlightSearch(truncatedContent);
                contentElement.classList.remove('sensitive');
                // Add expand button if needed and it doesn't exist
                if (isLong && !noteElement.querySelector('.expand-btn')) {
                  const expandBtn = document.createElement('button');
                  expandBtn.className = 'expand-btn';
                  expandBtn.setAttribute('data-expanded', 'false');
                  expandBtn.textContent = 'Show more';
                  expandBtn.style.opacity = '0';
                  // Insert the button after the content element
                  contentElement.parentNode.insertBefore(expandBtn, contentElement.nextSibling);
                  // Fade in
                  setTimeout(() => {
                    expandBtn.style.opacity = '1';
                  }, 10);
                  
                  // Attach event listener
                  expandBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.toggleNoteExpansion(noteElement, note, expandBtn);
                  });
                }
              }
            }
          }
        }
      } else {
        alert('Failed to toggle note sensitivity');
      }
    } catch (error) {
      console.error('Error toggling note sensitivity:', error);
      alert('Failed to toggle note sensitivity');
    }
  }

  showConfirmDialog(title, message) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      overlay.innerHTML = `
        <div class="modal-content confirm-dialog">
          <div class="modal-header">
            <h3>${this.escapeHtml(title)}</h3>
            <button class="modal-close" aria-label="Close">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>
          <div class="modal-body">
            <p class="confirm-message">${this.escapeHtml(message)}</p>
          </div>
          <div class="modal-actions">
            <button class="btn-secondary" data-action="cancel">Cancel</button>
            <button class="btn-danger" data-action="ok">Delete</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      const close = (result) => {
        overlay.remove();
        resolve(result);
      };

      overlay.querySelector('.modal-close')?.addEventListener('click', () => close(false));
      overlay.querySelector('[data-action="cancel"]').addEventListener('click', () => close(false));
      overlay.querySelector('[data-action="ok"]').addEventListener('click', () => close(true));
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close(false);
      });
    });
  }

  copyToClipboard(text, button) {
    navigator.clipboard.writeText(text).then(() => {
      button.classList.add('copying');
      const originalInner = button.innerHTML;
      
      button.innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
      `;
      
      setTimeout(() => {
        button.innerHTML = originalInner;
        button.classList.remove('copying');
      }, 1500);
    }, (err) => {
      console.error('Could not copy text: ', err);
    });
  }


  async showSettingsPanel() {
    try {
      const cfg = await settingsAPI.get();
      this.currentSettings = { ...cfg };
      this.originalSettings = { ...cfg };
      this.inShortcut.value = this.currentSettings.globalShortcut || 'CommandOrControl+Shift+C';
      this.inSave.disabled = true;
      this.inSave.textContent = 'No Changes';
      if (this.inVersionHistory) {
        this.inVersionHistory.checked = !!this.currentSettings.enableVersionHistory;
        this.inVersionHistory.addEventListener('change', () => this.onPanelChanged());
      }
      // accessibility
      const isGranted = await settingsAPI.checkAccessibility();
      this.updateAccessIndicator(isGranted);

      // Check migration status and show button if needed
      await this.checkMigrationStatus();

      // Load and display tags
      await this.loadTagManagementList();

      this.settingsOverlay.style.display = 'flex';

      // Add Mac-specific styling
      if (navigator.platform.includes('Mac')) {
        document.body.classList.add('macos');
      }
    } catch (e) {
      console.error('Failed to open settings:', e);
    }
  }

  async checkMigrationStatus() {
    try {
      const verification = await database.verifyMigration();
      const migrationSection = document.getElementById('migrationSection');

      if (!migrationSection) return;

      if (!verification.integrity_ok && verification.notes_without_hash > 0) {
        // Show migration button
        migrationSection.innerHTML = `
          <div class="migration-alert">
            <div class="migration-info">
              <strong>Storage Optimization Available</strong>
              <p>${verification.total_notes} notes can be optimized for better storage efficiency</p>
            </div>
            <button id="runMigration" class="btn-primary">
              Optimize Database
            </button>
          </div>
        `;

        const migrateBtn = document.getElementById('runMigration');
        if (migrateBtn) {
          migrateBtn.addEventListener('click', () => this.runMigration(verification));
        }
      } else {
        // Show migrated status
        migrationSection.innerHTML = `
          <div class="migration-success">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
            <span>Database optimized (${verification.compression_ratio} compressed)</span>
          </div>
        `;
      }
    } catch (error) {
      console.error('Failed to check migration status:', error);
    }
  }

  async runMigration(verification) {
    const migrateBtn = document.getElementById('runMigration');
    if (!migrateBtn) return;

    try {
      // Show progress
      migrateBtn.disabled = true;
      migrateBtn.textContent = 'Optimizing...';

      const result = await database.runFullMigration();

      if (result.success) {
        // Show success
        const migrationSection = document.getElementById('migrationSection');
        migrationSection.innerHTML = `
          <div class="migration-complete">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
            <div>
              <strong>Database Optimized!</strong>
              <p>Migrated ${result.results.totalMigrated} notes. Backup saved.</p>
            </div>
          </div>
        `;

        // Reload notes to ensure UI is in sync
        this.loadNotes();
      } else {
        throw new Error(result.error || 'Migration failed');
      }
    } catch (error) {
      console.error('Migration failed:', error);
      migrateBtn.disabled = false;
      migrateBtn.textContent = 'Optimize Database';
      alert(`Migration failed: ${error.message}`);
    }
  }

  hideSettingsPanel() {
    if (this.settingsOverlay) this.settingsOverlay.style.display = 'none';
    this.inShortcutStatus.textContent = '';
  }

  onPanelChanged() {
    this.currentSettings.globalShortcut = this.inShortcut.value;
    if (this.inVersionHistory) {
      this.currentSettings.enableVersionHistory = this.inVersionHistory.checked;
    }
    const changed = JSON.stringify(this.currentSettings) !== JSON.stringify(this.originalSettings);
    this.inSave.disabled = !changed;
    this.inSave.textContent = changed ? 'Save Changes' : 'No Changes';
  }

  updateAccessIndicator(isGranted) {
    this.inAccessStatus.classList.remove('granted', 'denied', 'checking');
    if (isGranted) {
      this.inAccessStatus.textContent = 'Granted';
      this.inAccessStatus.classList.add('granted');
    } else {
      this.inAccessStatus.textContent = 'Required';
      this.inAccessStatus.classList.add('denied');
    }
  }

  async testPanelShortcut() {
    try {
      this.inTestShortcut.disabled = true;
      this.inTestShortcut.textContent = 'Testing...';
      this.inShortcutStatus.textContent = 'Testing shortcut...';
      const result = await settingsAPI.testShortcut( this.inShortcut.value);
      this.inShortcutStatus.textContent = result.success ? 'Shortcut works!' : (result.error || 'Shortcut failed');
    } catch (e) {
      this.inShortcutStatus.textContent = 'Error testing shortcut';
    } finally {
      this.inTestShortcut.disabled = false;
      this.inTestShortcut.textContent = 'Test';
    }
  }

  async savePanelSettings() {
    try {
      const result = await settingsAPI.save( this.currentSettings);
      if (result.success) {
        this.originalSettings = { ...this.currentSettings };
        this.inSave.disabled = true;
        this.inSave.textContent = 'Saved';
        setTimeout(() => this.hideSettingsPanel(), 600);
      } else {
        this.inShortcutStatus.textContent = result.error || 'Failed to save settings';
      }
    } catch (e) {
      this.inShortcutStatus.textContent = 'Error saving settings';
    }
  }

  toggleSidebar() {
    this.sidebar.classList.toggle('collapsed');
  }

  shortenUrl(url) {
    if (!url) return '';
    
    try {
      const urlObj = new URL(url);
      const domain = urlObj.hostname.replace('www.', '');
      const path = urlObj.pathname;
      
      // Show domain + short path
      if (path && path !== '/') {
        const shortPath = path.length > 20 ? path.substring(0, 20) + '...' : path;
        return `${domain}${shortPath}`;
      }
      
      return domain;
    } catch (e) {
      // If URL parsing fails, just show first 30 chars
      return url.length > 30 ? url.substring(0, 30) + '...' : url;
    }
  }

  // State management methods
  showLoading() {
    this.hideAllStates();
    this.loadingState.style.display = 'flex';
  }

  showSkeletonLoading() {
    this.hideAllStates();
    this.notesList.innerHTML = '';
    
    // Create skeleton notes
    for (let i = 0; i < 5; i++) {
      const skeleton = document.createElement('div');
      skeleton.className = 'skeleton-note';
      skeleton.innerHTML = `
        <div class="skeleton-line title"></div>
        <div class="skeleton-line medium"></div>
        <div class="skeleton-line"></div>
        <div class="skeleton-line short"></div>
      `;
      this.notesList.appendChild(skeleton);
    }
  }

  showEmptyState() {
    this.hideAllStates();
    this.emptyState.style.display = 'flex';
  }

  showError(message) {
    this.hideAllStates();
    this.notesList.innerHTML = `
      <div class="error-state">
        <div class="error-icon">⚠️</div>
        <h3>Something went wrong</h3>
        <p>${message}</p>
        <div class="error-actions">
          <button onclick="window.notesRenderer.loadNotes()" class="btn-primary">Try Again</button>
          <button onclick="window.location.reload()" class="btn-secondary">Refresh App</button>
        </div>
      </div>
    `;
  }

  hideAllStates() {
    this.loadingState.style.display = 'none';
    this.emptyState.style.display = 'none';
    // Clear notes list to prevent showing stale content
    if (this.notesList) {
      this.notesList.innerHTML = '';
    }
  }

  // Note editing functionality
  editNote(note) {
    // Do not mutate content; only allow editing a custom display title
    const customTitle = this.customTitles[String(note.id)] || this.createNoteTitle(note.content);
    note.title = customTitle;
    this.showNoteModal(note, 'edit');
  }

  // Show note history
  async showNoteHistory(note) {
    try {
      const history = await database.getNoteHistory( note.id);
      this.showNoteModal(note, 'history', history);
    } catch (error) {
      console.error('Error loading note history:', error);
      alert('Failed to load note history');
    }
  }

  // Show note modal (edit or history)
  showNoteModal(note, mode, history = null) {
    // Remove existing modal if any
    this.closeNoteModal();

    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.innerHTML = this.createNoteModalHtml(note, mode, history);

    document.body.appendChild(modal);

    // Hide floating date badge while modal is open
    if (this.dateBadge) this.dateBadge.style.opacity = '0';

    // Attach modal event listeners
    this.attachModalEventListeners(modal, note, mode);

    // Initialize focus trap for accessibility
    const modalContent = modal.querySelector('.modal-content');
    if (modalContent) {
      this.activeFocusTrap = new FocusTrap(modalContent);
      this.activeFocusTrap.activate();
    }

    // Focus on textarea if in edit mode
    if (mode === 'edit') {
      const textarea = modal.querySelector('#noteContent');
      if (textarea) {
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      }
    }
  }

  createNoteModalHtml(note, mode, history = null) {
    const isEdit = mode === 'edit';
    const isHistory = mode === 'history';
    const title = note.title || this.createNoteTitle(note.content);
    const content = note.content || '';

    return `
      <div class="modal-content ${mode}-modal">
        <div class="modal-header">
          <h3>${isEdit ? 'Edit Note' : 'Version History'}</h3>
          <button class="modal-close" onclick="this.closest('.modal-overlay').remove()">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        
        <div class="modal-body">
          ${isEdit ? `
            <div class="note-meta-info-grid">
              <div class="meta-item">
                <span class="meta-label">Source:</span>
                <span class="meta-value">${this.escapeHtml(note.source || 'Unknown')}</span>
              </div>
              <div class="meta-item">
                <span class="meta-label">Created:</span>
                <span class="meta-value">${new Date(note.timestamp).toLocaleString()}</span>
              </div>
            </div>

            <div class="edit-form">
              <div class="form-group">
                <label for="noteTitle">Title <span class="char-limit">(max 30 characters)</span></label>
                <input type="text" id="noteTitle" value="${this.escapeHtml(title)}" placeholder="Enter a title" maxlength="30">
              </div>
              <div class="form-group">
                <label for="noteContent">Content <span class="readonly-label">(Read-only)</span></label>
                <textarea id="noteContent" class="readonly-textarea" rows="6" readonly>${this.escapeHtml(content)}</textarea>
              </div>
              <div class="form-group">
                <label for="noteTags">Tags <span class="optional-label">(optional)</span></label>
                <div class="tags-input-container">
                  <div class="selected-tags-container" id="selectedTagsContainer"></div>
                  <input type="text" id="noteTags" placeholder="Type to add tags..." autocomplete="off">
                  <div class="tag-autocomplete-dropdown" id="tagAutocompleteDropdown" style="display: none;"></div>
                </div>
              </div>
            </div>

            <div class="modal-actions">
              <button class="btn-secondary" onclick="this.closest('.modal-overlay').remove()">Cancel</button>
              <button class="btn-primary" id="saveNote">Save Changes</button>
            </div>
          ` : ''}
          
          ${isHistory ? `
            <div class="note-info">
              <h4>${this.createNoteTitle(note.content)}</h4>
              <div class="note-meta-info">
                <div class="meta-item">
                  <strong>Source:</strong> ${this.escapeHtml(note.source || 'Unknown')}
                </div>
                <div class="meta-item">
                  <strong>Current Version:</strong> ${note.version || 1}
                </div>
              </div>
            </div>
            
            <div class="history-list">
              ${history && history.length > 0 ? history.map(version => `
                <div class="history-item" data-version="${version.version}">
                  <div class="history-header">
                    <div class="version-info">
                      <strong>Version ${version.version}</strong>
                      <span class="change-type ${version.change_type}">${this.formatChangeType(version.change_type)}</span>
                    </div>
                    <div class="version-date">${new Date(version.created_at).toLocaleString()}</div>
                  </div>
                  <div class="history-content">
                    ${this.escapeHtml(version.content.substring(0, 200))}${version.content.length > 200 ? '...' : ''}
                  </div>
                  <div class="history-actions">
                    <button class="btn-small view-version" data-version="${version.version}">View Full</button>
                    ${version.version !== note.version ? `
                      <button class="btn-small restore-version" data-version="${version.version}">Restore</button>
                    ` : ''}
                  </div>
                </div>
              `).join('') : '<div class="no-history">No version history available</div>'}
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  attachModalEventListeners(modal, note, mode) {
    if (mode === 'edit') {
      const saveBtn = modal.querySelector('#saveNote');
      const titleInput = modal.querySelector('#noteTitle');
      const contentInput = modal.querySelector('#noteContent');
      const tagsInput = modal.querySelector('#noteTags');
      const selectedTagsContainer = modal.querySelector('#selectedTagsContainer');
      const autocompleteDropdown = modal.querySelector('#tagAutocompleteDropdown');

      // Initialize selected tags from note
      const selectedTags = note.tags ? note.tags.split(',').map(t => t.trim()).filter(t => t) : [];
      this.renderSelectedTags(selectedTagsContainer, selectedTags);

      // Tag autocomplete functionality
      if (tagsInput && autocompleteDropdown) {
        tagsInput.addEventListener('input', (e) => {
          const query = e.target.value.trim().toLowerCase();

          if (!query) {
            autocompleteDropdown.style.display = 'none';
            return;
          }

          const matchingTags = this.allTags
            .filter(tag =>
              tag.name.toLowerCase().includes(query) &&
              !selectedTags.includes(tag.name)
            )
            .slice(0, 5);

          if (matchingTags.length === 0) {
            autocompleteDropdown.style.display = 'none';
            return;
          }

          autocompleteDropdown.innerHTML = matchingTags.map(tag => `
            <div class="tag-autocomplete-item" data-tag="${this.escapeHtml(tag.name)}" data-color="${this.escapeHtml(tag.color)}">
              <div class="sidebar-tag-color" style="background-color: ${this.escapeHtml(tag.color)}"></div>
              <span>${this.escapeHtml(tag.name)}</span>
            </div>
          `).join('');

          autocompleteDropdown.style.display = 'block';

          // Add click listeners to autocomplete items
          autocompleteDropdown.querySelectorAll('.tag-autocomplete-item').forEach(item => {
            item.addEventListener('click', () => {
              const tagName = item.dataset.tag;
              if (!selectedTags.includes(tagName)) {
                selectedTags.push(tagName);
                this.renderSelectedTags(selectedTagsContainer, selectedTags);
              }
              tagsInput.value = '';
              autocompleteDropdown.style.display = 'none';
            });
          });
        });

        // Hide dropdown when clicking outside
        document.addEventListener('click', (e) => {
          if (!tagsInput.contains(e.target) && !autocompleteDropdown.contains(e.target)) {
            autocompleteDropdown.style.display = 'none';
          }
        });

        // Handle Enter key to add tag
        tagsInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const tagName = tagsInput.value.trim();
            if (tagName && !selectedTags.includes(tagName)) {
              selectedTags.push(tagName);
              this.renderSelectedTags(selectedTagsContainer, selectedTags);
            }
            tagsInput.value = '';
            autocompleteDropdown.style.display = 'none';
          }
        });
      }

      if (saveBtn && titleInput) {
        saveBtn.addEventListener('click', async () => {
          const title = titleInput.value.trim();

          // Validate: title cannot be empty
          if (!title) {
            titleInput.style.borderColor = 'var(--danger-color)';
            titleInput.focus();
            return;
          }

          // Persist only custom title locally
          this.customTitles[String(note.id)] = title;
          localStorage.setItem('customNoteTitles', JSON.stringify(this.customTitles));

          // Save tags to database
          await database.updateNote( note.id, note.content, selectedTags);

          this.closeNoteModal();
          this.loadNotes();
          this.loadTags();
        });

        // Remove error styling on input
        titleInput.addEventListener('input', () => {
          if (titleInput.value.trim()) {
            titleInput.style.borderColor = '';
          }
        });

        // Allow saving with Cmd/Ctrl + Enter
        titleInput.addEventListener('keydown', (e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            saveBtn.click();
          }
        });

        // Auto-resize read-only content to fit text
        if (contentInput) {
          const autoresize = () => {
            contentInput.style.height = 'auto';
            const maxHeight = Math.min(400, contentInput.scrollHeight);
            contentInput.style.height = `${maxHeight}px`;
          };
          setTimeout(autoresize); // after styles apply
          window.addEventListener('resize', autoresize, { once: true });
        }
      }
    } else if (mode === 'history') {
      // View version buttons
      modal.querySelectorAll('.view-version').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const version = parseInt(e.target.dataset.version);
          this.showVersionContent(note, version);
        });
      });

      // Restore version buttons
      modal.querySelectorAll('.restore-version').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          const version = parseInt(e.target.dataset.version);
          this.showConfirmDialog('Restore Version', `Are you sure you want to restore to version ${version}? This will create a new version with the restored content.`).then(async (ok) => {
            if (!ok) return;
            try {
              const success = await database.restoreNoteVersion( note.id, version);
              if (success) {
                this.closeNoteModal();
                this.loadNotes(); // Reload notes to show restored content
              } else {
                alert('Failed to restore version');
              }
            } catch (error) {
              console.error('Error restoring version:', error);
              alert('Failed to restore version');
            }
          });
        });
      });
    }
  }

  async showVersionContent(note, version) {
    try {
      const history = await database.getNoteHistory( note.id);
      const versionData = history.find(v => v.version === version);
      
      if (versionData) {
        // Create a new modal for viewing the full version content
        const viewModal = document.createElement('div');
        viewModal.className = 'modal-overlay version-view';
        viewModal.innerHTML = `
          <div class="modal-content">
            <div class="modal-header">
              <h3>Version ${version} - ${this.formatChangeType(versionData.change_type)}</h3>
              <button class="modal-close" onclick="this.closest('.modal-overlay').remove()">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <line x1="18" y1="6" x2="6" y2="18"></line>
                  <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
              </button>
            </div>
            <div class="modal-body">
              <div class="version-meta">
                <strong>Date:</strong> ${new Date(versionData.created_at).toLocaleString()}
              </div>
              <div class="version-content-full">
                ${this.escapeHtml(versionData.content).replace(/\n/g, '<br>')}
              </div>
              <div class="modal-actions">
                <button class="btn-secondary" onclick="this.closest('.modal-overlay').remove()">Close</button>
                <button class="btn-primary copy-version">Copy Content</button>
              </div>
            </div>
          </div>
        `;

        document.body.appendChild(viewModal);

        // Add copy functionality
        const copyBtn = viewModal.querySelector('.copy-version');
        copyBtn.addEventListener('click', () => {
          this.copyToClipboard(versionData.content, copyBtn);
        });
      }
    } catch (error) {
      console.error('Error loading version content:', error);
      alert('Failed to load version content');
    }
  }

  formatChangeType(changeType) {
    const types = {
      'create': 'Created',
      'update': 'Updated',
      'delete': 'Deleted',
      'restore': 'Restored'
    };
    
    if (changeType.startsWith('restore_v')) {
      return `Restored from v${changeType.split('_v')[1]}`;
    }
    
    return types[changeType] || changeType;
  }

  async showCreateNoteModal() {
    this.closeNoteModal();

    const tags = await database.getAllTags();

    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.innerHTML = `
      <div class="modal-content create-modal">
        <div class="modal-header">
          <h3>Create New Note</h3>
          <button class="modal-close" onclick="this.closest('.modal-overlay').remove()">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>

        <div class="modal-body">
          <div class="edit-form">
            <div class="form-group">
              <label for="newNoteTitle">Title <span class="char-limit">(max 30 characters)</span></label>
              <input type="text" id="newNoteTitle" placeholder="Enter a title" maxlength="30" required>
            </div>
            <div class="form-group">
              <label for="newNoteContent">Content <span class="required-label">*</span></label>
              <textarea id="newNoteContent" rows="8" placeholder="Write your note here..." required></textarea>
            </div>
            <div class="form-group">
              <label for="newNoteTags">Tags <span class="optional-label">(optional)</span></label>
              <div class="tags-input-container">
                <div class="selected-tags-container" id="newNoteSelectedTags"></div>
                <input type="text" id="newNoteTags" placeholder="Type to add tags..." autocomplete="off">
                <div class="tag-autocomplete-dropdown" id="newNoteTagAutocomplete" style="display: none;"></div>
              </div>
            </div>
          </div>

          <div class="modal-actions">
            <button class="btn-secondary" onclick="this.closest('.modal-overlay').remove()">Cancel</button>
            <button class="btn-primary" id="createNote">Create Note</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    // Hide floating date badge
    if (this.dateBadge) this.dateBadge.style.opacity = '0';

    const createBtn = modal.querySelector('#createNote');
    const titleInput = modal.querySelector('#newNoteTitle');
    const contentInput = modal.querySelector('#newNoteContent');
    const tagsInput = modal.querySelector('#newNoteTags');
    const selectedTagsContainer = modal.querySelector('#newNoteSelectedTags');
    const autocompleteDropdown = modal.querySelector('#newNoteTagAutocomplete');

    // Initialize selected tags
    const selectedTags = [];
    this.renderSelectedTags(selectedTagsContainer, selectedTags);

    // Tag autocomplete functionality
    if (tagsInput && autocompleteDropdown) {
      tagsInput.addEventListener('input', (e) => {
        const query = e.target.value.trim().toLowerCase();

        if (!query) {
          autocompleteDropdown.style.display = 'none';
          return;
        }

        const matchingTags = tags
          .filter(tag =>
            tag.name.toLowerCase().includes(query) &&
            !selectedTags.includes(tag.name)
          )
          .slice(0, 5);

        if (matchingTags.length === 0) {
          autocompleteDropdown.style.display = 'none';
          return;
        }

        autocompleteDropdown.innerHTML = matchingTags.map(tag => `
          <div class="tag-autocomplete-item" data-tag="${this.escapeHtml(tag.name)}" data-color="${this.escapeHtml(tag.color)}">
            <div class="sidebar-tag-color" style="background-color: ${this.escapeHtml(tag.color)}"></div>
            <span>${this.escapeHtml(tag.name)}</span>
          </div>
        `).join('');

        autocompleteDropdown.style.display = 'block';

        // Add click listeners to autocomplete items
        autocompleteDropdown.querySelectorAll('.tag-autocomplete-item').forEach(item => {
          item.addEventListener('click', () => {
            const tagName = item.dataset.tag;
            if (!selectedTags.includes(tagName)) {
              selectedTags.push(tagName);
              this.renderSelectedTags(selectedTagsContainer, selectedTags);
            }
            tagsInput.value = '';
            autocompleteDropdown.style.display = 'none';
          });
        });
      });

      // Handle Enter key to add tag
      tagsInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const tagName = tagsInput.value.trim();
          if (tagName && !selectedTags.includes(tagName)) {
            selectedTags.push(tagName);
            this.renderSelectedTags(selectedTagsContainer, selectedTags);
          }
          tagsInput.value = '';
          autocompleteDropdown.style.display = 'none';
        }
      });
    }

    if (createBtn && titleInput && contentInput) {
      createBtn.addEventListener('click', async () => {
        const title = titleInput.value.trim();
        const content = contentInput.value.trim();

        // Validation
        if (!title) {
          titleInput.style.borderColor = 'var(--danger-color)';
          titleInput.focus();
          return;
        }

        if (!content) {
          contentInput.style.borderColor = 'var(--danger-color)';
          contentInput.focus();
          return;
        }

        try {
          // Create the note
          const noteId = await database.addNote( {
            content: content,
            source: 'Manual',
            timestamp: new Date().toISOString()
          });

          if (!noteId) {
            throw new Error('Failed to create note - no ID returned');
          }

          // Save custom title
          this.customTitles[String(noteId)] = title;
          localStorage.setItem('customNoteTitles', JSON.stringify(this.customTitles));

          // Save tags
          if (selectedTags.length > 0) {
            await database.updateNote( noteId, content, selectedTags);
          }

          this.closeNoteModal();

          // Reload notes and update UI
          await this.loadNotes();
          await this.loadTags();
          this.updateFilterCounts();

          // Show success notification
          this.showNotification('Note created successfully!', 'success');
        } catch (error) {
          console.error('Error creating note:', error);
          this.showNotification('Failed to create note. Please try again.', 'error');
        }
      });

      // Remove error styling on input
      titleInput.addEventListener('input', () => {
        if (titleInput.value.trim()) {
          titleInput.style.borderColor = '';
        }
      });

      contentInput.addEventListener('input', () => {
        if (contentInput.value.trim()) {
          contentInput.style.borderColor = '';
        }
      });

      // Focus title input
      titleInput.focus();
    }
  }

  closeNoteModal() {
    // Deactivate focus trap before removing modals
    if (this.activeFocusTrap) {
      this.activeFocusTrap.deactivate();
      this.activeFocusTrap.destroy();
      this.activeFocusTrap = null;
    }

    const modals = document.querySelectorAll('.modal-overlay');
    modals.forEach(modal => modal.remove());
    // Restore date badge
    this.updateDateBadgeOnScroll();
  }

  applyTheme(theme) {
    if (theme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }

    // Update dark mode toggle icon
    if (this.darkModeToggle) {
      const lightIcon = this.darkModeToggle.querySelector('.theme-icon-light');
      const darkIcon = this.darkModeToggle.querySelector('.theme-icon-dark');

      if (theme === 'dark') {
        if (lightIcon) lightIcon.style.display = 'none';
        if (darkIcon) darkIcon.style.display = 'block';
      } else {
        if (lightIcon) lightIcon.style.display = 'block';
        if (darkIcon) darkIcon.style.display = 'none';
      }
    }
  }

  async toggleDarkMode() {
    try {
      // Get current settings
      const settings = await settingsAPI.get();

      // Toggle theme
      const newTheme = settings.theme === 'dark' ? 'light' : 'dark';

      // Update settings
      settings.theme = newTheme;
      await settingsAPI.save( settings);

      // Apply theme
      this.applyTheme(newTheme);

      // Show notification
      this.showNotification(`${newTheme === 'dark' ? 'Dark' : 'Light'} mode enabled`, 'success');
    } catch (error) {
      console.error('Error toggling dark mode:', error);
      this.showNotification('Failed to toggle dark mode', 'error');
    }
  }

  updateShortcutHint(shortcut) {
    if (this.shortcutHint) {
      this.shortcutHint.textContent = this.formatShortcutForText(shortcut);
    }
    if (this.shortcutCurrent) {
      this.shortcutCurrent.innerHTML = this.formatShortcutForKeycaps(shortcut);
    }
  }

  formatShortcutForText(shortcut) {
    const map = {
      'CommandOrControl': navigator.platform.includes('Mac') ? '⌘' : 'Ctrl',
      'Shift': 'Shift',
      'Alt': navigator.platform.includes('Mac') ? '⌥' : 'Alt',
      'Option': '⌥',
      'Command': '⌘',
      'Control': 'Ctrl',
    };
    let display = shortcut
      .replace(/CommandOrControl/g, map['CommandOrControl'])
      .replace(/Command/g, map['Command'])
      .replace(/Control/g, map['Control'])
      .replace(/Alt/g, map['Alt'])
      .replace(/Shift/g, map['Shift']);

    if (shortcut.startsWith('Double')) {
      const name = shortcut.replace('Double', '').replace('Right', 'Right ').replace('Left', 'Left ');
      display = `Double ${name}`;
    }
    return display;
  }

  formatShortcutForKeycaps(shortcut) {
    if (shortcut.startsWith('Double')) {
      const label = shortcut
        .replace('Double', 'Double')
        .replace('RightAlt', 'Right ⌥')
        .replace('RightShift', 'Right Shift')
        .replace('LeftAlt', 'Left ⌥')
        .replace('LeftShift', 'Left Shift');
      return `<span class="double-label">${this.escapeHtml(label)}</span>`;
    }

    const parts = shortcut.split('+').map(s => s.trim()).map(s => {
      if (s === 'CommandOrControl') return navigator.platform.includes('Mac') ? '⌘' : 'Ctrl';
      if (s === 'Command') return '⌘';
      if (s === 'Control') return 'Ctrl';
      if (s === 'Alt') return navigator.platform.includes('Mac') ? '⌥' : 'Alt';
      return s;
    });
    return parts.map(p => `<kbd>${this.escapeHtml(p)}</kbd>`).join(' <span class="sep">+</span> ');
  }

  // Notification Method
  showNotification(message, type = 'info') {
    const notification = document.createElement('div');
    notification.className = `app-notification ${type}`;
    notification.textContent = message;
    document.body.appendChild(notification);

    // Trigger animation
    setTimeout(() => notification.classList.add('show'), 10);

    // Remove after 3 seconds
    setTimeout(() => {
      notification.classList.remove('show');
      setTimeout(() => notification.remove(), 300);
    }, 3000);
  }

  // Tag Management Methods
  renderSelectedTags(container, selectedTags) {
    if (!container) return;

    container.innerHTML = selectedTags.map(tagName => {
      const tagColor = this.tagColors && this.tagColors[tagName] ? this.tagColors[tagName] : '#6366F1';
      return `
        <div class="selected-tag-item" style="--tag-color: ${tagColor}">
          <span>${this.escapeHtml(tagName)}</span>
          <button class="remove-tag-btn" data-tag="${this.escapeHtml(tagName)}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      `;
    }).join('');

    // Add remove listeners
    container.querySelectorAll('.remove-tag-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const tagName = btn.dataset.tag;
        const index = selectedTags.indexOf(tagName);
        if (index > -1) {
          selectedTags.splice(index, 1);
          this.renderSelectedTags(container, selectedTags);
        }
      });
    });
  }

  async loadTagManagementList() {
    if (!this.tagManagementList) return;

    try {
      const tags = await database.getAllTags();

      if (tags.length === 0) {
        this.tagManagementList.innerHTML = `
          <div style="padding: 20px; text-align: center; color: var(--text-secondary);">
            No tags yet. Create your first tag below.
          </div>
        `;
        return;
      }

      this.tagManagementList.innerHTML = tags.map(tag => `
        <div class="tag-management-item" data-tag-id="${tag.id}">
          <div class="tag-info">
            <div class="tag-color-display" style="background-color: ${this.escapeHtml(tag.color)}"></div>
            <span class="tag-name-display">${this.escapeHtml(tag.name)}</span>
          </div>
          <button class="tag-delete-btn" data-tag-id="${tag.id}">Delete</button>
        </div>
      `).join('');

      // Attach delete listeners
      this.tagManagementList.querySelectorAll('.tag-delete-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const tagId = parseInt(e.target.dataset.tagId);
          this.handleDeleteTag(tagId);
        });
      });
    } catch (error) {
      console.error('Failed to load tags:', error);
      this.tagManagementList.innerHTML = `
        <div style="padding: 20px; text-align: center; color: var(--danger-color);">
          Failed to load tags
        </div>
      `;
    }
  }

  async handleAddTag() {
    const name = this.newTagName.value.trim();
    const color = this.newTagColor.value;

    if (!name) {
      this.newTagName.style.borderColor = 'var(--danger-color)';
      this.newTagName.focus();
      return;
    }

    try {
      const result = await database.addTag( name, color);

      if (result.success) {
        // Clear inputs
        this.newTagName.value = '';
        this.newTagColor.value = '#6366F1';
        this.newTagName.style.borderColor = '';

        // Reload tag list
        await this.loadTagManagementList();

        // Reload tags in sidebar and note creation
        await this.loadTags();
      } else {
        alert(result.error || 'Failed to add tag');
        this.newTagName.style.borderColor = 'var(--danger-color)';
      }
    } catch (error) {
      console.error('Failed to add tag:', error);
      alert('Failed to add tag');
    }
  }

  async handleDeleteTag(tagId) {
    if (!confirm('Are you sure you want to delete this tag? It will be removed from all notes.')) {
      return;
    }

    try {
      const result = await database.deleteTag( tagId);

      if (result.success) {
        // Reload tag list
        await this.loadTagManagementList();

        // Reload tags in sidebar and note creation
        await this.loadTags();

        // Refresh notes list to update display
        await this.loadNotes();
      } else {
        alert(result.error || 'Failed to delete tag');
      }
    } catch (error) {
      console.error('Failed to delete tag:', error);
      alert('Failed to delete tag');
    }
  }
}

// Initialize the renderer when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  new NotesRenderer();
});
