// pages/briefing/index.js — Daily Briefing Page

const app = getApp();

function formatPrice(price) {
  if (!price && price !== 0) return '—';
  if (price >= 1000) return price.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (price >= 1) return price.toFixed(2);
  return price.toPrecision(4);
}

function formatChange(c) {
  return c != null ? Math.abs(c).toFixed(2) : '0.00';
}

function processSnapshot(snapshot) {
  if (!snapshot || !snapshot.coins) return { coins: [] };
  return {
    ...snapshot,
    coins: snapshot.coins.slice(0, 8).map(c => ({
      ...c,
      priceFormatted: formatPrice(c.price_usd),
      changeFormatted: formatChange(c.change_24h),
    })),
  };
}

Page({
  data: {
    briefing: null,
    briefingDate: '',
    topCapsules: [],
    snapshot: { coins: [] },
    loading: true,

    triggering: false,
    generatingBriefing: false,
    triggeringSnapshot: false,
  },

  onLoad() {
    this._load();
  },

  onShow() {
    // Refresh when navigated back to
    if (!this.data.loading) this._load();
  },

  async _load() {
    this.setData({ loading: true });
    await Promise.all([
      this._loadBriefing(),
      this._loadSnapshot(),
    ]);
    this.setData({ loading: false });
  },

  async _loadBriefing() {
    try {
      const data = await app.callApi('getDailyBriefing');
      const dateStr = data.date || new Date().toISOString().split('T')[0];
      const d = new Date(dateStr);
      const dateLabel = d.toLocaleDateString('en-HK', {
        weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
      });

      this.setData({ briefing: data, briefingDate: dateLabel });

      // Load top capsules referenced by briefing
      if (data.top_capsule_ids && data.top_capsule_ids.length > 0) {
        await this._loadTopCapsules(data.top_capsule_ids);
      }
    } catch (e) {
      console.log('[briefing] No briefing yet:', e.message);
      const d = new Date();
      this.setData({
        briefingDate: d.toLocaleDateString('en-HK', {
          weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
        }),
      });
    }
  },

  async _loadTopCapsules(ids) {
    try {
      // Fetch each capsule
      const results = await Promise.allSettled(
        ids.slice(0, 5).map(id => app.callApi('getCapsuleById', { id }))
      );
      const capsules = results
        .filter(r => r.status === 'fulfilled')
        .map(r => r.value);
      this.setData({ topCapsules: capsules });
    } catch (e) {
      console.log('[briefing] Could not load top capsules');
    }
  },

  async _loadSnapshot() {
    try {
      const data = await app.callApi('getMarketSnapshot');
      this.setData({ snapshot: processSnapshot(data) });
    } catch (e) {
      console.log('[briefing] No snapshot');
    }
  },

  // ── Admin Actions ──────────────────────────────────────────────────────────

  async triggerAggregation() {
    this.setData({ triggering: true });
    wx.showLoading({ title: 'AI Processing...', mask: true });

    try {
      const result = await app.callApi('triggerAggregation');

      console.log('Aggregation complete', result);

      const saved = result?.savedCount ?? 0;
      const hk = result?.hkCount ?? 0;
      const web3 = result?.web3Count ?? 0;
      const failed = (result?.sources || []).filter(s => !s.ok).map(s => s.name);
      const totalSources = (result?.sources || []).length;
      const allFailed = failed.length === totalSources && totalSources > 0;

      if (allFailed) {
        wx.showToast({
          title: `All ${failed.length} sources failed`,
          icon: 'error',
          duration: 3000,
        });
      } else if (saved === 0) {
        const failNote = failed.length ? ` (${failed.join(', ')} down)` : '';
        wx.showToast({
          title: `No new articles${failNote}`.substring(0, 28),
          icon: 'none',
          duration: 3000,
        });
      } else {
        const failNote = failed.length ? ` - ${failed.join(', ')} failed` : '';
        wx.showToast({
          title: `${saved} saved | HK:${hk} Web3:${web3}${failNote}`.substring(0, 28),
          icon: 'success',
          duration: 3000,
        });
      }
      setTimeout(() => this._load(), 3100);

    } catch (err) {
      console.error('Aggregation failed or timed out', err);
      wx.showToast({
        title: err.message?.includes('timeout')
          ? 'Timed out - check feed for partial results'
          : 'Failed! Please retry',
        icon: 'none',
        duration: 4000,
      });
    } finally {
      wx.hideLoading();
      this.setData({ triggering: false });
    }
  },

  async triggerBriefing() {
    this.setData({ generatingBriefing: true });
    wx.showLoading({ title: 'Generating briefing…', mask: true });
    try {
      await app.callApi('triggerBriefing');
      wx.showToast({ title: 'Briefing generated!', icon: 'success', duration: 2000 });
      setTimeout(() => this._load(), 2100);
    } catch (e) {
      wx.showToast({ title: e.message || 'Briefing failed', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ generatingBriefing: false });
    }
  },

  async triggerSnapshot() {
    this.setData({ triggeringSnapshot: true });
    wx.showLoading({ title: 'Refreshing prices…', mask: true });
    try {
      await app.callApi('triggerSnapshot');
      wx.showToast({ title: 'Prices updated!', icon: 'success', duration: 2000 });
      setTimeout(() => this._loadSnapshot(), 2100);
    } catch (e) {
      wx.showToast({ title: e.message || 'Snapshot failed', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ triggeringSnapshot: false });
    }
  },

  // ── Navigation ─────────────────────────────────────────────────────────────

  goToDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: `/pages/detail/index?id=${id}` });
  },
});
