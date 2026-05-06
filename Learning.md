# Finical — Complete Learning Guide
## Building a HK Stock & Web3 AI News Aggregator with WeChat Mini Program

> This guide explains the entire Finical project from concept to code, written for learners who want to understand every decision and build something similar themselves.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Core Logic Deep Dive](#2-core-logic-deep-dive)
   - 2.1 RSS Aggregation
   - 2.2 AI Summarisation
   - 2.3 Categorisation & Sentiment Analysis
   - 2.4 Scheduled Jobs
   - 2.5 Data Storage & Retrieval
3. [Implementation Walkthrough](#3-implementation-walkthrough)
   - 3.1 Backend: Cloud Functions
   - 3.2 Backend: Standalone FastAPI Server
   - 3.3 Frontend: WeChat Mini Program
   - 3.4 Database Schema
   - 3.5 API Design
   - 3.6 Deployment with Docker
4. [Beginner Learning Path](#4-beginner-learning-path)
5. [Key Concepts Explained](#5-key-concepts-explained)
6. [Code Walkthroughs](#6-code-walkthroughs)
7. [Common Patterns Used](#7-common-patterns-used)
8. [Troubleshooting Guide](#8-troubleshooting-guide)
9. [Extension Ideas](#9-extension-ideas)

---

## 1. Project Overview

### What is Finical?

Finical is a **daily intelligence capsule** — an AI-powered news aggregator that automatically:

1. **Collects** news articles from 6 sources (HK stock + Web3/crypto RSS feeds)
2. **Summarises** each article into a 3-sentence "capsule" using AI
3. **Categorises** content by sector (DeFi, Equities, Regulation, etc.)
4. **Analyses** sentiment (Positive / Neutral / Negative)
5. **Delivers** everything through a polished WeChat Mini Program

The name "capsule" comes from the idea of a condensed, information-dense pill of intelligence — like a daily vitamin for investors.

### The Problem It Solves

HK retail investors and Web3 enthusiasts face information overload:
- Dozens of news sources, each requiring individual visits
- Articles are long and time-consuming to read
- Difficult to filter signal from noise
- No unified view of HK stocks AND crypto together

Finical condenses all of this into a 2-minute daily read.

### Architecture in One Picture

```
┌─────────────────────────────────────────────────────────────────┐
│  SCHEDULED (every 2h)            ON-DEMAND (user request)       │
│                                                                 │
│  RSS Feeds ──► aggregator ──► Cloud DB ──► finicalApi ──► App  │
│     6 sources    (cloud fn)    3 collections  (cloud fn)  (UI)  │
│                                                                 │
│  External APIs: OpenAI (AI), CoinGecko (prices)                │
└─────────────────────────────────────────────────────────────────┘
```

### Two Backend Options

| Option | Technology | Best For |
|---|---|---|
| **Primary** | WeChat CloudBase (cloud functions + cloud DB) | Zero server management, native WeChat integration |
| **Alternative** | FastAPI + SQLite + Docker | Self-hosted, full control, REST API |

---

## 2. Core Logic Deep Dive

### 2.1 RSS Aggregation

**What is RSS?**
RSS (Really Simple Syndication) is a standard XML format that websites use to publish their latest content in a machine-readable way. Every major news site publishes an RSS feed. When you subscribe to a feed, you get the latest articles automatically.

**How Finical uses RSS:**

```
Step 1: Send HTTP GET to each RSS URL
Step 2: Parse the XML response
Step 3: Extract title, link, description, pubDate
Step 4: Strip HTML tags from the content
Step 5: Deduplicate against existing articles
Step 6: Summarise and store new articles
```

**The 6 Sources:**

| Source | URL | Domain |
|---|---|---|
| CoinDesk | `coindesk.com/arc/outboundfeeds/rss/` | Web3 |
| Cointelegraph | `cointelegraph.com/rss` | Web3 |
| Decrypt | `decrypt.co/feed` | Web3 |
| CryptoSlate | `cryptoslate.com/feed/` | Web3 |
| SCMP Finance | `scmp.com/rss/92/feed` | HKStock |
| HKEJ | `hkej.com/rss/investment` | HKStock |

**Concurrent Fetching with `Promise.allSettled`:**

The aggregator fetches all 6 sources simultaneously rather than one by one. This is faster (6 parallel requests vs 6 sequential ones), and `Promise.allSettled` ensures that if one source fails, the rest still succeed:

```javascript
// All 6 requests fire at the same time
const results = await Promise.allSettled(
  RSS_SOURCES.map(src => fetchRss(src))
);

// results[i].status === 'fulfilled' means that source worked
// results[i].status === 'rejected' means it failed — we skip it
```

**Deduplication:**

Every article URL is hashed using SHA-256 and the first 20 characters of that hash are stored as `url_hash`. Before saving any article, the system checks if its hash already exists in the last 72 hours:

```javascript
function urlHash(url) {
  return crypto.createHash('sha256').update(url).digest('hex').substring(0, 20);
}

// Build a Set of existing hashes (O(1) lookup)
const existingHashes = new Set(existingRes.data.map(d => d.url_hash));

// Skip if we've seen this URL before
if (existingHashes.has(hash)) continue;
```

Using a **Set** for lookups is O(1) — much faster than checking an array every time.

**RSS XML Parsing:**

RSS comes in two main formats: RSS 2.0 and Atom. The parser handles both:

```javascript
// RSS 2.0 uses <channel> → <item> structure
const rssItems = channel?.item || [];

// Atom uses <feed> → <entry> structure
const atomEntries = parsed?.feed?.entry || [];

// Combine and process both
for (const item of [...rssItems, ...atomEntries].slice(0, 10)) { ... }
```

---

### 2.2 AI Summarisation

**The Two-Tier Approach:**

Finical has a graceful fallback system:
- **With OpenAI API key** → GPT-4o-mini writes a polished 3-sentence summary
- **Without API key** → Extractive summarisation (no cost, works offline)

**OpenAI Integration:**

```
System prompt: "You are a financial news editor who writes precise, concise summaries."

User prompt:
  "Summarise this article in exactly 3 sentences.
   Match the article's language (Chinese or English).
   
   Title: [article title]
   Content: [first 2000 chars of content]"
```

Key settings:
- Model: `gpt-4o-mini` (cheapest capable model)
- Temperature: `0.4` (low = more factual, less creative)
- Max tokens: `200` (enough for 3 sentences, limits cost)
- Timeout: `30 seconds` (cloud functions have limited execution time)

**Extractive Summarisation (Fallback):**

When no API key is set, the system takes a simple but effective approach — it splits the text into sentences and returns the first 3 that are of reasonable length:

```javascript
function extractiveSummarise(text, maxSentences = 3) {
  const sentences = text
    .split(/(?<=[.!?])\s+/)    // Split on sentence boundaries
    .map(s => s.trim())
    .filter(s => s.length > 20 && s.length < 500);  // Filter junk
  return sentences.slice(0, maxSentences).join(' ');
}
```

This regex `(?<=[.!?])\s+` uses a **lookbehind assertion** — it splits on whitespace that comes after `.`, `!`, or `?`, which correctly handles sentences without splitting on decimal numbers like "Bitcoin rose to $67,000.50 today."

**Daily Briefing Generation:**

Once per day (at 07:00 HKT), the system takes the top 5 capsules and asks GPT to write a 2-paragraph market briefing — like a mini analyst report:

```
System: "You are a senior financial analyst writing a daily market briefing..."
User: "Write a briefing based on these headlines:
       1. [HKStock] HSBC reports record profits...
       2. [Web3] Bitcoin surges past $70,000...
       ..."
```

---

### 2.3 Categorisation & Sentiment Analysis

**Keyword-based Categorisation:**

Articles are assigned a category by scoring how many category-specific keywords appear in the title + content:

```javascript
const CATEGORY_KEYWORDS = {
  Macro:      ['fed', 'interest rate', 'inflation', 'gdp', '利率', '通脹'],
  Equities:   ['stock', 'hkex', 'ipo', 'earnings', 'hang seng', '港股'],
  DeFi:       ['bitcoin', 'ethereum', 'defi', 'token', 'blockchain'],
  NFT:        ['nft', 'opensea', 'mint', 'ordinals'],
  Regulation: ['sec', 'regulation', 'sfc', 'ban', '監管'],
  Tech:       ['ai', 'chip', 'semiconductor', 'llm', '人工智能'],
};

function categoriseByKeywords(title, content) {
  const text = (title + ' ' + content).toLowerCase();
  const scores = {};
  for (const [cat, kws] of Object.entries(CATEGORY_KEYWORDS)) {
    scores[cat] = kws.reduce((sum, kw) => sum + (text.includes(kw) ? 1 : 0), 0);
  }
  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : 'General';
}
```

The article gets the category with the highest keyword match score. This is simple but surprisingly accurate for financial content.

Note the inclusion of **Chinese keywords** (利率, 通脹, 港股, 監管, 人工智能) — this allows the system to correctly categorise Chinese-language articles from HKEJ and SCMP.

**Sentiment Detection:**

A simple but effective positive/negative word counting approach:

```javascript
const positiveWords = ['surge', 'rally', 'gain', 'rise', 'bull', 'record', '上漲', '升'];
const negativeWords = ['crash', 'fall', 'drop', 'plunge', 'ban', 'hack', '下跌', '跌'];

// Count matches in both title and content
const posScore = positiveWords.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0);
const negScore = negativeWords.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0);

if (posScore > negScore) return 'Positive';
if (negScore > posScore) return 'Negative';
return 'Neutral';
```

This is a **bag-of-words** approach. It doesn't understand context ("not rally" would be counted as positive), but for financial headlines it works well enough for an MVP.

---

### 2.4 Scheduled Job Execution

**How WeChat CloudBase Scheduled Triggers Work:**

The `aggregator/config.json` file tells the cloud platform to call the `aggregator` function automatically:

```json
{
  "triggers": [
    {
      "name": "aggregatorTimer",
      "type": "timer",
      "config": "0 0 */2 * * * *"    ← every 2 hours
    },
    {
      "name": "briefingTimer",
      "type": "timer",
      "config": "0 0 7 * * * *"      ← daily at 07:00
    }
  ]
}
```

The cron format is: `seconds minutes hours day-of-month month day-of-week year`

When triggered, the cloud function runs without any user interaction. It's like a server-side alarm clock.

**Standalone Backend Scheduling (APScheduler):**

The FastAPI version uses Python's APScheduler library:

```python
scheduler = AsyncIOScheduler(timezone="Asia/Hong_Kong")

# Aggregation every 2 hours, first run 15 seconds after startup
scheduler.add_job(run_aggregation, "interval", hours=2,
                  next_run_time=datetime.utcnow() + timedelta(seconds=15))

# Daily briefing at 07:00 HKT
scheduler.add_job(generate_daily_briefing, "cron", hour=7, minute=0)

# Market prices every 30 minutes
scheduler.add_job(fetch_market_snapshot, "interval", minutes=30)

scheduler.start()
```

APScheduler runs inside the same Python process as FastAPI — no separate worker process needed.

---

### 2.5 Data Storage & Retrieval

**WeChat Cloud Database:**

WeChat's Cloud Database is a **JSON document store** (similar to MongoDB). It has no fixed schema — you just `.add({ data: { ... } })` any JSON object.

Three collections are used:

```
capsules              — one document per news article
daily_briefings       — one document per day
market_snapshots      — one document per day
```

**Querying with filters:**

```javascript
// Get today's Web3 articles
const res = await db.collection('capsules')
  .where({
    created_at: _.gte(startOfToday()),   // created today
    domain: 'Web3',                       // Web3 only
  })
  .orderBy('created_at', 'desc')          // newest first
  .limit(30)                              // max 30
  .get();
```

The `_` object provides database operators like `_.gte()` (greater than or equal), `_.lt()`, `_.in()`, etc.

**Pagination Pattern:**

```javascript
const skip = (page - 1) * limit;  // page 1 = skip 0, page 2 = skip 20, etc.

const [res, countRes] = await Promise.all([
  db.collection('capsules').where(...).skip(skip).limit(limit).get(),
  db.collection('capsules').where(...).count(),  // total count for hasMore
]);

return {
  items: res.data,
  total: countRes.total,
  hasMore: skip + res.data.length < countRes.total
};
```

Running the data query and count query in parallel with `Promise.all` is twice as fast as running them sequentially.

---

## 3. Implementation Walkthrough

### 3.1 Backend: Cloud Functions

The project has **two cloud functions**:

**`aggregator`** — The worker. Runs on a schedule. Never called directly by the Mini Program.
- `fetchAndAggregate()` — RSS scraping + AI processing + DB writes
- `generateDailyBriefing()` — AI briefing generation
- `fetchMarketSnapshot()` — CoinGecko API call

**`finicalApi`** — The API gateway. Called by the Mini Program on demand.
- Routes incoming `event.type` to the correct handler function
- All DB reads happen here
- Also acts as a proxy to trigger `aggregator` for admin actions

**Why split into two functions?**

- The `aggregator` is slow (makes many HTTP requests, calls OpenAI) and runs on a schedule
- The `finicalApi` is fast (DB reads only) and runs on every user request
- Separating them means slow jobs don't block user-facing responses
- Different timeout settings can be applied to each

**Entry Point Pattern:**

Both cloud functions use the same pattern — a single `exports.main` that acts as a router:

```javascript
exports.main = async (event, context) => {
  switch (event.type) {
    case 'getDailyCapsules': return await getDailyCapsules(event);
    case 'getCapsules':      return await getCapsules(event);
    // ...
    default: return { success: false, error: 'Unknown type' };
  }
};
```

This is the **Command pattern** — the caller passes a `type` that tells the function what action to take, along with parameters. It's like having multiple API endpoints in a single function.

**Consistent Response Format:**

Every response uses the same `success(data)` / `failure(message)` structure:

```javascript
function success(data) { return { success: true, data }; }
function failure(msg)  { return { success: false, error: msg }; }
```

The Mini Program then checks `result.success` before using `result.data`. This makes error handling uniform and predictable.

---

### 3.2 Backend: Standalone FastAPI Server

The `backend/main.py` is a complete Python alternative to CloudBase, ideal for self-hosting.

**Key Design Decisions:**

**SQLAlchemy ORM** — Maps Python classes to database tables:
```python
class Article(Base):
    __tablename__ = "articles"
    id = Column(Integer, primary_key=True)
    title = Column(String(500), nullable=False)
    summary = Column(Text, nullable=False)
    domain = Column(String(20), default="Web3")
    # ...
```

**Pydantic Models** — Validates and serialises response data:
```python
class CapsuleOut(BaseModel):
    id: int
    title: str
    summary: str
    domain: str
    # ...
    model_config = {"from_attributes": True}  # reads from ORM objects
```

**FastAPI Dependency Injection** for the DB session:
```python
def get_db():
    db = SessionLocal()
    try:
        yield db      # give the DB session to the endpoint
    finally:
        db.close()    # always close it after the request

@app.get("/api/v1/capsules")
def get_capsules(db: Session = Depends(get_db)):
    return db.query(Article).all()
```

**feedparser** — A dedicated Python RSS parsing library (more reliable than manual XML parsing):
```python
feed = feedparser.parse(xml_text)
for entry in feed.entries[:10]:
    title = entry.title
    link  = entry.link
    desc  = entry.summary
```

---

### 3.3 Frontend: WeChat Mini Program

**Mini Program vs Regular Web App:**

| Feature | Web App | WeChat Mini Program |
|---|---|---|
| Language | HTML/CSS/JS | WXML/WXSS/JS |
| API calls | fetch / axios | wx.request / wx.cloud |
| Storage | localStorage | wx.setStorageSync |
| Navigation | window.location | wx.navigateTo / wx.switchTab |
| Distribution | Browser URL | WeChat QR code / search |

**File Structure of Each Page:**

Every Mini Program page has exactly 4 files:
```
pages/feed/
  index.js     ← JavaScript logic (like a React component's code)
  index.wxml   ← Template (like HTML)
  index.wxss   ← Styles (like CSS, but uses rpx units)
  index.json   ← Page-specific config (nav bar title, etc.)
```

**WXML (Template Language):**

WXML is WeChat's template language. It uses `{{ }}` for data binding and `wx:` directives:

```xml
<!-- Loop over capsules array -->
<view wx:for="{{capsules}}" wx:key="_id" bindtap="goToDetail" data-id="{{item._id}}">
  <text class="title">{{item.title}}</text>
  <text class="summary">{{item.summary}}</text>
</view>

<!-- Conditional rendering -->
<view wx:if="{{capsules.length === 0}}">No capsules yet.</view>
```

**rpx Units:**

WeChat uses `rpx` (responsive pixels) instead of `px`. The rule: `750rpx = full screen width` on any device. So `375rpx` is always half the screen, regardless of phone model. `28rpx` is roughly `14px` on a standard phone.

**The `Page()` Object:**

Each page's JS file calls `Page({ ... })` which is WeChat's equivalent of defining a component:

```javascript
Page({
  data: { capsules: [], loading: true },  // reactive state

  onLoad(options) { ... },   // called once when page first loads
  onShow()        { ... },   // called every time page becomes visible

  // Custom methods
  async loadCapsules() {
    const data = await app.callApi('getCapsules', { page: 1 });
    this.setData({ capsules: data.items });  // setData triggers re-render
  },
});
```

`setData()` is WeChat's equivalent of React's `setState()` — it updates the data and triggers a re-render of the template.

**Global `callApi` Helper:**

Instead of writing `wx.cloud.callFunction(...)` everywhere, `app.js` provides a centralised `callApi` method:

```javascript
// In app.js
callApi(type, params = {}) {
  return wx.cloud.callFunction({ name: 'finicalApi', data: { type, ...params } })
    .then(res => {
      if (!res.result.success) throw new Error(res.result.error);
      return res.result.data;
    });
},

// In any page — clean and simple
const capsules = await app.callApi('getCapsules', { domain: 'Web3' });
```

**Navigation:**

```javascript
// Navigate to a new page (adds to navigation stack, shows back button)
wx.navigateTo({ url: `/pages/detail/index?id=${id}` });

// Switch tab (for tab bar pages, no back button)
wx.switchTab({ url: '/pages/briefing/index' });

// Go back to previous page
wx.navigateBack();
```

**Pull-to-Refresh:**

Built into the `<scroll-view>` component:
```xml
<scroll-view
  scroll-y
  refresher-enabled
  refresher-triggered="{{refreshing}}"
  bindrefresherrefresh="onRefresh"
>
```

```javascript
async onRefresh() {
  this.setData({ refreshing: true });
  await this.loadData();
  this.setData({ refreshing: false });  // stops the spinner
},
```

**Infinite Scroll:**

When the user scrolls to the bottom, load the next page:
```xml
<scroll-view scroll-y bindscrolltolower="onScrollToLower">
```

```javascript
async onScrollToLower() {
  if (this.data.loadingMore || !this.data.hasMore) return;
  this.setData({ loadingMore: true });
  await this.loadCapsules(false);  // false = don't reset, append
  this.setData({ loadingMore: false });
},
```

---

### 3.4 Database Schema

**Cloud Database (WeChat):**

```
Collection: capsules
{
  _id:          auto-generated string ID
  title:        "Bitcoin hits all-time high of $75,000"
  summary:      "Bitcoin reached a new all-time high... [3 sentences]"
  content:      "[raw article text, first 2000 chars]"
  source_url:   "https://coindesk.com/markets/2024/..."
  source_name:  "CoinDesk"
  domain:       "Web3"           // or "HKStock"
  category:     "DeFi"           // Macro|Equities|DeFi|NFT|Regulation|Tech
  sentiment:    "Positive"       // Positive|Neutral|Negative
  url_hash:     "a3f9b2c1d4e5..."  // 20-char SHA-256 prefix
  published_at: Date             // original article publish time
  created_at:   Date             // when we saved it
}

Collection: daily_briefings
{
  _id:              auto ID
  date:             "2024-05-01"
  title:            "Daily Briefing — 2024-05-01"
  content:          "[2-3 paragraph AI-written briefing]"
  top_capsule_ids:  ["id1", "id2", "id3", "id4", "id5"]
  created_at:       Date
}

Collection: market_snapshots
{
  _id:   auto ID
  date:  "2024-05-01"
  coins: [
    { id: "bitcoin", symbol: "BTC", price_usd: 67000, change_24h: 2.5, market_cap: 1300000000000 },
    { id: "ethereum", symbol: "ETH", price_usd: 3500, change_24h: -1.2, market_cap: 420000000000 },
    ...
  ]
  created_at: Date
}
```

**Why `url_hash` and not just `source_url` for deduplication?**

- `url_hash` is fixed length (20 chars) regardless of URL length — faster to index
- Setting a uniqueness constraint on a short field is more efficient
- Hashing is deterministic: same URL → same hash, always
- The 20-char prefix of SHA-256 has an astronomically low collision probability for URLs

---

### 3.5 API Design

**The Single-Function Pattern (Cloud Functions):**

Unlike REST APIs where each endpoint is a separate URL, WeChat Cloud Functions expose a **single entry point** that routes based on a `type` field. This is called the **RPC (Remote Procedure Call)** pattern:

```
Traditional REST:          Cloud Function RPC:
GET /capsules/daily        callFunction({ type: 'getDailyCapsules' })
GET /capsules?page=2       callFunction({ type: 'getCapsules', page: 2 })
GET /capsules/:id          callFunction({ type: 'getCapsuleById', id: 'xxx' })
GET /briefing/daily        callFunction({ type: 'getDailyBriefing' })
```

**REST API (Standalone FastAPI):**

The standalone backend uses proper REST conventions with `GET/POST` and URL paths:

| Verb | Path | What it does |
|---|---|---|
| GET | `/api/v1/capsules/daily` | Today's capsules, accepts `?domain=Web3` |
| GET | `/api/v1/capsules` | Paginated history, accepts `?page=2&limit=20` |
| GET | `/api/v1/capsules/{id}` | Single capsule by integer ID |
| GET | `/api/v1/briefing/daily` | Today's briefing |
| GET | `/api/v1/market/snapshot` | Latest crypto prices |
| GET | `/api/v1/stats` | Today's count summary |
| POST | `/admin/trigger-aggregation` | Manually run scraper |

**Why `/api/v1/` prefix?**

The `/v1/` prefix allows future API versions (`/v2/`) without breaking existing clients. It's a best practice for public APIs.

---

### 3.6 Deployment with Docker

**Dockerfile Breakdown:**

```dockerfile
FROM python:3.11-slim          # Start with minimal Python image

WORKDIR /app                   # All commands run from /app

RUN apt-get install curl       # Install curl for health checks

COPY requirements.txt .        # Copy dependencies FIRST (layer caching)
RUN pip install -r requirements.txt  # Install before copying code

COPY . .                       # Copy application code LAST

EXPOSE 8000                    # Declare the port (documentation only)

HEALTHCHECK --interval=30s \   # Docker will check if app is alive
  CMD curl -f http://localhost:8000/health

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
```

**Why copy `requirements.txt` before copying code?**

Docker builds images in layers. If you copy code first and requirements second, any code change triggers a full re-install of all packages. Reversing the order means package installation is cached and re-used as long as `requirements.txt` doesn't change — dramatically faster rebuilds.

**docker-compose.yml:**

```yaml
services:
  backend:
    build: ./backend        # Build from our Dockerfile
    ports:
      - "8000:8000"         # host:container
    environment:
      - OPENAI_API_KEY=${OPENAI_API_KEY}  # from .env file
    volumes:
      - finical_data:/app/data  # persist SQLite DB outside container
    restart: unless-stopped     # auto-restart if it crashes
```

The `volumes` section is critical — without it, the SQLite database file would be lost every time the container restarts.

---

## 4. Beginner Learning Path

If you want to build a project like Finical from scratch, here is a structured path. Each step builds on the previous one.

---

### Stage 1: Web Basics (1-2 weeks)

Before touching WeChat Mini Programs, make sure you're comfortable with:

**JavaScript fundamentals:**
- Variables, functions, loops, objects, arrays
- `async/await` and Promises (critically important — almost everything in Finical is async)
- Array methods: `.map()`, `.filter()`, `.reduce()`, `.find()`
- Destructuring: `const { title, link } = item;`
- Spread operator: `{ ...existing, timeAgo: '5m ago' }`

**Concept to understand: Asynchronous programming**
```javascript
// Synchronous — waits for each step
const a = fetchData();     // blocks here until done
const b = processData(a);

// Asynchronous — runs in the background
async function loadData() {
  const a = await fetchData();   // waits without blocking
  const b = await processData(a);
  return b;
}

// Parallel async — run multiple things simultaneously
const [briefing, capsules] = await Promise.all([
  fetchBriefing(),   // these two fetch at the same time
  fetchCapsules(),
]);
```

**Practice project:** Build a simple news reader that fetches from a public RSS feed and displays headlines on a webpage using plain HTML/JS.

---

### Stage 2: REST APIs & HTTP (1 week)

**Key concepts:**
- HTTP methods: GET (read), POST (create), PUT (update), DELETE (remove)
- Request headers and response status codes (200 OK, 404 Not Found, 500 Server Error)
- JSON format for data exchange
- `async/await` with `fetch()` or `axios`

**Practice:** Use `axios` to call the CoinGecko API and display the top 10 cryptocurrencies.

```javascript
const { data } = await axios.get(
  'https://api.coingecko.com/api/v3/coins/markets',
  { params: { vs_currency: 'usd', per_page: 10 } }
);
console.log(data[0].name, data[0].current_price);
```

**Practice project:** A crypto price tracker — just `axios` + JSON display. No framework needed.

---

### Stage 3: RSS Parsing (3 days)

**What you'll learn:**
- XML structure (RSS is XML)
- Using `xml2js` to parse XML into JavaScript objects
- Handling CDATA sections, HTML in XML, missing fields

**Practice:**
```javascript
const axios = require('axios');
const { parseStringPromise } = require('xml2js');

const resp = await axios.get('https://cointelegraph.com/rss');
const parsed = await parseStringPromise(resp.data);
const items = parsed.rss.channel[0].item;

for (const item of items.slice(0, 5)) {
  console.log(item.title[0], item.link[0]);
}
```

**Practice project:** A terminal script that prints the latest 5 headlines from any RSS feed.

---

### Stage 4: WeChat Mini Program Basics (1-2 weeks)

**Key concepts:**
1. **Project structure** — every page has 4 files (.js, .wxml, .wxss, .json)
2. **Data binding** — `{{ variable }}` in WXML displays JS data
3. **`setData()`** — the only way to update what's displayed on screen
4. **Page lifecycle** — `onLoad`, `onShow`, `onHide`, `onUnload`
5. **`wx.navigateTo`** — how to go between pages
6. **`wx.request`** — how to call external APIs

**Hello World Mini Program:**
```javascript
// pages/index/index.js
Page({
  data: { message: 'Hello, World!' },

  onLoad() {
    setTimeout(() => {
      this.setData({ message: 'Hello, Finical!' });
    }, 2000);
  },
});
```
```xml
<!-- pages/index/index.wxml -->
<view>{{message}}</view>
```

**Practice project:** A Mini Program that shows today's date and a hardcoded list of 3 news headlines.

---

### Stage 5: WeChat Cloud Development (1 week)

**Key concepts:**
- Setting up a CloudBase environment
- Writing a cloud function (just a Node.js function with `exports.main`)
- Calling a cloud function from the Mini Program
- Cloud Database: creating collections, adding and querying documents

**Your first cloud function:**
```javascript
// cloudfunctions/hello/index.js
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = async (event, context) => {
  return { message: `Hello, ${event.name}!` };
};
```

```javascript
// miniprogram/pages/index/index.js
const result = await wx.cloud.callFunction({
  name: 'hello',
  data: { name: 'Finical' }
});
console.log(result.result.message); // "Hello, Finical!"
```

**Practice project:** A cloud function that reads from a Cloud Database collection and returns the data to the Mini Program.

---

### Stage 6: Integrating AI (3 days)

**Key concepts:**
- OpenAI API — how it works (system prompt + user prompt → completion)
- Token limits and cost estimation
- Graceful fallbacks when API is unavailable or quota exceeded

**Practice:** Write a Node.js script that takes a news headline as input and returns a 3-sentence summary using OpenAI.

```javascript
const resp = await axios.post(
  'https://api.openai.com/v1/chat/completions',
  {
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: 'Summarise in 3 sentences.' },
      { role: 'user', content: articleText },
    ],
    max_tokens: 200,
  },
  { headers: { Authorization: `Bearer ${OPENAI_API_KEY}` } }
);
console.log(resp.data.choices[0].message.content);
```

---

### Stage 7: Put It All Together

Now you have all the pieces. Build Finical step by step:

1. Create the CloudBase environment and 3 DB collections
2. Write the `aggregator` function (start with 1 RSS source)
3. Test by calling it manually: `callFunction({ name: 'aggregator', data: { type: 'aggregate' } })`
4. Write the `finicalApi` function with just `getCapsules`
5. Build the feed page that calls `getCapsules` and displays cards
6. Add the detail page
7. Add more RSS sources
8. Add OpenAI summarisation
9. Add the daily briefing
10. Add market snapshot from CoinGecko
11. Add category tabs and filtering
12. Polish the UI

**Milestone testing after each step:**
- After step 3: Cloud DB should have documents in `capsules` collection
- After step 5: Feed page should show article cards
- After step 8: Capsule summaries should be coherent paragraphs
- After step 10: Briefing tab should show today's briefing

---

## 5. Key Concepts Explained

### What is a Cloud Function?

A cloud function is a small piece of code that runs on a server managed entirely by someone else (WeChat/AWS/Google). You write the function, upload it, and it runs when called. You don't manage servers, operating systems, or scaling.

In Finical:
- `aggregator` runs every 2 hours (scheduled)
- `finicalApi` runs when the Mini Program calls it (on-demand)

### What is a Document Database vs Relational Database?

**Relational (SQL):** Strict schema, tables with rows and columns, JOINs between tables.
```sql
SELECT * FROM articles WHERE domain = 'Web3' LIMIT 20;
```

**Document (NoSQL):** Flexible schema, each document is a JSON object, no JOINs.
```javascript
db.collection('capsules').where({ domain: 'Web3' }).limit(20).get();
```

WeChat's Cloud Database is a document store. It's perfect for this project because every article has slightly different fields and we don't need complex joins.

### What is Idempotency?

A function is **idempotent** if calling it multiple times gives the same result as calling it once.

Finical's daily briefing is idempotent — if called twice for the same day, it deletes the existing one and creates a fresh one:
```javascript
// Delete existing briefing for today if any
const existing = await db.collection('daily_briefings').where({ date: todayStr }).get();
for (const doc of existing.data) {
  await db.collection('daily_briefings').doc(doc._id).remove();
}
// Then create new one
await db.collection('daily_briefings').add({ data: { date: todayStr, content: ... } });
```

This is important for scheduled jobs — if they run twice accidentally, you want the same correct state.

### What is a SHA-256 Hash?

SHA-256 is a one-way mathematical function that converts any string into a fixed-length 64-character hex string. The same input always produces the same output, but you can't reverse it.

```
"https://coindesk.com/bitcoin-article"  →  "a3f9b2c1d4e5f6a7b8c9..."  (always the same)
"https://cointelegraph.com/eth-article"  →  "d7e8f1a2b3c4d5e6f7a8..."  (completely different)
```

Finical uses the first 20 characters as a compact, unique identifier for deduplication.

---

## 6. Code Walkthroughs

### Walk-through: One Complete Aggregation Cycle

```
1. Cron trigger fires → calls aggregator({ type: 'aggregate' })

2. fetchAndAggregate() starts:

   2a. Fire 6 HTTP GET requests simultaneously:
       GET https://cointelegraph.com/rss
       GET https://coindesk.com/arc/outboundfeeds/rss/
       GET https://decrypt.co/feed
       GET https://cryptoslate.com/feed/
       GET https://www.scmp.com/rss/92/feed
       GET https://www1.hkej.com/rss/investment

   2b. For each successful response:
       - Parse XML with xml2js
       - Extract title, link, description from each <item>
       - Strip HTML tags from description
       - Limit to 10 items per source

   2c. Query DB for url_hashes created in last 72 hours
       → builds a Set for O(1) deduplication checks

   2d. For each new item (not in dedup Set):
       i.   Compute sha256(url).substring(0, 20) → url_hash
       ii.  Call aiSummarise(title, content):
            → if OPENAI_API_KEY set: GPT-4o-mini → 3-sentence summary
            → else: take first 3 sentences from content
       iii. Call categoriseByKeywords(title, content):
            → count keyword matches per category
            → return category with highest score
       iv.  Call detectSentiment(title + content):
            → count positive/negative word matches
            → return Positive/Neutral/Negative
       v.   db.collection('capsules').add({ data: { ... } })

3. Return { success: true, newCount: 14, totalFetched: 52 }
```

### Walk-through: User Opens Feed Page

```
1. User opens Mini Program
   → app.js onLaunch fires
   → wx.cloud.init({ env: '...' }) sets up Cloud SDK

2. feed/index.js onLoad fires:
   → setData({ loading: true })
   → Fires 4 parallel requests:
     a. callApi('getDailyBriefing')    → finicalApi → DB read
     b. callApi('getMarketSnapshot')   → finicalApi → DB read
     c. callApi('getStats')            → finicalApi → 3 parallel DB counts
     d. callApi('getCapsules', { page: 1 }) → finicalApi → DB read

3. As each request completes:
   → setData({ briefing: ... })       → WXML re-renders briefing banner
   → setData({ snapshot: ... })       → WXML re-renders market strip
   → setData({ stats: ..., tabs: ... }) → WXML re-renders tab counts
   → setData({ capsules: ... })       → WXML re-renders capsule list

4. setData({ loading: false })        → skeleton screens disappear

5. User taps a capsule card:
   → goToDetail(e) fires
   → wx.navigateTo({ url: '/pages/detail/index?id=abc123' })

6. detail/index.js onLoad({ id: 'abc123' }) fires:
   → callApi('getCapsuleById', { id: 'abc123' })
   → setData({ capsule: data })
   → wx.setNavigationBarTitle({ title: 'Bitcoin hits...' })
```

---

## 7. Common Patterns Used

### Pattern 1: Graceful Degradation

Every external API call (OpenAI, CoinGecko, RSS feeds) has a fallback:

```javascript
try {
  const result = await callExternalApi();
  return result;
} catch (error) {
  console.warn('External API failed, using fallback:', error.message);
  return fallbackResult;  // never crash, always return something
}
```

### Pattern 2: Parallel Data Loading

Instead of sequential fetches, fire all requests simultaneously and wait for all of them:

```javascript
// SLOW: sequential (sum of all response times)
const briefing  = await loadBriefing();
const snapshot  = await loadSnapshot();
const stats     = await loadStats();

// FAST: parallel (max of all response times)
const [briefing, snapshot, stats] = await Promise.all([
  loadBriefing(),
  loadSnapshot(),
  loadStats(),
]);
```

### Pattern 3: Optimistic UI State

Update the UI immediately, then handle errors:

```javascript
switchTab(e) {
  const key = e.currentTarget.dataset.key;
  // Update tab immediately, don't wait for data
  this.setData({ activeTab: key, loading: true });
  // Load data in the background
  this.loadCapsules(true).finally(() => this.setData({ loading: false }));
},
```

### Pattern 4: Normalising Data for Display

Transform raw API data into display-ready format once, when it arrives:

```javascript
function processCapsules(items) {
  return items.map(c => ({
    ...c,
    timeAgo: timeAgo(c.published_at),     // "3h ago" instead of raw Date
    priceFormatted: formatPrice(c.price), // "$67,234" instead of 67234.12
  }));
}

// When data arrives:
const data = await app.callApi('getCapsules', { ... });
const processed = processCapsules(data.items);  // transform once
this.setData({ capsules: processed });           // display-ready
```

### Pattern 5: Admin Trigger Buttons

Exposing admin functionality directly in the UI (during development) avoids needing a separate admin panel:

```javascript
async triggerAggregation() {
  wx.showLoading({ title: 'Aggregating…', mask: true });
  try {
    const result = await app.callApi('triggerAggregation');
    wx.showToast({ title: `Done! ${result.newCount} new articles`, icon: 'success' });
  } finally {
    wx.hideLoading();
  }
}
```

---

## 8. Troubleshooting Guide

### Problem: "Environment not found" when calling cloud function

**Cause:** The `env` field in `miniprogram/app.js` is empty or wrong.

**Fix:**
1. Open WeChat DevTools
2. Click "Cloud Development" in the toolbar
3. Note the Environment ID (format: `prod-xxxxx`)
4. Set it in `app.js`: `env: 'prod-xxxxx'`

---

### Problem: Cloud function deploy fails

**Cause:** Usually Node.js version mismatch or missing `package.json`.

**Fix:**
1. Right-click the cloud function folder
2. Select "Upload and Deploy: Cloud Install Dependencies" (NOT "Local Install")
3. Check the CloudBase console for the error log
4. Ensure the function uses Node.js 16 (set in CloudBase console → Cloud Functions → Settings)

---

### Problem: 0 articles after running aggregation

**Possible causes:**
1. **RSS feed blocked** — Some feeds may be geo-blocked from Chinese servers
2. **XML parsing error** — Feed format changed
3. **Network timeout** — Increase the `timeout` value in `axios.get()`

**Debug steps:**
1. In CloudBase console → Cloud Functions → `aggregator` → Logs
2. Look for `[aggregator] X failed: ` messages
3. Try calling the RSS URL directly from a browser to verify it's accessible

---

### Problem: OpenAI returning 429 (rate limit)

**Cause:** Too many requests per minute to the API.

**Fix:**
- Add `await new Promise(r => setTimeout(r, 1000))` between AI calls
- Or reduce `MAX_ITEMS_PER_SOURCE` from 10 to 5
- Or use the free extractive fallback (remove the API key)

---

### Problem: Mini Program shows blank screen

**Cause:** Usually a JavaScript error in `onLoad`.

**Debug:**
1. Open the Console tab in WeChat DevTools
2. Look for red error messages
3. Common culprits: `Cannot read property X of undefined` — add null checks

```javascript
// Instead of:
const preview = data.content.substring(0, 100);

// Use optional chaining:
const preview = data.content?.substring(0, 100) ?? '';
```

---

### Problem: CoinGecko returns empty or 429

**Cause:** CoinGecko free tier has rate limits (30 calls/minute).

**Fix:** The snapshot runs every 30 minutes — this should stay well within limits. If you're testing manually and hitting limits, wait a minute before retrying.

---

## 9. Extension Ideas

Once you've understood the base project, here are ways to extend it:

### Easier Extensions
- **Add more RSS sources** — Find more HK finance feeds, add to `RSS_SOURCES` array
- **Add more categories** — Extend `CATEGORY_KEYWORDS` with new categories (e.g., "Commodities", "FX")
- **Improve sentiment** — Use a proper NLP library like `sentiment` (npm) instead of keyword matching
- **Add article age display** — Color-code capsules by how old they are

### Medium Difficulty
- **User bookmarks** — Store favourite capsule IDs in WeChat's `wx.setStorageSync`
- **Search functionality** — Add a search bar that filters capsules by keyword
- **Notification system** — Use WeChat's subscription messages to push breaking news
- **Chinese/English toggle** — Store user preference, pass language param to OpenAI

### Advanced Extensions
- **Personalisation** — Track which categories a user reads most, adjust feed ranking
- **Trending topics** — Count how often keywords appear across today's articles, surface hot topics
- **Source credibility scoring** — Weight articles from more reputable sources higher
- **Price alerts** — Trigger a notification when a coin moves more than X% in 24h
- **Multi-language support** — Auto-detect article language, translate to user's preferred language
- **Vector search** — Store article embeddings, implement "similar articles" feature
- **Sentiment trends** — Track sentiment score over time, visualise with a chart component

---

## Summary

Finical demonstrates how to build a real-world, production-quality mini application by combining:

| Skill | How it's used |
|---|---|
| **HTTP & APIs** | Fetching RSS feeds, calling OpenAI, calling CoinGecko |
| **XML Parsing** | Extracting structured data from RSS XML |
| **Async JavaScript** | `Promise.allSettled` for concurrent fetching |
| **AI Integration** | GPT-4o-mini for summarisation with graceful fallback |
| **Cloud Functions** | Serverless backend on WeChat CloudBase |
| **Scheduled Jobs** | Cron-based automatic data updates |
| **Document Database** | Storing and querying JSON documents |
| **WeChat Mini Program** | Mobile-first UI with WXML/WXSS |
| **Data Processing** | Deduplication, categorisation, sentiment analysis |
| **Docker** | Containerised standalone deployment |
| **FastAPI + Python** | REST API alternative backend |

The key insight of the project is **separation of concerns**: the `aggregator` does the heavy lifting (slow, scheduled), `finicalApi` serves the results (fast, on-demand), and the Mini Program purely renders data. Each piece is simple; the system is powerful.
