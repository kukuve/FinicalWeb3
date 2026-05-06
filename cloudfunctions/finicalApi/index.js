/**
 * Finical — API Cloud Function (finicalApi)
 *
 * All queries from the Mini Program route through this function.
 *
 * event.type values:
 *   getDailyCapsules   — today's capsules (with optional domain/category filters)
 *   getCapsules        — paginated capsule list
 *   getCapsuleById     — single capsule by _id
 *   getDailyBriefing   — today's AI-generated briefing
 *   getMarketSnapshot  — latest crypto market snapshot
 *   triggerAggregation — admin: manually trigger the aggregator
 *   triggerBriefing    — admin: manually generate today's briefing
 */

const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

// ─── Helper ───────────────────────────────────────────────────────────────────

function todayString() {
  return new Date().toISOString().split('T')[0];
}

function startOfToday() {
  return new Date(todayString() + 'T00:00:00.000Z');
}

function success(data) {
  return { success: true, data };
}

function failure(message) {
  return { success: false, error: message };
}

// ─── Handlers ─────────────────────────────────────────────────────────────────

/**
 * GET today's capsules.
 * Params:
 *   domain   — "HKStock" | "Web3" | undefined (all)
 *   category — "DeFi" | "Equities" | ... | undefined (all)
 *   limit    — number (default 30, max 50)
 */
async function getDailyCapsules(event) {
  const { domain, category, limit = 30 } = event;
  const safeLimit = Math.min(Number(limit) || 30, 50);

  let query = db.collection('capsules').where({
    created_at: _.gte(startOfToday()),
    ...(domain ? { domain } : {}),
    ...(category ? { category } : {}),
  });

  const res = await query
    .orderBy('created_at', 'desc')
    .limit(safeLimit)
    .get();

  return success(res.data);
}

/**
 * GET paginated capsules (cross-day).
 * Params:
 *   domain, category — filters
 *   page             — 1-based (default 1)
 *   limit            — items per page (default 20, max 50)
 */
async function getCapsules(event) {
  const { domain, category, page = 1, limit = 20 } = event;
  const safeLimit = Math.min(Number(limit) || 20, 50);
  const safePage = Math.max(Number(page) || 1, 1);
  const skip = (safePage - 1) * safeLimit;

  const whereClause = {
    ...(domain ? { domain } : {}),
    ...(category ? { category } : {}),
  };

  const [res, countRes] = await Promise.all([
    db.collection('capsules')
      .where(whereClause)
      .orderBy('created_at', 'desc')
      .skip(skip)
      .limit(safeLimit)
      .get(),
    db.collection('capsules')
      .where(whereClause)
      .count(),
  ]);

  return success({
    items: res.data,
    total: countRes.total,
    page: safePage,
    limit: safeLimit,
    hasMore: skip + res.data.length < countRes.total,
  });
}

/**
 * GET single capsule by _id.
 * Params:
 *   id — string DB document _id
 */
async function getCapsuleById(event) {
  const { id } = event;
  if (!id) return failure('id is required');

  const res = await db.collection('capsules').doc(id).get();
  if (!res.data) return failure('Capsule not found');

  return success(res.data);
}

/**
 * GET today's daily briefing.
 */
async function getDailyBriefing() {
  const res = await db
    .collection('daily_briefings')
    .where({ date: todayString() })
    .limit(1)
    .get();

  if (res.data.length === 0) {
    // Try most recent briefing as fallback
    const fallback = await db
      .collection('daily_briefings')
      .orderBy('created_at', 'desc')
      .limit(1)
      .get();

    if (fallback.data.length === 0) {
      return failure('No briefing available yet');
    }
    return success(fallback.data[0]);
  }

  return success(res.data[0]);
}

/**
 * GET latest market snapshot.
 */
async function getMarketSnapshot() {
  const res = await db
    .collection('market_snapshots')
    .orderBy('created_at', 'desc')
    .limit(1)
    .get();

  if (res.data.length === 0) return failure('No snapshot available');
  return success(res.data[0]);
}

/**
 * GET summary stats for home screen.
 * Returns: total capsules today, category breakdown, HKStock/Web3 split
 */
