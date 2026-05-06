/**
 * Finical — Aggregator Cloud Function
 *
 * Scheduled triggers:
 *   - Every 2 hours  → fetchAndAggregate()
 *   - Daily at 07:00 → generateDailyBriefing()
 *
 * Manual call: exports.main({ type: 'aggregate' | 'briefing' | 'snapshot' })
 */

const cloud = require('wx-server-sdk');
const axios = require('axios');
const { parseStringPromise } = require('xml2js');
const crypto = require('crypto');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_ITEMS_PER_SOURCE = 10;
const DEDUP_WINDOW_HOURS = 72;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';

const RSS_SOURCES = [
  {
    name: 'CoinDesk',
    url: 'https://www.coindesk.com/arc/outboundfeeds/rss/',
    domain: 'Web3',
    defaultCategory: 'DeFi',
  },
  {
    name: 'Cointelegraph',
    url: 'https://cointelegraph.com/rss',
    domain: 'Web3',
    defaultCategory: 'DeFi',
  },
  {
    name: 'Decrypt',
    url: 'https://decrypt.co/feed',
    domain: 'Web3',
    defaultCategory: 'DeFi',
  },
  {
    name: 'CryptoSlate',
    url: 'https://cryptoslate.com/feed/',
    domain: 'Web3',
    defaultCategory: 'DeFi',
  },
  {
    name: 'HKEX News',
    url: 'https://www.hkex.com.hk/Services/RSS-Feeds/News-Releases?sc_lang=en',
    domain: 'HKStock',
    defaultCategory: 'Equities',
  },
  {
    name: 'SFC Press Releases',
    url: 'https://www.sfc.hk/en/RSS-Feeds/Press-releases',
    domain: 'HKStock',
    defaultCategory: 'Regulation',
  },
  {
    name: 'CNBC Finance',
    url: 'https://www.cnbc.com/id/10000664/device/rss/rss.html',
    domain: 'HKStock',
    defaultCategory: 'Macro',
  },
];

const CATEGORY_KEYWORDS = {
  Macro: ['fed', 'federal reserve', 'interest rate', 'inflation', 'gdp', 'economy',
    'recession', 'central bank', 'monetary', 'fiscal', 'treasury', '利率', '通脹', '經濟'],
  Equities: ['stock', 'shares', 'hkex', 'ipo', 'earnings', 'dividend', 'hang seng',
    'hsbc', 'tencent', 'alibaba', 'equity', 'market cap', '港股', '股票', '上市'],
  DeFi: ['defi', 'bitcoin', 'ethereum', 'crypto', 'blockchain', 'token', 'altcoin',
    'web3', 'wallet', 'smart contract', 'protocol', 'tvl', 'yield', 'dex'],
  NFT: ['nft', 'non-fungible', 'opensea', 'collectible', 'digital art', 'mint', 'ordinals'],
  Regulation: ['sec', 'regulation', 'compliance', 'law', 'legal', 'sfc', 'license',
    'enforcement', 'ban', 'rule', '監管', '合規', '法規'],
  Tech: ['ai', 'artificial intelligence', 'chip', 'semiconductor', 'cloud', 'software',
    'hardware', 'startup', 'llm', 'model', '人工智能', '芯片'],
};

// ─── Utility ──────────────────────────────────────────────────────────────────

function urlHash(url) {
  return crypto.createHash('sha256').update(url).digest('hex').substring(0, 20);
}

function stripHtml(html) {
  if (!html) return '';
  return html
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return extractText(node[0]);
  if (node._) return node._;
  return '';
}

function categoriseByKeywords(title, content) {
  const text = (title + ' ' + content).toLowerCase();
  const scores = {};
  for (const [cat, kws] of Object.entries(CATEGORY_KEYWORDS)) {
    scores[cat] = kws.reduce((sum, kw) => sum + (text.includes(kw) ? 1 : 0), 0);
  }
  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : 'General';
}

