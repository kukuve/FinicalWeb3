// pages/market/index.js — Hong Kong Stock Market Module

const app = getApp();

// ─── Constants ───────────────────────────────────────────────────────────────

const PERIODS = [
  { key: '7d', label: '7D' },
  { key: '1m', label: '1M' },
  { key: '3m', label: '3M' },
  { key: 'ytd', label: 'YTD' },
  { key: '1y', label: '1Y' },
];

const PERIOD_LABELS = {
  '7d': '7-day',
  '1m': '1-month',
  '3m': '3-month',
  'ytd': 'year-to-date',
  '1y': '1-year',
};

const INDEX_META = {
  hsi:   { id: 'hsi',   name: 'HSI',       color: '#fbbf24', active: true },
  hscei: { id: 'hscei', name: 'HSCEI',      color: '#38bdf8', active: true },
  hsci:  { id: 'hsci',  name: 'HS Tech',    color: '#34d399', active: false },
  hsfe:  { id: 'hsfe',  name: 'HS Finance', color: '#f87171', active: false },
  hspe:  { id: 'hspe',  name: 'HS Prop',    color: '#c084fc', active: false },
};

// Chart layout constants
const CHART_PAD_TOP = 20;
const CHART_PAD_BOTTOM = 36;
const CHART_PAD_LEFT = 48;
const CHART_PAD_RIGHT = 16;
const EVENT_DOT_RADIUS = 5;
const TOUCH_THRESHOLD = 18; // px tolerance for touch hit-testing

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatPrice(price) {
  if (!price && price !== 0) return '--';
  return price.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function formatChange(change) {
  if (change == null) return '0.00';
  return Math.abs(change).toFixed(2);
}

function formatDate(d) {
  return d.toLocaleDateString('en-HK', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function shortDate(dateStr) {
  const d = new Date(dateStr);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mm}/${dd}`;
}

// ─── Page ─────────────────────────────────────────────────────────────────────

Page({
  data: {
    today: '',
    periods: PERIODS,
    activePeriod: '7d',
    activePeriodLabel: '7-day',
    indices: [],
    marketEvents: [],
    analysis: null,
    analysisEnabled: false,
    analysisLoading: false,
    selectedDate: '',
    sessionOpen: false,
    sessionLabel: 'Market closed',

    loading: true,
    chartLoading: false,
    error: '',

    eventTooltip: {
      show: false,
      x: 0,
      y: 0,
      date: '',
      label: '',
      detail: '',
    },
  },

  // Store for chart data (full precision, not in data-binding)
  _chartData: null,
  _canvas: null,
  _ctx: null,
  _dpr: 1,
  _canvasWidth: 0,
  _canvasHeight: 0,
  _lastTouchIdx: -1,

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  onLoad() {
    this.setData({ today: formatDate(new Date()) });
    this._computeSession();
    this._initChart();
  },

  onShow() {
    // Reload data when returning to this tab
    if (!this.data.loading) {
      this._loadData();
    }
  },

  onReady() {
    // Canvas may need re-init after render
    setTimeout(() => {
      if (this._chartData) {
        this._drawChart();
      }
    }, 300);
  },

  // ── Canvas Initialisation ─────────────────────────────────────────────────

  _initChart() {
    const query = wx.createSelectorQuery();
    query.select('#marketCanvas')
      .fields({ node: true, size: true })
      .exec((res) => {
        if (!res || !res[0] || !res[0].node) {
          console.error('[market] Canvas node not found');
          this.setData({ error: 'Canvas init failed' });
          return;
        }
        const canvas = res[0].node;
        const ctx = canvas.getContext('2d');
        const dpr = wx.getSystemInfoSync().pixelRatio;
        const width = res[0].width;
        const height = res[0].height;

        canvas.width = width * dpr;
        canvas.height = height * dpr;
        ctx.scale(dpr, dpr);

        this._canvas = canvas;
        this._ctx = ctx;
        this._dpr = dpr;
        this._canvasWidth = width;
        this._canvasHeight = height;

        // Now load data
        this._loadData();
      });
  },

  _ensureCanvasSize() {
    // Re-query canvas size (may change on orientation)
    return new Promise((resolve) => {
      const query = wx.createSelectorQuery();
      query.select('#marketCanvas')
        .fields({ node: true, size: true })
        .exec((res) => {
          if (!res || !res[0] || !res[0].node) {
            resolve(false);
            return;
          }
          const canvas = res[0].node;
          const ctx = canvas.getContext('2d');
          const dpr = wx.getSystemInfoSync().pixelRatio;
          const width = res[0].width;
          const height = res[0].height;

          canvas.width = width * dpr;
          canvas.height = height * dpr;
          ctx.scale(dpr, dpr);

          this._canvas = canvas;
          this._ctx = ctx;
          this._dpr = dpr;
          this._canvasWidth = width;
          this._canvasHeight = height;
          resolve(true);
        });
    });
  },

  // ── Data Loading ───────────────────────────────────────────────────────────

  async _loadData() {
    this.setData({ loading: true, error: '' });

    await this._loadMarketData();

    this.setData({ loading: false });
  },

  async _loadMarketData() {
    try {
      this.setData({ chartLoading: true });
      const { activePeriod } = this.data;
      const activeIdxIds = Object.values(INDEX_META)
        .filter(i => i.active)
        .map(i => i.id)
        .join(',');

      const data = await app.callApi('getHKMarketData', {
        period: activePeriod,
        indices: activeIdxIds || 'hsi,hsci',
      });

      this._chartData = data;

      // Update indices display data
      const indices = (data.indices || []).map(idx => {
        const meta = INDEX_META[idx.name] || {};
        const prices = idx.prices || [];
        const latest = prices.length > 0 ? prices[prices.length - 1] : null;
        const first = prices.length > 1 ? prices[0] : latest;
        const change = latest && first ? ((latest.value - first.value) / first.value * 100) : 0;

        return {
          id: idx.name === 'Hang Seng Index' ? 'hsi'
            : idx.name === 'H-Share Index' ? 'hscei'
            : idx.name === 'HS Tech Index' ? 'hsci'
            : idx.name === 'HS Finance Index' ? 'hsfe'
            : 'hspe',
          name: this._shortIndexName(idx.name),
          color: idx.color,
          active: true,
          latestValue: latest ? formatPrice(latest.value) : '--',
          latestChange: Math.round(change * 100) / 100,
        };
      });

      // Process events
      const marketEvents = (data.events || []).map(e => ({
        ...e,
        dateShort: shortDate(e.date),
      }));

      this.setData({ indices, marketEvents, chartLoading: false });

      // Draw chart after a frame to ensure canvas is sized
      setTimeout(() => this._drawChart(), 150);
    } catch (e) {
      console.error('[market] Failed to load market data:', e.message);
      this.setData({ error: 'Failed to load market data', chartLoading: false });
    }
  },

  // ── Analysis (user-triggered) ──────────────────────────────────────────────

  async runAnalysis() {
    if (!this.data.analysisEnabled) return;

    this.setData({ analysisLoading: true, analysis: null });

    try {
      const { activePeriod, selectedDate } = this.data;
      const data = await app.callApi('getHKMarketAnalysis', {
        period: activePeriod,
        targetDate: selectedDate || undefined,
      });
      this.setData({ analysis: data, analysisLoading: false, analysisEnabled: false });
    } catch (e) {
      console.log('[market] Analysis failed:', e.message);
      wx.showToast({ title: 'Analysis unavailable', icon: 'none' });
      this.setData({ analysisLoading: false, analysisEnabled: false });
    }
  },

  _shortIndexName(name) {
    const map = {
      'Hang Seng Index': 'HSI',
      'H-Share Index': 'HSCEI',
      'HS Tech Index': 'HS Tech',
      'HS Finance Index': 'HS Fin',
      'HS Properties': 'HS Prop',
    };
    return map[name] || name;
  },

  // ─── Chart Drawing ──────────────────────────────────────────────────────────

  _drawChart() {
    if (!this._ctx || !this._chartData) return;

    const ctx = this._ctx;
    const w = this._canvasWidth;
    const h = this._canvasHeight;
    const data = this._chartData;

    // Clear
    ctx.clearRect(0, 0, w, h);

    // Compute chart area
    const chartW = w - CHART_PAD_LEFT - CHART_PAD_RIGHT;
    const chartH = h - CHART_PAD_TOP - CHART_PAD_BOTTOM;
    if (chartW <= 0 || chartH <= 0) return;

    // Gather all active series
    const series = (data.indices || []).filter(idx => {
      const metaKey = this._idxNameToKey(idx.name);
      const meta = INDEX_META[metaKey];
      return meta && meta.active;
    });

    if (series.length === 0) return;

    // Compute global min/max across all visible series
    let globalMin = Infinity;
    let globalMax = -Infinity;
    series.forEach(s => {
      s.prices.forEach(p => {
        if (p.value < globalMin) globalMin = p.value;
        if (p.value > globalMax) globalMax = p.value;
      });
    });
    // Add padding to range
    const range = globalMax - globalMin || 1;
    globalMin -= range * 0.08;
    globalMax += range * 0.08;

    // Draw grid lines
    this._drawGrid(ctx, w, h, chartW, chartH, globalMin, globalMax);

    // Draw event markers first (under lines)
    this._drawEventMarkers(ctx, chartW, chartH, globalMin, globalMax, series[0]);

    // Draw each line series
    series.forEach(s => {
      this._drawLine(ctx, s, chartW, chartH, globalMin, globalMax);
    });
  },

  _drawGrid(ctx, w, h, chartW, chartH, yMin, yMax) {
    const gridLines = 5;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 0.5;

    for (let i = 0; i <= gridLines; i++) {
      const y = CHART_PAD_TOP + (chartH / gridLines) * i;
      ctx.beginPath();
      ctx.moveTo(CHART_PAD_LEFT, y);
      ctx.lineTo(CHART_PAD_LEFT + chartW, y);
      ctx.stroke();
    }

    // Y-axis labels
    ctx.fillStyle = '#475569';
    ctx.font = '10px -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (let i = 0; i <= gridLines; i++) {
      const y = CHART_PAD_TOP + (chartH / gridLines) * i;
      const val = yMax - ((yMax - yMin) / gridLines) * i;
      ctx.fillText(formatPrice(val), CHART_PAD_LEFT - 6, y);
    }
  },

  _drawLine(ctx, series, chartW, chartH, yMin, yMax) {
    const prices = series.prices;
    if (prices.length < 2) return;

    const color = series.color || '#38bdf8';
    const range = yMax - yMin;

    // Compute x positions
    const xStep = prices.length > 1 ? chartW / (prices.length - 1) : chartW;

    // Draw filled area
    ctx.beginPath();
    const firstX = CHART_PAD_LEFT;
    const firstY = CHART_PAD_TOP + chartH - ((prices[0].value - yMin) / range) * chartH;
    ctx.moveTo(firstX, CHART_PAD_TOP + chartH);

    prices.forEach((p, i) => {
      const x = CHART_PAD_LEFT + xStep * i;
      const y = CHART_PAD_TOP + chartH - ((p.value - yMin) / range) * chartH;
      ctx.lineTo(x, y);
    });

    const lastX = CHART_PAD_LEFT + xStep * (prices.length - 1);
    ctx.lineTo(lastX, CHART_PAD_TOP + chartH);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, CHART_PAD_TOP, 0, CHART_PAD_TOP + chartH);
    grad.addColorStop(0, color + '30');
    grad.addColorStop(1, color + '00');
    ctx.fillStyle = grad;
    ctx.fill();

    // Draw line
    ctx.beginPath();
    prices.forEach((p, i) => {
      const x = CHART_PAD_LEFT + xStep * i;
      const y = CHART_PAD_TOP + chartH - ((p.value - yMin) / range) * chartH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Draw last point dot
    const lastPtX = CHART_PAD_LEFT + xStep * (prices.length - 1);
    const lastPtY = CHART_PAD_TOP + chartH - ((prices[prices.length - 1].value - yMin) / range) * chartH;
    ctx.beginPath();
    ctx.arc(lastPtX, lastPtY, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // X-axis date labels (show ~5 labels)
    const labelCount = Math.min(5, prices.length);
    const labelInterval = Math.max(1, Math.floor(prices.length / labelCount));

    ctx.fillStyle = '#475569';
    ctx.font = '9px -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    for (let i = 0; i < prices.length; i += labelInterval) {
      const x = CHART_PAD_LEFT + xStep * i;
      const label = shortDate(prices[i].date);
      ctx.fillText(label, x, CHART_PAD_TOP + chartH + 8);
    }

    // Always show last date
    if (prices.length > 1 && (prices.length - 1) % labelInterval !== 0) {
      const lx = CHART_PAD_LEFT + xStep * (prices.length - 1);
      const label = shortDate(prices[prices.length - 1].date);
      ctx.fillText(label, lx, CHART_PAD_TOP + chartH + 8);
    }
  },

  _drawEventMarkers(ctx, chartW, chartH, yMin, yMax, referenceSeries) {
    const events = this._chartData?.events || [];
    if (!referenceSeries || !referenceSeries.prices) return;

    const range = yMax - yMin;
    const xStep = referenceSeries.prices.length > 1
      ? chartW / (referenceSeries.prices.length - 1)
      : chartW;

    events.forEach(evt => {
      // Find nearest data point
      let bestIdx = -1;
      let bestDiff = Infinity;
      referenceSeries.prices.forEach((p, i) => {
        const diff = Math.abs(new Date(p.date) - new Date(evt.date));
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      });

      if (bestIdx < 0) return;

      const x = CHART_PAD_LEFT + xStep * bestIdx;
      const val = referenceSeries.prices[bestIdx].value;
      const y = CHART_PAD_TOP + chartH - ((val - yMin) / range) * chartH;

      const color = evt.impact === 'positive' ? '#34d399'
        : evt.impact === 'negative' ? '#f87171' : '#fbbf24';

      // Vertical dashed line
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(x, CHART_PAD_TOP);
      ctx.lineTo(x, CHART_PAD_TOP + chartH);
      ctx.strokeStyle = color + '40';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.setLineDash([]);

      // Dot marker
      ctx.beginPath();
      ctx.arc(x, y, EVENT_DOT_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Store event draw data for hit testing
      evt._drawX = x;
      evt._drawY = y;
      evt._priceIdx = bestIdx;
    });
  },

  // ─── Interactions ───────────────────────────────────────────────────────────

  switchPeriod(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.activePeriod) return;
    this.setData({
      activePeriod: key,
      activePeriodLabel: PERIOD_LABELS[key] || key,
      analysis: null,
      analysisEnabled: false,
      selectedDate: '',
    });
    this._loadMarketData();
  },

  toggleIndex(e) {
    const id = e.currentTarget.dataset.id;
    if (INDEX_META[id]) {
      INDEX_META[id].active = !INDEX_META[id].active;
    }
    // Reload with updated active indices
    this._loadMarketData();
  },

  showEventDetail(e) {
    const evt = e.currentTarget.dataset.event;
    wx.showModal({
      title: evt.date,
      content: `${evt.label}\n\n${evt.detail || ''}`,
      showCancel: false,
      confirmText: 'Got it',
    });
  },

  // ── Canvas Touch Handling ─────────────────────────────────────────────────

  onCanvasTouch(e) {
    if (!this._chartData) return;
    this._handleTouch(e);
    // Enable analysis on any chart interaction
    if (!this.data.analysisEnabled && e.touches?.[0]) {
      this.setData({ analysisEnabled: true });
    }
  },

  onCanvasTouchMove(e) {
    if (!this._chartData) return;
    this._handleTouch(e);
    // Keep analysis enabled during drag
    if (!this.data.analysisEnabled && e.touches?.[0]) {
      this.setData({ analysisEnabled: true });
    }
  },

  onCanvasTouchEnd() {
    this.setData({
      eventTooltip: { show: false, x: 0, y: 0, date: '', label: '', detail: '' },
    });
    this._lastTouchIdx = -1;
  },

  _handleTouch(e) {
    const evt = e.touches?.[0] || e.changedTouches?.[0];
    if (!evt) return;

    const events = this._chartData?.events || [];
    if (events.length === 0) return;

    // Find nearest event marker
    let nearest = null;
    let nearestDist = Infinity;

    events.forEach(evtData => {
      if (evtData._drawX == null || evtData._drawY == null) return;
      const dx = evt.x - evtData._drawX;
      const dy = evt.y - evtData._drawY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < nearestDist && dist < TOUCH_THRESHOLD * 2) {
        nearestDist = dist;
        nearest = evtData;
      }
    });

    if (nearest && nearest._priceIdx !== this._lastTouchIdx) {
      this._lastTouchIdx = nearest._priceIdx;
      // Store selected date for analysis
      this.setData({ selectedDate: nearest.date, analysisEnabled: true });
      // Position tooltip above the marker
      const tooltipX = Math.max(10, Math.min(this._canvasWidth - 170, nearest._drawX - 85));
      const tooltipY = Math.max(10, nearest._drawY - 110);

      this.setData({
        eventTooltip: {
          show: true,
          x: tooltipX,
          y: tooltipY,
          date: nearest.date,
          label: nearest.label,
          detail: nearest.detail || '',
        },
      });

      // Haptic feedback
      wx.vibrateShort({ type: 'light' }).catch(() => {});
    } else if (!nearest) {
      this.setData({
        eventTooltip: { show: false, x: 0, y: 0, date: '', label: '', detail: '' },
      });
      this._lastTouchIdx = -1;
    }
  },

  // ─── Helpers ────────────────────────────────────────────────────────────────

  _computeSession() {
    const now = new Date();
    const dayOfWeek = now.getDay();
    const utcHour = now.getUTCHours();
    const hktHour = (utcHour + 8) % 24;
    const marketOpen = dayOfWeek >= 1 && dayOfWeek <= 5 && hktHour >= 9 && hktHour < 16;
    const lunchBreak = hktHour >= 12 && hktHour < 13;
    const label = !marketOpen
      ? 'Market closed'
      : lunchBreak
        ? 'Lunch break'
        : 'Market open';
    this.setData({ sessionOpen: marketOpen && !lunchBreak, sessionLabel: label });
  },

  _idxNameToKey(name) {
    const map = {
      'Hang Seng Index': 'hsi',
      'H-Share Index': 'hscei',
      'HS Tech Index': 'hsci',
      'HS Finance Index': 'hsfe',
      'HS Properties': 'hspe',
    };
    return map[name] || '';
  },
});