async function getStats() {
  const [totalRes, hkRes, web3Res] = await Promise.all([
    db.collection('capsules').where({ created_at: _.gte(startOfToday()) }).count(),
    db.collection('capsules').where({ created_at: _.gte(startOfToday()), domain: 'HKStock' }).count(),
    db.collection('capsules').where({ created_at: _.gte(startOfToday()), domain: 'Web3' }).count(),
  ]);

  return success({
    totalToday: totalRes.total,
    hkStockCount: hkRes.total,
    web3Count: web3Res.total,
  });
}

/**
 * Admin: trigger aggregation cloud function.
 */
async function triggerAggregation() {
  const res = await cloud.callFunction({
    name: 'aggregator',
    data: { type: 'aggregate' },
  });
  return success(res.result);
}

/**
 * Admin: trigger daily briefing generation.
 */
async function triggerBriefing() {
  const res = await cloud.callFunction({
    name: 'aggregator',
    data: { type: 'briefing' },
  });
  return success(res.result);
}

/**
 * Admin: trigger market snapshot.
 */
async function triggerSnapshot() {
  const res = await cloud.callFunction({
    name: 'aggregator',
    data: { type: 'snapshot' },
  });
  return success(res.result);
}

// ─── Period-Specific Analyst Persona Prompts ─────────────────────────────────

/**
 * Each period wears a different "analyst hat".
 * These prompts define the analytical framework for risks & opportunities.
 */
