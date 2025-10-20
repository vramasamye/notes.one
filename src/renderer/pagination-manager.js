/**
 * Pagination Manager
 * Handles lazy loading and infinite scroll for notes
 */
class PaginationManager {
  constructor(options = {}) {
    this.pageSize = options.pageSize || 50;
    this.currentPage = 0;
    this.totalCount = 0;
    this.isLoading = false;
    this.hasMore = true;
    this.loadedItems = [];
    this.observer = null;

    // Callbacks
    this.onLoadMore = options.onLoadMore || (() => {});
    this.onStateChange = options.onStateChange || (() => {});
  }

  /**
   * Initialize pagination with initial data
   * @param {Array} items - Initial items
   * @param {number} totalCount - Total count of all items
   */
  initialize(items, totalCount) {
    this.loadedItems = items;
    this.totalCount = totalCount;
    this.currentPage = 1;
    this.hasMore = items.length < totalCount;
    this.notifyStateChange();
  }

  /**
   * Setup Intersection Observer for infinite scroll
   * @param {HTMLElement} triggerElement - Element that triggers load more
   */
  setupInfiniteScroll(triggerElement) {
    if (!triggerElement) {
      console.warn('Pagination: No trigger element provided for infinite scroll');
      return;
    }

    // Cleanup existing observer
    this.cleanup();

    const options = {
      root: null, // viewport
      rootMargin: '100px', // Start loading 100px before reaching trigger
      threshold: 0.1
    };

    this.observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting && this.hasMore && !this.isLoading) {
          this.loadNextPage();
        }
      });
    }, options);

    this.observer.observe(triggerElement);
  }

  /**
   * Load the next page of items
   * @returns {Promise<{items: Array, totalCount: number}>}
   */
  async loadNextPage() {
    if (this.isLoading || !this.hasMore) {
      return { items: [], totalCount: this.totalCount };
    }

    this.isLoading = true;
    this.notifyStateChange();

    try {
      const offset = this.currentPage * this.pageSize;
      const result = await this.onLoadMore(this.pageSize, offset);

      if (result && result.items) {
        this.loadedItems = [...this.loadedItems, ...result.items];
        this.totalCount = result.totalCount || this.totalCount;
        this.currentPage++;
        this.hasMore = this.loadedItems.length < this.totalCount;
      }

      return result;
    } catch (error) {
      console.error('Pagination: Error loading next page', error);
      throw error;
    } finally {
      this.isLoading = false;
      this.notifyStateChange();
    }
  }

  /**
   * Reset pagination to initial state
   */
  reset() {
    this.currentPage = 0;
    this.totalCount = 0;
    this.loadedItems = [];
    this.hasMore = true;
    this.isLoading = false;
    this.notifyStateChange();
  }

  /**
   * Get current state
   * @returns {Object} Current pagination state
   */
  getState() {
    return {
      currentPage: this.currentPage,
      pageSize: this.pageSize,
      totalCount: this.totalCount,
      loadedCount: this.loadedItems.length,
      hasMore: this.hasMore,
      isLoading: this.isLoading,
      items: this.loadedItems
    };
  }

  /**
   * Notify state change to listeners
   */
  notifyStateChange() {
    if (this.onStateChange) {
      this.onStateChange(this.getState());
    }
  }

  /**
   * Cleanup resources
   */
  cleanup() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }

  /**
   * Update page size
   * @param {number} newPageSize - New page size
   */
  setPageSize(newPageSize) {
    this.pageSize = newPageSize;
  }

  /**
   * Get loaded items
   * @returns {Array} All currently loaded items
   */
  getItems() {
    return this.loadedItems;
  }

  /**
   * Check if more items can be loaded
   * @returns {boolean} True if more items available
   */
  canLoadMore() {
    return this.hasMore && !this.isLoading;
  }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = PaginationManager;
}
