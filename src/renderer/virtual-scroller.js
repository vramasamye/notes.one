/**
 * Virtual Scroller for rendering large lists efficiently
 * Only renders visible items + buffer to improve performance
 * Enhanced with DOM recycling and RAF batching
 */
class VirtualScroller {
  constructor(options) {
    this.container = options.container; // Scrollable container
    this.itemHeight = options.itemHeight || 200; // Estimated item height
    this.buffer = options.buffer || 3; // Number of items to render above/below viewport
    this.renderItem = options.renderItem; // Function to render each item
    this.items = [];
    this.renderedRange = { start: 0, end: 0 };
    this.scrollRAF = null;

    // DOM recycling pool
    this.recyclePool = [];
    this.activeNodes = new Map(); // Map of index -> DOM node
    this.maxPoolSize = 20; // Maximum nodes to keep in pool

    this.setupContainer();
    this.attachScrollListener();
  }

  setupContainer() {
    // Create spacer elements for virtual height
    this.topSpacer = document.createElement('div');
    this.bottomSpacer = document.createElement('div');
    this.viewport = document.createElement('div');

    this.viewport.className = 'virtual-viewport';
    this.topSpacer.className = 'virtual-spacer-top';
    this.bottomSpacer.className = 'virtual-spacer-bottom';

    // Clear and setup container
    this.container.innerHTML = '';
    this.container.appendChild(this.topSpacer);
    this.container.appendChild(this.viewport);
    this.container.appendChild(this.bottomSpacer);
  }

  attachScrollListener() {
    this.container.addEventListener('scroll', () => {
      if (this.scrollRAF) {
        cancelAnimationFrame(this.scrollRAF);
      }
      this.scrollRAF = requestAnimationFrame(() => {
        this.updateVisibleRange();
      });
    });
  }

  setItems(items) {
    this.items = items;
    this.updateVisibleRange();
  }

  getVisibleRange() {
    const scrollTop = this.container.scrollTop;
    const viewportHeight = this.container.clientHeight;

    // Calculate which items are visible
    const startIndex = Math.max(0, Math.floor(scrollTop / this.itemHeight) - this.buffer);
    const endIndex = Math.min(
      this.items.length,
      Math.ceil((scrollTop + viewportHeight) / this.itemHeight) + this.buffer
    );

    return { start: startIndex, end: endIndex };
  }

  updateVisibleRange() {
    const newRange = this.getVisibleRange();

    // Only re-render if range changed significantly
    if (newRange.start === this.renderedRange.start &&
        newRange.end === this.renderedRange.end) {
      return;
    }

    this.renderedRange = newRange;
    this.render();
  }

  render() {
    const { start, end } = this.renderedRange;

    // Update spacers
    this.topSpacer.style.height = `${start * this.itemHeight}px`;
    this.bottomSpacer.style.height = `${(this.items.length - end) * this.itemHeight}px`;

    // Recycle nodes that are no longer visible
    const newActiveNodes = new Map();
    const fragment = document.createDocumentFragment();

    // Render visible items with DOM recycling
    for (let i = start; i < end; i++) {
      if (this.items[i]) {
        let itemElement;

        // Try to reuse existing node
        if (this.activeNodes.has(i)) {
          itemElement = this.activeNodes.get(i);
        } else {
          // Try to recycle from pool
          itemElement = this.getRecycledNode();

          if (!itemElement) {
            // Create new node
            itemElement = this.renderItem(this.items[i], i);
          } else {
            // Update recycled node
            this.updateNode(itemElement, this.items[i], i);
          }
        }

        if (itemElement) {
          newActiveNodes.set(i, itemElement);
          fragment.appendChild(itemElement);
        }
      }
    }

    // Recycle old nodes
    this.activeNodes.forEach((node, index) => {
      if (!newActiveNodes.has(index)) {
        this.recycleNode(node);
      }
    });

    this.activeNodes = newActiveNodes;

    // Clear and update viewport
    this.viewport.innerHTML = '';
    this.viewport.appendChild(fragment);
  }

  /**
   * Get a recycled node from the pool
   * @returns {HTMLElement|null}
   */
  getRecycledNode() {
    return this.recyclePool.pop() || null;
  }

  /**
   * Add a node to the recycle pool
   * @param {HTMLElement} node
   */
  recycleNode(node) {
    if (this.recyclePool.length < this.maxPoolSize) {
      // Clear event listeners and reset state
      const clone = node.cloneNode(true);
      this.recyclePool.push(clone);
    }
  }

  /**
   * Update an existing node with new data
   * @param {HTMLElement} node
   * @param {Object} item
   * @param {number} index
   */
  updateNode(node, item, index) {
    // Re-render the node content
    const newNode = this.renderItem(item, index);
    if (newNode && node) {
      node.innerHTML = newNode.innerHTML;
      node.className = newNode.className;
      node.dataset.index = index;
    }
  }

  scrollToIndex(index) {
    const scrollTop = index * this.itemHeight;
    this.container.scrollTop = scrollTop;
  }

  updateItemHeight(newHeight) {
    this.itemHeight = newHeight;
    this.updateVisibleRange();
  }

  destroy() {
    if (this.scrollRAF) {
      cancelAnimationFrame(this.scrollRAF);
    }

    // Clean up DOM recycling
    this.recyclePool = [];
    this.activeNodes.clear();

    this.container.innerHTML = '';
  }
}

// Export for use in renderer
if (typeof module !== 'undefined' && module.exports) {
  module.exports = VirtualScroller;
}