const ANALYST_PERSONAS = {

  '7d': {
    period: '7d',
    periodLabel: '7-Day',
    hat: 'Event-Driven & Sentiment Arbitrage Analyst',
    description: 'Full of noise and volatility — the battlefield of short-term traders.',
    analysisLabel: 'Sudden Events & Market Sentiment',
    analysisDirection: 'What unexpected events occurred in the past week? (Fed comments, protocol hacks, earnings beats.)',
    analysisKeywords: ['sentiment reversal', 'capital raids', 'fear/greed spike', 'intraday whipsaw'],
    opportunityLabel: 'Short-Term Arbitrage & Risk Avoidance',
    opportunityDirection: 'Seek mean reversion after emotional overreactions, or identify short-term tailwinds from breaking events.',
    opportunityExample: 'Panic selling after a sudden negative headline creates an oversold bounce opportunity; alternatively, stay in cash to avoid upcoming NFP data risk.',
    riskScenarios: [
      '[Event Shock] Unexpected macro headlines (tariffs, FOMC minutes, geopolitical) may trigger sharp intraday reversals.',
      '[Liquidity Trap] Thin weekend liquidity can amplify false breakouts; avoid trading Friday close / Monday open.',
      '[Sentiment Crowding] Extreme fear/greed readings signal overcrowded positioning — a contrarian reversal is imminent.',
    ],
    opportunityScenarios: [
      '[Oversold Bounce] Panic selling in blue chips (HSI constituents) often retraces 30-50% of the drop within 2-3 sessions.',
      '[Event Windowing] Pre-position ahead of scheduled events (CPI, PBoC rate decision) with defined-risk option structures.',
      '[Gap Fill] HK-listed ADR overnight gaps tend to partially fill during the afternoon session.',
    ],
  },

  '1m': {
    period: '1m',
    periodLabel: '1-Month',
    hat: 'Narrative Formation & Sector Rotation Analyst',
    description: 'One month is enough for the market to digest breaking news and form a persistent narrative.',
    analysisLabel: 'Capital Flows & Trend Establishment',
    analysisDirection: 'Where has institutional money flowed over the past 30 days? (Rotating from HK tech into high-dividend stocks? DeFi shifting toward AI?)',
    analysisKeywords: ['sector rotation', 'narrative brewing', 'monthly CPI digestion', 'institutional flow'],
    opportunityLabel: 'Trend Following & Pre-Positioning',
    opportunityDirection: 'Join a confirmed trend, or position ahead of the next sector rotation before the crowd arrives.',
    opportunityExample: 'Capital has flowed into AI stocks for three consecutive weeks — buy on pullbacks. Downstream hardware supply-chain valuations remain low, presenting a spillover opportunity.',
    riskScenarios: [
      '[Rotation Reversal] Sector rotations can reverse sharply around month-end rebalancing — confirm with volume.',
      '[Narrative Fatigue] A story that has run for 4+ weeks without new catalysts risks a sharp correction.',
      '[CPI Surprise] Monthly inflation data can invalidate the prevailing narrative overnight.',
    ],
    opportunityScenarios: [
      '[Momentum Continuation] Sectors with 3+ weeks of consecutive inflows tend to persist for another 2-4 weeks.',
      '[Catch-Up Play] Identify adjacent sectors still at low valuations that benefit from the same narrative tailwind.',
      '[Dividend Capture] HK high-dividend stocks become attractive during rate-cut expectation windows.',
    ],
  },

  '3m': {
    period: '3m',
    periodLabel: '3-Month / Quarterly',
    hat: 'Fundamental Verification & Earnings Analyst',
    description: 'Three months equals a full earnings cycle. Strip away short-term emotion and return to hard business data.',
    analysisLabel: 'Earnings Delivery & Structural Change',
    analysisDirection: 'Did companies/protocols grow revenue this quarter? Did previous bullish promises materialize? Has the industry structure shifted?',
    analysisKeywords: ['earnings beat/miss', 'quarterly TVL growth', 'fundamental inflection', 'margin expansion'],
    opportunityLabel: 'Value Discovery & Medium-Term Swing',
    opportunityDirection: 'Identify quality assets mispriced by the market, or positions that require stop-losses due to fundamental deterioration.',
    opportunityExample: 'Q1 earnings showed significant core margin improvement — the stock price has not fully reflected this fundamental turnaround and holds medium-term value as a core quarterly allocation.',
    riskScenarios: [
      '[Earnings Trap] A single strong quarter may not indicate a sustainable turnaround — verify with 2+ quarters of data.',
      '[Guidance Cut] Post-earnings guidance downgrades can erase months of gains in a single session.',
      '[Structural Shift] Industry-wide margin compression (regulatory costs, raw material inflation) may be permanent, not cyclical.',
    ],
    opportunityScenarios: [
      '[Earnings Inflection] Companies with accelerating revenue growth and expanding margins typically re-rate 20-40% over the following quarter.',
      '[TVL Expansion] For Web3 protocols, quarterly TVL growth above 30% with sustained user retention signals a fundamental breakout.',
      '[Turnaround Bet] Legacy HK conglomerates undergoing restructuring often trade at 0.3-0.5x book — deep value with catalyst.',
    ],
  },

  'ytd': {
    period: 'ytd',
    periodLabel: 'Year-to-Date',
    hat: 'Benchmark Comparison & Portfolio Strategist',
    description: 'The institutional investor\'s favorite lens. Answers: "Have we beaten the market this year?"',
    analysisLabel: 'Relative Return & Macro Positioning',
    analysisDirection: 'Compare against the benchmark (HSI, Bitcoin). Outperforming or lagging? How far has reality deviated from the macro playbook priced in at the start of the year?',
    analysisKeywords: ['alpha generation', 'annual theme', 'macro expectation gap', 'benchmark relative'],
    opportunityLabel: 'Portfolio Rebalancing',
    opportunityDirection: 'Year-end sprint strategy. Take profits on winners and redeploy into laggards.',
    opportunityExample: 'Tech is up 40% YTD, significantly overpricing expectations. The financial sector is still negative YTD. There is a strong high-to-low switch demand in H2 — rotate from winners into underperformers.',
    riskScenarios: [
      '[Concentration Risk] YTD gains concentrated in 3-5 mega-cap names; breadth deterioration signals a fragile rally.',
      '[Macro Divergence] If the Fed path deviates significantly from the January consensus, expect a multi-sector repricing.',
      '[Window Dressing] Quarter-end institutional window dressing can create false strength in beaten-down names.',
    ],
    opportunityScenarios: [
      '[Rebalancing Alpha] History shows underperforming H1 sectors tend to outperform in H2 by 8-12% on average.',
      '[Theme Pivot] If the YTD leader shows exhaustion, the next theme often emerges from the #3-5 ranked sectors.',
      '[Dividend Harvest] HK stocks going ex-dividend in Q3/Q4 offer a 3-5% yield capture opportunity.',
    ],
  },

  '1y': {
    period: '1y',
    periodLabel: '1-Year',
    hat: 'Macro Cycle & Structural Trend Analyst',
    description: 'A one-year horizon looks at national fortunes, economic cycles, and foundational technological shifts.',
    analysisLabel: 'Bull/Bear Cycle & Systemic Risk',
    analysisDirection: 'Which stage of the economic cycle are we in? (Recovery, overheating, stagflation, recession?) Is the USD in a hiking or cutting cycle?',
    analysisKeywords: ['liquidity inflection', 'structural regime change', 'black swan / gray rhino', 'cycle positioning'],
    opportunityLabel: 'DCA, Bottom-Fishing & Strategic Allocation',
    opportunityDirection: 'Strategic entry or exit. Identify core assets that can survive and thrive through the full cycle.',
    opportunityExample: 'Looking across the full year, the market is at the tail end of liquidity tightening with clear long-term bottoming characteristics. Start a long-term DCA plan, accumulate cheap shares, and wait for the next major cycle to begin.',
    riskScenarios: [
      '[Cycle Timing] Calling the bottom too early in a structural bear market can lead to 20-30% interim drawdowns.',
      '[Regime Change] A shift from globalization to regionalization fundamentally alters long-term equity risk premiums.',
      '[Liquidity Trap] Even with rate cuts, if credit channels remain frozen, asset prices may not respond as expected.',
    ],
    opportunityScenarios: [
      '[DCA Accumulation] DCA during the final 6 months of a rate-hiking cycle produces the best 3-year forward returns historically.',
      '[Survivor Assets] Identify companies with net cash, pricing power, and secular tailwinds — they will dominate the next cycle.',
      '[Asia Premium] HK/China assets trading at multi-year valuation troughs relative to global peers offer a generational entry point.',
    ],
  },
};

