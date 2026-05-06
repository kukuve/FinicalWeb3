# Finical — HK Stock & Web3 Daily Intelligence Capsule
## Product Requirements Document (PRD) · v1.0

---

## 1. Overview

**Finical** is a daily "condensed capsule" AI news aggregator focused on the Hong Kong stock market and Web3/crypto intelligence. The system automatically aggregates news from multiple authoritative sources, applies AI to produce 3-sentence summaries, categorises content by sector, and delivers a curated daily feed to users through a WeChat Mini Program.

**Target users:** HK retail investors and Web3 enthusiasts who want concise, signal-rich daily briefings without information overload.

---

## 2. Goals & Non-Goals

### Goals (MVP)
- Aggregate HK stock and Web3 news from free public RSS/API sources
- Generate AI-powered "capsule" summaries (3-sentence format)
- Auto-categorise and tag content by sector and domain
- Deliver a scrollable daily feed via WeChat Mini Program
- Provide a daily AI-generated market briefing banner
- Support pull-to-refresh and category filtering

### Non-Goals (MVP)
- Real-time tick-by-tick stock price streaming
- Portfolio management or trading capabilities
- User accounts, login, or persistent preferences
- Push notifications (Phase 2)
- Paid subscriptions or ads

---

## 3. Functional Requirements

### 3.1 Data Aggregation
| ID | Requirement | Priority |
|---|---|---|
| F1 | Fetch HK stock news from RSS: SCMP Finance, HKEJ | P0 |
| F2 | Fetch Web3 news from RSS: CoinDesk, Cointelegraph, Decrypt, CryptoSlate | P0 |
| F3 | Fetch crypto market snapshot from CoinGecko API (top coins by market cap) | P1 |
| F4 | Run aggregation every 2 hours via scheduled cloud function trigger | P0 |
| F5 | Deduplicate articles by URL hash within a 72-hour sliding window | P0 |
| F6 | Limit 10 articles per source per run to respect rate limits | P0 |

### 3.2 AI Processing
| ID | Requirement | Priority |
|---|---|---|
| F7 | Summarise each article into a 3-sentence capsule (AI or extractive fallback) | P0 |
| F8 | Auto-categorise into sectors: Macro, Equities, DeFi, NFT, Regulation, Tech | P0 |
| F9 | Assign domain: HKStock or Web3 | P0 |
| F10 | Extract sentiment: Positive / Neutral / Negative (keyword heuristic) | P1 |
| F11 | Generate daily market briefing from top 5 capsules at 07:00 HKT | P1 |

### 3.3 Cloud Function API (finicalApi)
| ID | Type | Endpoint / Action | Description |
|---|---|---|---|
| F12 | Cloud Function | `getDailyCapsules` | Today's capsules, optional domain/category filter |
| F13 | Cloud Function | `getCapsules` | Paginated capsules with filters |
| F14 | Cloud Function | `getCapsuleById` | Single capsule by DB _id |
| F15 | Cloud Function | `getDailyBriefing` | Today's AI-generated briefing |
| F16 | Cloud Function | `triggerAggregation` | Manual admin-triggered aggregation |
| F17 | Cloud Function | `getMarketSnapshot` | Latest crypto prices from CoinGecko |

### 3.4 WeChat Mini Program
| ID | Requirement | Priority |
|---|---|---|
| F18 | Feed page: daily capsule list with pull-to-refresh | P0 |
| F19 | Category filter tabs: All / HK Stock / Web3 | P0 |
| F20 | Daily briefing banner at top of feed | P0 |
| F21 | Capsule cards with title, summary, category badge, sentiment indicator | P0 |
| F22 | Detail page: full capsule, source link copy, sentiment | P0 |
| F23 | Briefing page: full daily briefing text | P1 |
| F24 | Market snapshot widget: top 5 crypto prices | P1 |
| F25 | Empty state and loading skeleton | P0 |

---

## 4. Technical Architecture

### 4.1 System Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                     WeChat Cloud Development                    │
│                                                                 │
│  ┌──────────────────┐        ┌──────────────────────────────┐  │
│  │  Mini Program    │        │   Cloud Functions            │  │
│  │  (Frontend)      │◄──────►│                              │  │
│  │                  │        │  • aggregator (scheduled)    │  │
│  │  pages/feed      │        │  • finicalApi (on-demand)    │  │
│  │  pages/detail    │        │                              │  │
│  │  pages/briefing  │        └──────────────┬───────────────┘  │
│  └──────────────────┘                       │                  │
│                                   ┌──────────▼──────────┐      │
│                                   │   Cloud Database    │      │
│                                   │                     │      │
│                                   │  • capsules         │      │
│                                   │  • daily_briefings  │      │
│                                   │  • market_snapshots │      │
│                                   └─────────────────────┘      │
└─────────────────────────────────────────────────────────────────┘
         │ External calls                │ External calls
         ▼                               ▼
  ┌─────────────┐               ┌──────────────────┐
  │  RSS Feeds  │               │  External APIs   │
  │  (6 sources)│               │  OpenAI, CoinGecko│
  └─────────────┘               └──────────────────┘