function extractiveSummarise(text, maxSentences = 3) {
  const clean = stripHtml(text);
  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(s => s.length > 20 && s.length < 500);
  return sentences.slice(0, maxSentences).join(' ') || clean.substring(0, 300);
}

function detectSentiment(text) {
  const t = text.toLowerCase();
  const pos = ['surge', 'rally', 'gain', 'rise', 'soar', 'record', 'bull', 'breakout',
    'adopt', 'approve', 'launch', 'growth', '上漲', '升', '好', '正面'];
  const neg = ['crash', 'fall', 'drop', 'plunge', 'bear', 'ban', 'hack', 'fraud',
    'collapse', 'lose', 'debt', 'recession', '下跌', '跌', '壞', '負面'];
  const posScore = pos.reduce((n, w) => n + (t.includes(w) ? 1 : 0), 0);
  const negScore = neg.reduce((n, w) => n + (t.includes(w) ? 1 : 0), 0);
  if (posScore > negScore) return 'Positive';
  if (negScore > posScore) return 'Negative';
  return 'Neutral';
}

// ─── AI Summarisation ─────────────────────────────────────────────────────────

async function aiSummarise(title, content) {
  if (!OPENAI_API_KEY) {
    return extractiveSummarise(content || title);
  }
  const prompt = `Summarise the following news article in exactly 3 concise sentences. 
Be objective and informative. Match the article's language (Chinese or English).

Title: ${title}
Content: ${(content || '').substring(0, 2000)}`;

  try {
    const resp = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: 'You are a financial news editor who writes precise, concise summaries.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.4,
        max_tokens: 200,
      },
      {
        headers: {
          Authorization: `Bearer ${OPENAI_API_KEY}`,
          'Content-Type': 'application/json',
        },
        timeout: 30000,
      }
    );
    return resp.data.choices[0].message.content.trim();
  } catch (err) {
    console.warn('[aiSummarise] OpenAI error, falling back to extractive:', err.message);
    return extractiveSummarise(content || title);
  }
}

// ─── RSS Fetching & Parsing ────────────────────────────────────────────────────

// Browsers-like UA avoids 403 blocks from SCMP, Yahoo Finance, and Cloudflare-protected feeds.
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function fetchRss(source) {
  const resp = await axios.get(source.url, {
    timeout: 15000,
    headers: {
      'User-Agent': source.userAgent || BROWSER_UA,
      Accept: 'application/rss+xml, application/xml, text/xml, */*',
      'Accept-Language': 'zh-HK,zh-TW;q=0.9,en;q=0.8',
      'Cache-Control': 'no-cache',
    },
    responseType: 'text',
    maxRedirects: 5,
  });

  const parsed = await parseStringPromise(resp.data, {
    explicitArray: true,
    ignoreAttrs: false,
    trim: true,
    normalize: true,
  });

  // Support RSS 2.0 and Atom
  const channel =
    parsed?.rss?.channel?.[0] ||
    parsed?.feed ||
    null;

  if (!channel) throw new Error('Unrecognised feed format');

  // RSS 2.0 items
  const rssItems = channel?.item || [];
  // Atom entries
  const atomEntries = parsed?.feed?.entry || [];

  const items = [];

  for (const item of [...rssItems, ...atomEntries].slice(0, MAX_ITEMS_PER_SOURCE)) {
    const title = stripHtml(extractText(item.title));
    const link =
      extractText(item.link) ||
      item.link?.[0]?.$.href ||
      '';
    const description =
      stripHtml(extractText(item.description)) ||
      stripHtml(extractText(item['content:encoded'])) ||
      stripHtml(extractText(item.content)) ||
      '';
    const pubDate =
      extractText(item.pubDate) ||
      extractText(item.published) ||
      extractText(item.updated) ||
      null;

    if (!title || !link) continue;

    items.push({
      title,
      sourceUrl: link.trim(),
      content: description.substring(0, 2000),
      sourceName: source.name,
      domain: source.domain,
      defaultCategory: source.defaultCategory,
      publishedAt: pubDate ? new Date(pubDate) : new Date(),
    });
  }

  return items;
}