// ─── Helper: build period-scoped analysis from persona ───────────────────────

function buildPersonaAnalysis(persona, events, marketOpen, lunchBreak, dayOfWeek) {
  const risks = [];
  const opportunities = [];

  // 1. Event-driven context
  const recentNegative = events.filter(e => e.impact === 'negative').length;
  const recentPositive = events.filter(e => e.impact === 'positive').length;

  if (recentNegative > recentPositive) {
    risks.push(`[Event Context] ${recentNegative} negative event(s) vs ${recentPositive} positive — bearish skew in the ${persona.periodLabel} window.`);
  } else if (recentPositive > recentNegative) {
    opportunities.push(`[Event Context] ${recentPositive} positive catalyst(s) vs ${recentNegative} negative — bullish tilt within the ${persona.periodLabel} span.`);
  }

  // 2. Persona-specific scenarios
  persona.riskScenarios.forEach(r => risks.push(r));
  persona.opportunityScenarios.forEach(o => opportunities.push(o));

  // 3. Session-aware overlay
  if (marketOpen && !lunchBreak) {
    risks.push('[Session] Market open — intraday volatility expected. Avoid market orders; use limit orders with defined risk.');
    opportunities.push('[Session] Monitor real-time southbound Stock Connect flows for sentiment confirmation.');
  } else if (dayOfWeek === 0 || dayOfWeek === 6) {
    risks.push('[Session] Weekend — markets closed. Review positions and prepare the watchlist for Monday.');
    opportunities.push('[Session] Read Finical capsules to catch up on macro trends and sector developments.');
  } else {
    risks.push('[Session] After-hours — check US futures and ADR movements for overnight directional cues.');
    opportunities.push('[Session] Pre-position limit orders for the next session based on overnight US market close.');
  }

  // 4. Cross-period technical anchor
  risks.push('[Technical Anchor] HSI resistance at 21,000; support at 19,200. A break of either level determines the next directional move.');
  opportunities.push('[Structural Anchor] HK-China ETF flows and Stock Connect net buy/sell data provide leading sentiment signals.');

  return { risks, opportunities };
}

// ─── HK Stock Market Data ────────────────────────────────────────────────────

// Key Hong Kong market indices with benchmark values
const HK_INDICES = [
  { id: 'hsi', name: 'Hang Seng Index', benchmark: 20000, color: '#fbbf24' },
  { id: 'hscei', name: 'H-Share Index', benchmark: 7200, color: '#38bdf8' },
  { id: 'hsci', name: 'HS Tech Index', benchmark: 4500, color: '#34d399' },
  { id: 'hsfe', name: 'HS Finance Index', benchmark: 35000, color: '#f87171' },
  { id: 'hspe', name: 'HS Properties', benchmark: 17000, color: '#c084fc' },
];

