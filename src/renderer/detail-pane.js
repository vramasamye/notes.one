/**
 * Detail Pane functionality for three-pane layout
 * This module handles showing note details in the right pane
 */

class DetailPane {
  constructor(renderer) {
    this.renderer = renderer;
    this.detailPane = document.getElementById('detailPane');
    this.detailBody = document.getElementById('detailBody');
    this.detailContent = document.getElementById('detailContent');
    this.detailEmptyState = document.getElementById('detailEmptyState');
    this.detailCloseBtn = document.getElementById('detailCloseBtn');
    this.currentNote = null;
    this.isEditMode = false;

    this.attachEventListeners();
  }

  attachEventListeners() {
    if (this.detailCloseBtn) {
      this.detailCloseBtn.addEventListener('click', () => {
        this.hide();
      });
    }

    // Close detail pane on Escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isVisible()) {
        this.hide();
      }
    });
  }

  isVisible() {
    return this.detailContent && this.detailContent.style.display !== 'none';
  }

  show(note) {
    this.currentNote = note;
    this.isEditMode = false;

    // Mark the note as active in the list
    this.setActiveNote(note.id);

    // Hide empty state and show content
    if (this.detailEmptyState) {
      this.detailEmptyState.style.display = 'none';
    }
    if (this.detailContent) {
      this.detailContent.style.display = 'block';
    }

    // Open detail pane on mobile
    if (window.innerWidth <= 768) {
      this.detailPane.classList.add('open');
    }

    // Render the note details
    this.renderNote(note);
  }

  hide() {
    // Clear active state
    this.clearActiveNote();

    // Show empty state and hide content
    if (this.detailEmptyState) {
      this.detailEmptyState.style.display = 'flex';
    }
    if (this.detailContent) {
      this.detailContent.style.display = 'none';
    }

    // Close detail pane on mobile
    if (window.innerWidth <= 768) {
      this.detailPane.classList.remove('open');
    }

    this.currentNote = null;
    this.isEditMode = false;
  }

  setActiveNote(noteId) {
    // Remove active class from all notes
    this.clearActiveNote();

    // Add active class to clicked note
    const noteElement = document.querySelector(`[data-note-id="${noteId}"]`);
    if (noteElement) {
      noteElement.classList.add('active');
    }
  }

  clearActiveNote() {
    const activeNotes = document.querySelectorAll('.note-item.active');
    activeNotes.forEach(note => note.classList.remove('active'));
  }

  renderNote(note) {
    if (!this.detailContent) return;

    const customTitle = this.renderer.customTitles[String(note.id)] || this.renderer.createNoteTitle(note.content);
    const timestamp = new Date(note.timestamp);

    // Build tags HTML
    let tagsHTML = '';
    if (note.tags) {
      const tags = note.tags.split(',').map(t => t.trim()).filter(t => t);
      if (tags.length > 0) {
        const tagElements = tags.map(tag => {
          const tagColor = this.renderer.tagColors && this.renderer.tagColors[tag] ? this.renderer.tagColors[tag] : '#6366F1';
          return `<span class="detail-tag" style="border-color: ${tagColor}; color: ${tagColor}">${this.renderer.escapeHtml(tag)}</span>`;
        }).join('');

        tagsHTML = `
          <div class="detail-note-tags">
            ${tagElements}
          </div>
        `;
      }
    }

    const urlHTML = note.url ? `
      <div class="detail-meta-row">
        <span class="detail-meta-label">URL:</span>
        <span class="detail-meta-value">
          <a href="${this.renderer.escapeHtml(note.url)}" target="_blank" rel="noopener noreferrer">${this.renderer.escapeHtml(note.url)}</a>
        </span>
      </div>
    ` : '';

    const historyBtn = this.renderer.currentSettings && this.renderer.currentSettings.enableVersionHistory ? `
      <button class="detail-action-btn" id="detailHistoryBtn">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>
          <path d="M3 3v5h5"></path>
          <path d="M12 7v5l4 2"></path>
        </svg>
        View History
      </button>
    ` : '';

    this.detailContent.innerHTML = `
      <div class="detail-note-header">
        <h2 class="detail-note-title">${this.renderer.escapeHtml(customTitle)}</h2>

        <div class="detail-note-meta">
          <div class="detail-meta-row">
            <span class="detail-meta-label">Source:</span>
            <span class="detail-meta-value">${this.renderer.escapeHtml(note.source || 'Unknown')}</span>
          </div>
          <div class="detail-meta-row">
            <span class="detail-meta-label">Created:</span>
            <span class="detail-meta-value">${timestamp.toLocaleString()}</span>
          </div>
          ${urlHTML}
        </div>
      </div>

      ${tagsHTML}

      <div class="detail-note-content">
        <div class="detail-note-content-label">Content</div>
        <div class="detail-note-text">${this.renderer.escapeHtml(note.content)}</div>
      </div>

      <div class="detail-actions">
        <button class="detail-action-btn" id="detailEditBtn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
          </svg>
          Edit Note
        </button>
        <button class="detail-action-btn" id="detailCopyBtn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
          </svg>
          Copy Content
        </button>
        ${historyBtn}
        <button class="detail-action-btn danger" id="detailDeleteBtn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M10 11v6M14 11v6"/>
          </svg>
          Delete Note
        </button>
      </div>
    `;

    // Attach event listeners to action buttons
    this.attachActionListeners(note);
  }

  attachActionListeners(note) {
    const editBtn = document.getElementById('detailEditBtn');
    const copyBtn = document.getElementById('detailCopyBtn');
    const historyBtn = document.getElementById('detailHistoryBtn');
    const deleteBtn = document.getElementById('detailDeleteBtn');

    if (editBtn) {
      editBtn.addEventListener('click', () => this.showEditMode(note));
    }

    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        this.renderer.copyToClipboard(note.content, copyBtn);
      });
    }

    if (historyBtn) {
      historyBtn.addEventListener('click', async () => {
        try {
          const history = await database.getNoteHistory(note.id);
          this.showHistoryMode(note, history);
        } catch (error) {
          console.error('Error loading history:', error);
        }
      });
    }

    if (deleteBtn) {
      deleteBtn.addEventListener('click', async () => {
        const confirmed = await this.renderer.showConfirmDialog('Delete Note', 'Are you sure you want to delete this note?');
        if (confirmed) {
          this.renderer.deleteNote(note.id);
          this.hide();
        }
      });
    }
  }

  showEditMode(note) {
    this.isEditMode = true;
    const customTitle = this.renderer.customTitles[String(note.id)] || this.renderer.createNoteTitle(note.content);
    const selectedTags = note.tags ? note.tags.split(',').map(t => t.trim()).filter(t => t) : [];

    this.detailContent.innerHTML = `
      <div class="detail-note-header">
        <h2 class="detail-note-title">Edit Note</h2>
      </div>

      <div class="detail-edit-form">
        <div class="detail-form-group">
          <label class="detail-form-label">Title</label>
          <input type="text" class="detail-form-input" id="detailTitleInput" value="${this.renderer.escapeHtml(customTitle)}" maxlength="100">
        </div>

        <div class="detail-form-group">
          <label class="detail-form-label">Content <span style="color: var(--text-tertiary); font-weight: normal;">(Read-only)</span></label>
          <textarea class="detail-form-input detail-form-textarea" id="detailContentInput" readonly>${this.renderer.escapeHtml(note.content)}</textarea>
        </div>

        <div class="detail-form-group">
          <label class="detail-form-label">Tags</label>
          <div class="tags-input-container">
            <div class="selected-tags-container" id="detailSelectedTags"></div>
            <input type="text" class="detail-form-input" id="detailTagsInput" placeholder="Type to add tags...">
            <div class="tag-autocomplete-dropdown" id="detailTagAutocomplete" style="display: none;"></div>
          </div>
        </div>

        <div class="detail-form-actions">
          <button class="detail-btn-secondary" id="detailCancelEditBtn">Cancel</button>
          <button class="detail-btn-primary" id="detailSaveEditBtn">Save Changes</button>
        </div>
      </div>
    `;

    // Render selected tags
    const selectedTagsContainer = document.getElementById('detailSelectedTags');
    this.renderer.renderSelectedTags(selectedTagsContainer, selectedTags);

    // Attach tag autocomplete
    this.attachTagAutocomplete(selectedTags);

    // Attach save/cancel listeners
    const cancelBtn = document.getElementById('detailCancelEditBtn');
    const saveBtn = document.getElementById('detailSaveEditBtn');

    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => this.renderNote(note));
    }

    if (saveBtn) {
      saveBtn.addEventListener('click', async () => {
        const titleInput = document.getElementById('detailTitleInput');
        const title = titleInput.value.trim();

        if (!title) {
          titleInput.style.borderColor = 'var(--danger-color)';
          titleInput.focus();
          return;
        }

        // Save custom title
        this.renderer.customTitles[String(note.id)] = title;
        localStorage.setItem('customNoteTitles', JSON.stringify(this.renderer.customTitles));

        // Save tags
        await database.updateNote(note.id, note.content, selectedTags);

        // Update note object
        note.tags = selectedTags.join(', ');

        // Reload notes and tags
        await this.renderer.loadNotes();
        await this.renderer.loadTags();

        // Show updated note
        this.renderNote(note);
      });
    }
  }

  attachTagAutocomplete(selectedTags) {
    const tagsInput = document.getElementById('detailTagsInput');
    const autocompleteDropdown = document.getElementById('detailTagAutocomplete');
    const selectedTagsContainer = document.getElementById('detailSelectedTags');

    if (!tagsInput || !autocompleteDropdown) return;

    tagsInput.addEventListener('input', (e) => {
      const query = e.target.value.trim().toLowerCase();

      if (!query) {
        autocompleteDropdown.style.display = 'none';
        return;
      }

      const matchingTags = this.renderer.allTags
        .filter(tag =>
          tag.name.toLowerCase().includes(query) &&
          !selectedTags.includes(tag.name)
        )
        .slice(0, 5);

      if (matchingTags.length === 0) {
        autocompleteDropdown.style.display = 'none';
        return;
      }

      const tagItems = matchingTags.map(tag => {
        return `
          <div class="tag-autocomplete-item" data-tag="${this.renderer.escapeHtml(tag.name)}" data-color="${this.renderer.escapeHtml(tag.color)}">
            <div class="sidebar-tag-color" style="background-color: ${this.renderer.escapeHtml(tag.color)}"></div>
            <span>${this.renderer.escapeHtml(tag.name)}</span>
          </div>
        `;
      }).join('');

      autocompleteDropdown.innerHTML = tagItems;
      autocompleteDropdown.style.display = 'block';

      // Add click listeners
      autocompleteDropdown.querySelectorAll('.tag-autocomplete-item').forEach(item => {
        item.addEventListener('click', () => {
          const tagName = item.dataset.tag;
          if (!selectedTags.includes(tagName)) {
            selectedTags.push(tagName);
            this.renderer.renderSelectedTags(selectedTagsContainer, selectedTags);
          }
          tagsInput.value = '';
          autocompleteDropdown.style.display = 'none';
        });
      });
    });

    // Handle Enter key
    tagsInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const tagName = tagsInput.value.trim();
        if (tagName && !selectedTags.includes(tagName)) {
          selectedTags.push(tagName);
          this.renderer.renderSelectedTags(selectedTagsContainer, selectedTags);
        }
        tagsInput.value = '';
        autocompleteDropdown.style.display = 'none';
      }
    });
  }

  showHistoryMode(note, history) {
    // Implementation for showing version history in detail pane
    console.log('History mode not yet fully implemented in detail pane');
    // TODO: Implement history view similar to renderNote but for history
  }
}

// Export for use in renderer
if (typeof module !== 'undefined' && module.exports) {
  module.exports = DetailPane;
}
