// pages/feed/index.js — Finical Daily Feed Page

const app = getApp();

// ─── Constants ───────────────────────────────────────────────────────────────

const TABS = [
  { key: 'all', label: 'All', domain: '', count: 0 },
  { key: 'hk', label: '🇭🇰 HK Stock', domain: 'HKStock', count: 0 },
  { key: 'web3', label: '⛓ Web3', domain: 'Web3', count: 0 },
];

const PAGE_SIZE = 20;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatPrice(price) {
  if (!price && price !== 0) return '—';
  if (price >= 1000) return price.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (price >= 1) return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return price.toPrecision(4);
}

function formatChange(change) {
  if (change == null) return '0.00';
  return Math.abs(change).toFixed(2);
}

function timeAgo(dateVal) {
  const now = Date.now();
  const ts = dateVal instanceof Date ? dateVal.getTime() : new Date(dateVal).getTime();
  const diff = now - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatDate(d) {
  return d.toLocaleDateString('en-HK', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function processCapsules(items) {
  return items.map(c => ({
    ...c,
    timeAgo: timeAgo(c.published_at || c.created_at),
  }));
}

function processSnapshot(snapshot) {
  if (!snapshot || !snapshot.coins) return { coins: [] };
  return {
    ...snapshot,
    coins: snapshot.coins.map(c => ({
      ...c,
      priceFormatted: formatPrice(c.price_usd),
      changeFormatted: formatChange(c.change_24h),
    })),
  };
}

// ─── Page ─────────────────────────────────────────────────────────────────────

Page({
  data: {
    today: '',
    tabs: TABS,
    activeTab: 'all',

    capsules: [],
    briefing: null,
    briefingPreview: '',
    snapshot: { coins: [] },
    stats: {},

    loading: false,
    refreshing: false,
    loadingMore: false,
    hasMore: true,
    currentPage: 1,
  },

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  onLoad() {
    this.setData({ today: formatDate(new Date()) });
    this.initialLoad();
  },

  onShow() {
    // Refresh time-ago labels every time the page is shown
    this._refreshTimeAgo();
  },

  // ── Data Loading ───────────────────────────────────────────────────────────

  async initialLoad() {
    this.setData({ loading: true, capsules: [], currentPage: 1, hasMore: true });

    await Promise.all([
      this.loadBriefing(),
      this.loadSnapshot(),
      this.loadStats(),
      this.loadCapsules(true),
    ]);

    this.setData({ loading: false });
  },

  async loadBriefing() {
    try {
      const data = await app.callApi('getDailyBriefing');
      const preview = data.content
        ? data.content.replace(/\n/g, ' ').substring(0, 100) + '…'
        : '';
      this.setData({ briefing: data, briefingPreview: preview });
    } catch (e) {
      // Briefing may not exist yet — that's OK
      console.log('[feed] No briefing available yet');
    }
  },

  async loadSnapshot() {
    try {
      const data = await app.callApi('getMarketSnapshot');
      this.setData({ snapshot: processSnapshot(data) });
    } catch (e) {
      console.log('[feed] No snapshot available');
    }
  },

  async loadStats() {
    try {
      const data = await app.callApi('getStats');
      // Update tab counts
      const tabs = this.data.tabs.map(t => {
        if (t.key === 'all')   return { ...t, count: data.totalToday || 0 };
        if (t.key === 'hk')    return { ...t, count: data.hkStockCount || 0 };
        if (t.key === 'web3')  return { ...t, count: data.web3Count || 0 };
        return t;
      });
      this.setData({ stats: data, tabs });
    } catch (e) {
      console.log('[feed] Stats unavailable');
    }
  },

  async loadCapsules(reset = false) {
    const { activeTab, currentPage, capsules } = this.data;
    const domainMap = { all: '', hk: 'HKStock', web3: 'Web3' };
    const domain = domainMap[activeTab] || '';

    if (reset) {
      this.setData({ capsules: [], currentPage: 1, hasMore: true });
    }

    try {
      const page = reset ? 1 : currentPage;
      const data = await app.callApi('getCapsules', { domain, page, limit: PAGE_SIZE });

      const processed = processCapsules(data.items || []);
      const merged = reset ? processed : [...capsules, ...processed];

      this.setData({
        capsules: merged,
        currentPage: page + 1,
        hasMore: data.hasMore,
      });
    } catch (e) {
      console.error('[feed] Failed to load capsules:', e.message);
      wx.showToast({ title: 'Failed to load feed', icon: 'none' });
    }
  },

  // ── Interactions ───────────────────────────────────────────────────────────

  switchTab(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.activeTab) return;
    this.setData({ activeTab: key, loading: true });
    this.loadCapsules(true).finally(() => this.setData({ loading: false }));
  },

  async onRefresh() {
    this.setData({ refreshing: true });
    await this.initialLoad();
    this.setData({ refreshing: false });
  },

  async onScrollToLower() {
    if (this.data.loadingMore || !this.data.hasMore) return;
    this.setData({ loadingMore: true });
    await this.loadCapsules(false);
    this.setData({ loadingMore: false });
  },

  goToDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: `/pages/detail/index?id=${id}` });
  },

  goToBriefing() {
    wx.switchTab({ url: '/pages/briefing/index' });
  },

  // ── Private ────────────────────────────────────────────────────────────────

  _refreshTimeAgo() {
    const updated = this.data.capsules.map(c => ({
      ...c,
      timeAgo: timeAgo(c.published_at || c.created_at),
    }));
    this.setData({ capsules: updated });
  },
});