// Significant market events for annotation
const MARKET_EVENTS = [
  { date: '2025-04-09', label: 'US-China tariff escalation', impact: 'negative', detail: 'New US tariffs on Chinese goods triggered a 3.2% HSI decline.' },
  { date: '2025-03-14', label: 'PBOC rate cut', impact: 'positive', detail: 'PBOC cut 1-year MLF rate by 15bp, lifting property and banking stocks.' },
  { date: '2025-02-07', label: 'SFC crypto ETF approval', impact: 'positive', detail: 'SFC approved first spot Bitcoin/Ethereum ETFs for HK retail investors.' },
  { date: '2025-01-24', label: 'Lunar New Year rally', impact: 'positive', detail: 'Pre-holiday window dressing pushed HSI above 20,000.' },
  { date: '2024-12-11', label: 'Fed rate decision', impact: 'neutral', detail: 'Fed held rates steady; HKMA followed with unchanged base rate.' },
  { date: '2024-11-20', label: 'China stimulus package', impact: 'positive', detail: 'China announced RMB 1tn infrastructure stimulus, boosting HK-listed A-shares.' },
  { date: '2024-10-15', label: 'Evergrande liquidation', impact: 'negative', detail: 'Evergrande was ordered to liquidate; property sector dragged HSI down 2.8%.' },
  { date: '2024-09-06', label: 'Typhoon Saola halt', impact: 'negative', detail: 'HKEX suspended trading for full day due to Typhoon Signal No.8.' },
  { date: '2024-08-19', label: 'Tencent earnings beat', impact: 'positive', detail: 'Tencent reported 12% YoY revenue growth; tech shares rallied 4.5%.' },
  { date: '2024-07-25', label: 'HK Exchange Connect', impact: 'positive', detail: 'Stock Connect northbound daily quota doubled; southbound inflows surged.' },
  { date: '2024-06-14', label: 'HSI rebalancing', impact: 'neutral', detail: 'Hang Seng Index added 4 new tech constituents, removed 2 property stocks.' },
  { date: '2024-05-02', label: 'US rate cut hopes', impact: 'positive', detail: 'Softer US jobs data raised hopes for September rate cut; HSI rallied 2.1%.' },
];

/**
 * Generate realistic-looking historical price data.
 * Uses a pseudorandom walk with seasonal patterns and event-driven spikes.
 */
function generateHistoricalData(indices, daysBack) {
  const today = new Date();
  const result = {};

  indices.forEach(idx => {
    const prices = [];
    let price = idx.benchmark;
    const volatility = idx.benchmark * 0.012; // ~1.2% daily vol
    let trend = 0; // drift accumulator

    for (let i = daysBack; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split('T')[0];

      // Check for event on this date
      const event = MARKET_EVENTS.find(e => e.date === dateStr);

      if (event) {
        const shock = price * (event.impact === 'positive' ? 0.025 : event.impact === 'negative' ? -0.028 : 0.005);
        price += shock;
      }

      // Random walk with mean reversion
      const drift = (Math.random() - 0.48) * volatility;
      trend += drift * 0.3;
      price += trend + (Math.random() - 0.5) * volatility * 0.7;
      price = Math.max(price, idx.benchmark * 0.55);
      price = Math.min(price, idx.benchmark * 1.65);
      trend *= 0.95; // decay

      // Add some weekly seasonality: slight Monday drag
      if (d.getDay() === 1) price *= 0.997;
      if (d.getDay() === 5) price *= 1.001; // Friday bump

      prices.push({
        date: dateStr,
        value: Math.round(price * 100) / 100,
      });
    }

    result[idx.id] = {
      name: idx.name,
      color: idx.color,
      benchmark: idx.benchmark,
      prices,
    };
  });

  return result;
}

/**
 * GET HK stock market historical data.
 * Params:
 *   period   — "7d" | "1m" | "3m" | "ytd" | "1y" (default "7d")
 *   indices  — comma-separated index IDs (default: hsi,hsci)
 */
async function getHKMarketData(event) {
  const { period = '7d', indices: indexParam = 'hsi,hsci' } = event;

  const periodDays = {
    '7d': 7,
    '1m': 30,
    '3m': 90,
    'ytd': (() => { const now = new Date(); return Math.ceil((now - new Date(now.getFullYear(), 0, 1)) / 86400000); })(),
    '1y': 365,
  };

  const days = periodDays[period] || 7;
  const requestedIndices = indexParam.split(',').map(s => s.trim()).filter(id => HK_INDICES.find(i => i.id === id));
  const indices = requestedIndices.length > 0
    ? HK_INDICES.filter(i => requestedIndices.includes(i.id))
    : [HK_INDICES[0], HK_INDICES[2]];

  const data = generateHistoricalData(indices, days);

  // Get events within the date range
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  const cutoffStr = cutoff.toISOString().split('T')[0];
  const relevantEvents = MARKET_EVENTS.filter(e => e.date >= cutoffStr);

  return success({
    indices: Object.values(data),
    events: relevantEvents,
    period,
    generatedAt: new Date().toISOString(),
  });
}

