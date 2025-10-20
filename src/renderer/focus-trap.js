/**
 * Focus trap utility for modal dialogs
 * Ensures keyboard navigation stays within the modal
 */
class FocusTrap {
  constructor(element) {
    this.element = element;
    this.previouslyFocusedElement = null;
    this.isActive = false;
    this.handleKeydown = this.handleKeydown.bind(this);
  }

  activate() {
    // Store the element that had focus before the modal opened
    this.previouslyFocusedElement = document.activeElement;

    // Find all focusable elements within the modal
    this.updateFocusableElements();

    // Focus the first focusable element
    if (this.focusableElements.length > 0) {
      this.focusableElements[0].focus();
    }

    // Add event listener for Tab key
    this.element.addEventListener('keydown', this.handleKeydown);
    this.isActive = true;
  }

  deactivate() {
    // Remove event listener
    this.element.removeEventListener('keydown', this.handleKeydown);
    this.isActive = false;

    // Restore focus to the previously focused element
    if (this.previouslyFocusedElement && this.previouslyFocusedElement.focus) {
      this.previouslyFocusedElement.focus();
    }
  }

  updateFocusableElements() {
    const focusableSelectors = [
      'a[href]',
      'button:not([disabled])',
      'textarea:not([disabled])',
      'input:not([disabled])',
      'select:not([disabled])',
      '[tabindex]:not([tabindex="-1"])'
    ];

    this.focusableElements = Array.from(
      this.element.querySelectorAll(focusableSelectors.join(','))
    ).filter(el => {
      // Filter out elements that are not visible
      return el.offsetParent !== null;
    });
  }

  handleKeydown(event) {
    if (event.key !== 'Tab' || this.focusableElements.length === 0) {
      return;
    }

    const firstElement = this.focusableElements[0];
    const lastElement = this.focusableElements[this.focusableElements.length - 1];
    const isTabPressed = event.key === 'Tab';
    const isShiftPressed = event.shiftKey;

    if (isShiftPressed) {
      // Shift + Tab: move focus backwards
      if (document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      }
    } else {
      // Tab: move focus forwards
      if (document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    }
  }

  destroy() {
    if (this.isActive) {
      this.deactivate();
    }
    this.element = null;
    this.focusableElements = null;
    this.previouslyFocusedElement = null;
  }
}

// Export for use in renderer
if (typeof module !== 'undefined' && module.exports) {
  module.exports = FocusTrap;
}