// ─── Core Aggregation ─────────────────────────────────────────────────────────

async function fetchAndAggregate() {
  console.log('[aggregator] Starting aggregation at', new Date().toISOString());

  // 1. Fetch all RSS sources concurrently
  const results = await Promise.allSettled(RSS_SOURCES.map(src => fetchRss(src)));

  const allItems = [];
  const sourceReport = [];
  results.forEach((r, i) => {
    const src = RSS_SOURCES[i];
    if (r.status === 'fulfilled') {
      console.log(`[aggregator] ${src.name}: ${r.value.length} items`);
      allItems.push(...r.value);
      sourceReport.push({ name: src.name, domain: src.domain, count: r.value.length, ok: true });
    } else {
      console.warn(`[aggregator] ${src.name} FAILED:`, r.reason?.message);
      sourceReport.push({ name: src.name, domain: src.domain, count: 0, ok: false, error: r.reason?.message });
    }
  });

  if (allItems.length === 0) {
    return { success: true, newCount: 0, message: 'No items fetched', sources: sourceReport };
  }

  // 2. Build hash set of recent articles for deduplication
  const windowStart = new Date(Date.now() - DEDUP_WINDOW_HOURS * 3600 * 1000);
  const existingRes = await db
    .collection('capsules')
    .where({ created_at: _.gte(windowStart) })
    .field({ url_hash: true })
    .limit(1000)
    .get();

  const existingHashes = new Set(existingRes.data.map(d => d.url_hash));

  // 3. Process new items in parallel batches to avoid sequential AI latency
  const BATCH_SIZE = 5;
  const newItems = allItems.filter(item => {
    const hash = urlHash(item.sourceUrl);
    return !existingHashes.has(hash);
  });

  console.log(`[aggregator] New items to process: ${newItems.length} (${allItems.length} fetched, ${allItems.length - newItems.length} duplicates)`);

  let savedCount = 0;
  let failedCount = 0;

  const processOne = async (item) => {
    const hash = urlHash(item.sourceUrl);
    const summary = await aiSummarise(item.title, item.content);
    const category = categoriseByKeywords(item.title, item.content) || item.defaultCategory;
    const sentiment = detectSentiment(item.title + ' ' + item.content);

    await db.collection('capsules').add({
      data: {
        title: item.title,
        summary,
        content: item.content,
        source_url: item.sourceUrl,
        source_name: item.sourceName,
        domain: item.domain,
        category,
        sentiment,
        url_hash: hash,
        published_at: item.publishedAt,
        created_at: new Date(),
      },
    });
    return hash;
  };

  for (let i = 0; i < newItems.length; i += BATCH_SIZE) {
    const batch = newItems.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(batch.map(item => processOne(item)));
    results.forEach((r) => {
      if (r.status === 'fulfilled') {
        existingHashes.add(r.value);
        savedCount++;
      } else {
        failedCount++;
        console.error('[aggregator] Item failed:', r.reason?.message);
      }
    });
  }

  console.log(`[aggregator] Complete. Saved: ${savedCount}, Failed: ${failedCount}`);
  const domainCounts = allItems.reduce((acc, item) => {
    acc[item.domain] = (acc[item.domain] || 0) + 1;
    return acc;
  }, {});
  return {
    success: true,
    savedCount,
    totalFetched: allItems.length,
    hkCount: domainCounts['HKStock'] || 0,
    web3Count: domainCounts['Web3'] || 0,
    sources: sourceReport,
  };
}

// ─── Daily Briefing Generator ─────────────────────────────────────────────────

