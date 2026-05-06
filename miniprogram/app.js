// app.js — Finical HK Stock & Web3 Daily Intelligence Capsule
App({
  onLaunch: function () {
    this.globalData = {
      // Fill in your WeChat CloudBase environment ID.
      // Find it in WeChat DevTools → Cloud Development → Environments.
      env: '',

      // App meta
      appName: 'Finical',
      version: '1.0.0',

      // Cache keys
      CACHE_CAPSULES: 'finical_capsules',
      CACHE_BRIEFING: 'finical_briefing',
      CACHE_SNAPSHOT: 'finical_snapshot',
      CACHE_TTL_MS: 30 * 60 * 1000, // 30 minutes
    };

    if (!wx.cloud) {
      console.error('[Finical] wx.cloud not available. Use base library >= 2.2.3');
    } else {
      wx.cloud.init({
        env: this.globalData.env,
        traceUser: true,
      });
      console.log('[Finical] Cloud SDK initialised, env:', this.globalData.env || '(not set)');
    }
  },

  /**
   * Call a Finical cloud function.
   * @param {string} type   — action type
   * @param {object} params — extra parameters
   * @returns {Promise<any>}
   */
  callApi(type, params = {}) {
    return wx.cloud
      .callFunction({
        name: 'finicalApi',
        data: { type, ...params },
        timeout: 60000,
      })
      .then(res => {
        const result = res.result;
        if (!result.success) throw new Error(result.error || 'API error');
        return result.data;
      });
  },
});