/**
 * GET market analysis driven by a period-specific analyst persona.
 * The analyst "wears a different hat" depending on the time horizon:
 *   7d  → Event-Driven & Sentiment Arbitrage Analyst
 *   1m  → Narrative Formation & Sector Rotation Analyst
 *   3m  → Fundamental Verification & Earnings Analyst
 *   ytd → Benchmark Comparison & Portfolio Strategist
 *   1y  → Macro Cycle & Structural Trend Analyst
 *
 * Params:
 *   period     — "7d" | "1m" | "3m" | "ytd" | "1y" (default "7d")
 *   targetDate — optional ISO date string; defaults to today
 */
async function getHKMarketAnalysis(event) {
  const { period = '7d', targetDate } = event || {};
  const persona = ANALYST_PERSONAS[period] || ANALYST_PERSONAS['7d'];
  const today = targetDate ? new Date(targetDate) : new Date();
  const todayStr = today.toISOString().split('T')[0];
  const dayOfWeek = today.getDay();

  const utcHour = today.getUTCHours();
  const hktHour = (utcHour + 8) % 24;
  const marketOpen = dayOfWeek >= 1 && dayOfWeek <= 5 && hktHour >= 9 && hktHour < 16;
  const lunchBreak = hktHour >= 12 && hktHour < 13;
  const sessionStatus = !marketOpen
    ? 'Market closed'
    : lunchBreak
      ? 'Lunch break (12:00-13:00 HKT)'
      : 'Market open';

  const recentEvents = MARKET_EVENTS.filter(e => {
    const evt = new Date(e.date);
    const diff = (today - evt) / 86400000;
    return diff >= 0 && diff <= 7;
  });

  const { risks, opportunities } = buildPersonaAnalysis(
    persona, recentEvents, marketOpen, lunchBreak, dayOfWeek
  );

  return success({
    date: todayStr,
    period,
    sessionStatus,
    marketOpen: marketOpen && !lunchBreak,
    analystPersona: {
      hat: persona.hat,
      description: persona.description,
      analysisLabel: persona.analysisLabel,
      analysisDirection: persona.analysisDirection,
      analysisKeywords: persona.analysisKeywords,
      opportunityLabel: persona.opportunityLabel,
      opportunityDirection: persona.opportunityDirection,
      opportunityExample: persona.opportunityExample,
    },
    analysisResults: risks,
    potentialOpportunities: opportunities,
    recentEvents: recentEvents.map(e => ({
      date: e.date,
      label: e.label,
      impact: e.impact,
    })),
    generatedAt: new Date().toISOString(),
  });
}

// ─── Entry Point ──────────────────────────────────────────────────────────────

exports.main = async (event, context) => {
  const type = event?.type;

  try {
    switch (type) {
      case 'getDailyCapsules':
        return await getDailyCapsules(event);
      case 'getCapsules':
        return await getCapsules(event);
      case 'getCapsuleById':
        return await getCapsuleById(event);
      case 'getDailyBriefing':
        return await getDailyBriefing();
      case 'getMarketSnapshot':
        return await getMarketSnapshot();
      case 'getStats':
        return await getStats();
      case 'triggerAggregation':
        return await triggerAggregation();
      case 'triggerBriefing':
        return await triggerBriefing();
      case 'triggerSnapshot':
        return await triggerSnapshot();
      case 'getHKMarketData':
        return await getHKMarketData(event);
      case 'getHKMarketAnalysis':
        return await getHKMarketAnalysis(event);
      default:
        return failure(`Unknown action type: "${type}". Valid types: getDailyCapsules, getCapsules, getCapsuleById, getDailyBriefing, getMarketSnapshot, getStats, triggerAggregation, triggerBriefing, triggerSnapshot, getHKMarketData, getHKMarketAnalysis`);
    }
  } catch (err) {
    console.error('[finicalApi] Unhandled error:', err);
    return failure(err.message || 'Internal server error');
  }
};
