// pages/detail/index.js — Capsule Detail Page

const app = getApp();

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

Page({
  data: {
    capsule: null,
    timeAgo: '',
    loading: true,
  },

  onLoad(options) {
    const { id } = options;
    if (!id) {
      this.setData({ loading: false });
      return;
    }
    this._loadCapsule(id);
  },

  async _loadCapsule(id) {
    this.setData({ loading: true });
    try {
      const data = await app.callApi('getCapsuleById', { id });
      this.setData({
        capsule: data,
        timeAgo: timeAgo(data.published_at || data.created_at),
        loading: false,
      });
      // Update navigation title with truncated title
      wx.setNavigationBarTitle({
        title: data.title ? data.title.substring(0, 24) + '…' : 'Capsule',
      });
    } catch (e) {
      console.error('[detail] Failed to load capsule:', e.message);
      this.setData({ loading: false });
    }
  },

  copySourceLink() {
    const url = this.data.capsule?.source_url;
    if (!url) {
      wx.showToast({ title: 'No source link', icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: url,
      success: () => {
        wx.showToast({ title: 'Link copied!', icon: 'success', duration: 1500 });
      },
    });
  },

  shareCard() {
    const { capsule } = this.data;
    if (!capsule) return;
    wx.showShareMenu({
      withShareTicket: true,
      menus: ['shareAppMessage'],
    });
  },

  onShareAppMessage() {
    const { capsule } = this.data;
    return {
      title: capsule?.title || 'Finical Capsule',
      path: `/pages/detail/index?id=${capsule?._id}`,
    };
  },

  goBack() {
    wx.navigateBack();
  },
});