async function generateDailyBriefing() {
  const todayStr = new Date().toISOString().split('T')[0];
  console.log('[briefing] Generating briefing for', todayStr);

  // Get today's top capsules (5 most recent)
  const startOfDay = new Date(todayStr + 'T00:00:00.000Z');
  const capsulesRes = await db
    .collection('capsules')
    .where({ created_at: _.gte(startOfDay) })
    .orderBy('created_at', 'desc')
    .limit(5)
    .get();

  const capsules = capsulesRes.data;
  if (capsules.length === 0) {
    console.warn('[briefing] No capsules found for today, skipping.');
    return { success: false, message: 'No capsules available' };
  }

  const headlines = capsules
    .map((c, i) => `${i + 1}. [${c.domain}] ${c.title}`)
    .join('\n');

  let briefingContent = `Today's Top Stories:\n\n${headlines}`;

  if (OPENAI_API_KEY) {
    try {
      const resp = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        {
          model: 'gpt-4o-mini',
          messages: [
            {
              role: 'system',
              content: 'You are a senior financial analyst writing a concise daily market briefing for investors interested in Hong Kong stocks and Web3/crypto. Write 2-3 short paragraphs. Be analytical and insightful, not just descriptive.',
            },
            {
              role: 'user',
              content: `Write a daily briefing based on these headlines:\n${headlines}`,
            },
          ],
          temperature: 0.6,
          max_tokens: 400,
        },
        {
          headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
          timeout: 45000,
        }
      );
      briefingContent = resp.data.choices[0].message.content.trim();
    } catch (e) {
      console.warn('[briefing] OpenAI error:', e.message);
    }
  }

  // Delete existing briefing for today if any
  const existing = await db
    .collection('daily_briefings')
    .where({ date: todayStr })
    .get();
  for (const doc of existing.data) {
    await db.collection('daily_briefings').doc(doc._id).remove();
  }

  await db.collection('daily_briefings').add({
    data: {
      date: todayStr,
      title: `Daily Briefing — ${todayStr}`,
      content: briefingContent,
      top_capsule_ids: capsules.map(c => c._id),
      created_at: new Date(),
    },
  });

  console.log('[briefing] Briefing saved for', todayStr);
  return { success: true, date: todayStr };
}

// ─── Market Snapshot ──────────────────────────────────────────────────────────

async function fetchMarketSnapshot() {
  const todayStr = new Date().toISOString().split('T')[0];

  try {
    const resp = await axios.get(
      'https://api.coingecko.com/api/v3/coins/markets',
      {
        params: {
          vs_currency: 'usd',
          order: 'market_cap_desc',
          per_page: 10,
          page: 1,
          sparkline: false,
        },
        timeout: 15000,
        headers: { Accept: 'application/json' },
      }
    );

    const coins = resp.data.map(c => ({
      id: c.id,
      name: c.name,
      symbol: c.symbol.toUpperCase(),
      price_usd: c.current_price,
      change_24h: c.price_change_percentage_24h,
      market_cap: c.market_cap,
    }));

    // Delete existing snapshot for today
    const existing = await db.collection('market_snapshots').where({ date: todayStr }).get();
    for (const doc of existing.data) {
      await db.collection('market_snapshots').doc(doc._id).remove();
    }

    await db.collection('market_snapshots').add({
      data: {
        date: todayStr,
        coins,
        created_at: new Date(),
      },
    });

    return { success: true, count: coins.length };
  } catch (e) {
    console.error('[snapshot] Failed:', e.message);
    return { success: false, error: e.message };
  }
}

// ─── Entry Point ──────────────────────────────────────────────────────────────

exports.main = async (event, context) => {
  const type = event?.type || 'aggregate';

  switch (type) {
    case 'aggregate':
      return await fetchAndAggregate();
    case 'briefing':
      return await generateDailyBriefing();
    case 'snapshot':
      return await fetchMarketSnapshot();
    case 'full':
      // Run all tasks (called by admin or combined scheduled trigger)
      const aggResult = await fetchAndAggregate();
      const snapResult = await fetchMarketSnapshot();
      return { aggregate: aggResult, snapshot: snapResult };
    default:
      return { success: false, error: `Unknown type: ${type}` };
  }
};