Standalone Backend (Optional):
  FastAPI + SQLite/PostgreSQL  →  docker-compose deployment
```

### 4.2 Technology Stack

| Layer | Technology | Notes |
|---|---|---|
| Mini Program Frontend | WeChat WXML/WXSS/JS | WX Cloud SDK |
| Cloud Backend | WeChat CloudBase Cloud Functions | Node.js 16 runtime |
| Database | WeChat Cloud Database (JSON) | Document-store, free tier |
| Scheduling | CloudBase Scheduled Triggers | Cron-based |
| HTTP Client | axios 1.x | In cloud functions |
| XML Parsing | xml2js | RSS feed parsing |
| AI Summarisation | OpenAI GPT-4o-mini (optional) | Extractive fallback |
| Crypto Prices | CoinGecko Free API | No key required |
| Standalone Backend | FastAPI + Python 3.11 | Docker alternative |
| Standalone DB | SQLite (dev) / PostgreSQL (prod) | SQLAlchemy ORM |

### 4.3 Cloud Database Schema

```
Collection: capsules
{
  _id: string                    // auto-generated
  title: string                  // article title
  summary: string                // 3-sentence capsule
  content: string                // raw content (truncated 2000 chars)
  source_url: string             // original article URL
  source_name: string            // e.g., "CoinDesk"
  domain: string                 // "HKStock" | "Web3"
  category: string               // "Macro"|"Equities"|"DeFi"|"NFT"|"Regulation"|"Tech"
  sentiment: string              // "Positive"|"Neutral"|"Negative"
  url_hash: string               // sha256 prefix for deduplication
  published_at: Date
  created_at: Date
}

Collection: daily_briefings
{
  _id: string
  date: string                   // "YYYY-MM-DD"
  title: string
  content: string                // full briefing text
  top_capsule_ids: string[]
  created_at: Date
}

Collection: market_snapshots
{
  _id: string
  date: string                   // "YYYY-MM-DD"
  coins: Array<{
    id: string, name: string, symbol: string,
    price_usd: number, change_24h: number, market_cap: number
  }>
  created_at: Date
}
```

### 4.4 Data Sources

| Domain | Source | URL | Type | Cost |
|---|---|---|---|---|
| Web3 | CoinDesk | coindesk.com/arc/outboundfeeds/rss/ | RSS | Free |
| Web3 | Cointelegraph | cointelegraph.com/rss | RSS | Free |
| Web3 | Decrypt | decrypt.co/feed | RSS | Free |
| Web3 | CryptoSlate | cryptoslate.com/feed/ | RSS | Free |
| HKStock | SCMP Finance | scmp.com/rss/92/feed | RSS | Free |
| HKStock | HKEJ | hkej.com/rss | RSS | Free |
| Crypto | CoinGecko | api.coingecko.com/api/v3 | REST | Free tier |

---

## 5. Development Phases

### Phase 1 — Backend / Cloud Functions (Days 1–2)
- [x] Scaffold cloud function: `aggregator`
- [x] Implement RSS fetcher (axios + xml2js)
- [x] Implement deduplication logic (url_hash)
- [x] Implement AI summarisation (OpenAI + extractive fallback)
- [x] Implement keyword-based categorisation
- [x] Configure scheduled trigger (every 2 hours)
- [x] Scaffold cloud function: `finicalApi`
- [x] Implement all API action handlers

### Phase 2 — Frontend / Mini Program (Days 3–4)
- [x] Update app.js / app.json / app.wxss
- [x] Build `pages/feed/index` — main feed with category tabs
- [x] Build `pages/detail/index` — capsule detail
- [x] Build `pages/briefing/index` — daily briefing

### Phase 3 — Standalone Backend (Days 4–5)
- [x] Scaffold FastAPI backend under `backend/`
- [x] Mirror all aggregation and API logic
- [x] Create Docker + docker-compose config

### Phase 4 — Docs & Testing (Day 5)
- [x] Write README.md with setup, deployment, testing guide
- [x] Verify cloud function deployability
- [x] End-to-end smoke test

---

## 6. Deliverables

| # | Deliverable | Path |
|---|---|---|
| 1 | Requirements document | `plan.md` |
| 2 | Aggregator cloud function | `cloudfunctions/aggregator/` |
| 3 | API cloud function | `cloudfunctions/finicalApi/` |
| 4 | Mini Program frontend | `miniprogram/pages/feed|detail|briefing/` |
| 5 | Standalone FastAPI backend | `backend/` |
| 6 | Docker orchestration | `docker-compose.yml` |
| 7 | Setup & deployment guide | `README.md` |

---

## 7. Success Criteria

| Metric | Target |
|---|---|
| Articles ingested per aggregation run | ≥ 10 |
| Capsule summary quality | Coherent 3-sentence paragraph |
| Feed API response time | < 500ms (cloud function cold start included) |
| Mini Program feed renders | Correctly in WeChat DevTools preview |
| Deduplication accuracy | 0 duplicate articles in 24h |
| Error rate | < 5% in continuous 24h operation |
