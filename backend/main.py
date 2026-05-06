"""
Finical Backend — Standalone FastAPI Server
Alternative to WeChat CloudBase for self-hosted / cloud VM deployment.

Usage:
    pip install -r requirements.txt
    uvicorn main:app --reload
"""

import os
import json
import asyncio
import hashlib
import logging
from datetime import datetime, date, timedelta
from typing import List, Optional
from contextlib import asynccontextmanager

import httpx
import feedparser
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, Depends
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import (
    create_engine, Column, Integer, String, Text, DateTime, Date, Index
)
from sqlalchemy.orm import DeclarativeBase, sessionmaker, Session
from apscheduler.schedulers.asyncio import AsyncIOScheduler

load_dotenv()

# ─── Config ───────────────────────────────────────────────────────────────────

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./data/finical.db")
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO")

logging.basicConfig(level=getattr(logging, LOG_LEVEL))
logger = logging.getLogger("finical")

os.makedirs("data", exist_ok=True)

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {},
    pool_pre_ping=True,
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


# ─── Database Models ──────────────────────────────────────────────────────────

class Base(DeclarativeBase):
    pass


class Article(Base):
    __tablename__ = "articles"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(500), nullable=False)
    summary = Column(Text, nullable=False)
    content = Column(Text, default="")
    source_url = Column(String(1000), unique=True, nullable=False)
    source_name = Column(String(100), default="")
    domain = Column(String(20), default="Web3")        # HKStock | Web3
    category = Column(String(50), default="General")   # DeFi | Equities | ...
    sentiment = Column(String(20), default="Neutral")  # Positive | Neutral | Negative
    url_hash = Column(String(24), unique=True, nullable=False)
    published_at = Column(DateTime, default=datetime.utcnow)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)


class DailyBriefing(Base):
    __tablename__ = "daily_briefings"

    id = Column(Integer, primary_key=True)
    date = Column(Date, unique=True, nullable=False)
    title = Column(String(200), default="Daily Briefing")
    content = Column(Text, nullable=False)
    top_article_ids = Column(String, default="[]")  # JSON
    created_at = Column(DateTime, default=datetime.utcnow)


class MarketSnapshot(Base):
    __tablename__ = "market_snapshots"

    id = Column(Integer, primary_key=True)
    date = Column(Date, unique=True, nullable=False)
    coins = Column(Text, default="[]")  # JSON
    created_at = Column(DateTime, default=datetime.utcnow)


Base.metadata.create_all(bind=engine)


# ─── Schemas ──────────────────────────────────────────────────────────────────

class CapsuleOut(BaseModel):
    id: int
    title: str
    summary: str
    content: str = ""
    source_url: str
    source_name: str
    domain: str
    category: str
    sentiment: str
    published_at: datetime
    created_at: datetime

    model_config = {"from_attributes": True}


class BriefingOut(BaseModel):
    id: int
    date: date
    title: str
    content: str

    model_config = {"from_attributes": True}


class SnapshotOut(BaseModel):
    id: int
    date: date
    coins: list

    model_config = {"from_attributes": True}


class PaginatedCapsules(BaseModel):
    items: List[CapsuleOut]
    total: int
    page: int
    limit: int
    has_more: bool


# ─── Sources ──────────────────────────────────────────────────────────────────

RSS_SOURCES = [
    {"name": "CoinDesk",      "url": "https://www.coindesk.com/arc/outboundfeeds/rss/", "domain": "Web3",    "category": "DeFi"},
    {"name": "Cointelegraph", "url": "https://cointelegraph.com/rss",                   "domain": "Web3",    "category": "DeFi"},
    {"name": "Decrypt",       "url": "https://decrypt.co/feed",                          "domain": "Web3",    "category": "DeFi"},
    {"name": "CryptoSlate",   "url": "https://cryptoslate.com/feed/",                    "domain": "Web3",    "category": "DeFi"},
    {"name": "SCMP Finance",  "url": "https://www.scmp.com/rss/92/feed",                 "domain": "HKStock", "category": "Equities"},
    {"name": "HKEJ",          "url": "https://www1.hkej.com/rss/investment",             "domain": "HKStock", "category": "Equities"},
]

CATEGORY_KEYWORDS = {
    "Macro":       ["fed", "interest rate", "inflation", "gdp", "economy", "recession", "central bank"],
    "Equities":    ["stock", "shares", "hkex", "ipo", "earnings", "dividend", "hang seng", "equity"],
    "DeFi":        ["defi", "bitcoin", "ethereum", "crypto", "blockchain", "token", "web3", "tvl"],
    "NFT":         ["nft", "non-fungible", "opensea", "collectible", "digital art"],
    "Regulation":  ["sec", "regulation", "compliance", "law", "sfc", "enforcement", "ban"],
    "Tech":        ["ai", "artificial intelligence", "chip", "semiconductor", "cloud", "llm"],
}


# ─── Utility ──────────────────────────────────────────────────────────────────

def url_hash(url: str) -> str:
    return hashlib.sha256(url.encode()).hexdigest()[:20]


def categorise(title: str, content: str) -> str:
    text = (title + " " + content).lower()
    scores = {cat: sum(1 for kw in kws if kw in text) for cat, kws in CATEGORY_KEYWORDS.items()}
    best = max(scores, key=scores.get)
    return best if scores[best] > 0 else "General"


def detect_sentiment(text: str) -> str:
    t = text.lower()
    pos = sum(1 for w in ["surge", "rally", "gain", "rise", "soar", "record", "bull", "adopt", "approve", "growth"] if w in t)
    neg = sum(1 for w in ["crash", "fall", "drop", "plunge", "bear", "ban", "hack", "collapse", "fraud", "debt"] if w in t)
    if pos > neg: return "Positive"
    if neg > pos: return "Negative"
    return "Neutral"


def extractive_summarise(text: str, max_sentences: int = 3) -> str:
    import re
    sentences = re.split(r'(?<=[.!?])\s+', text)
    sentences = [s.strip() for s in sentences if 20 < len(s.strip()) < 500]
    return " ".join(sentences[:max_sentences]) or text[:300]


# ─── AI Summarisation ─────────────────────────────────────────────────────────

async def ai_summarise(title: str, content: str) -> str:
    if not OPENAI_API_KEY:
        return extractive_summarise(content or title)
    prompt = f"Title: {title}\nContent: {(content or '')[:2500]}"
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            r = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {OPENAI_API_KEY}"},
                json={
                    "model": "gpt-4o-mini",
                    "messages": [
                        {"role": "system", "content": "Summarise this news article in exactly 3 concise sentences. Match the article's language."},
                        {"role": "user", "content": prompt},
                    ],
                    "temperature": 0.4,
                    "max_tokens": 200,
                },
            )
            r.raise_for_status()
            return r.json()["choices"][0]["message"]["content"].strip()
    except Exception as e:
        logger.warning("OpenAI error: %s — using extractive fallback", e)
        return extractive_summarise(content or title)


# ─── RSS Fetching ─────────────────────────────────────────────────────────────

async def fetch_rss(source: dict) -> list:
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            r = await client.get(source["url"], headers={"User-Agent": "FinicalBot/1.0"})
            r.raise_for_status()
            xml = r.text
    except Exception as e:
        logger.warning("Failed to fetch %s: %s", source["name"], e)
        return []

    feed = feedparser.parse(xml)
    items = []
    for entry in feed.entries[:10]:
        title = getattr(entry, "title", "").strip()
        link = getattr(entry, "link", "").strip()
        summary = getattr(entry, "summary", "") or getattr(entry, "description", "")
        # Strip HTML
        import re
        summary = re.sub(r"<[^>]+>", " ", summary).strip()[:2000]
        if not title or not link:
            continue
        pub = getattr(entry, "published_parsed", None)
        published_at = datetime(*pub[:6]) if pub else datetime.utcnow()
        items.append({
            "title": title,
            "source_url": link,
            "content": summary,
            "source_name": source["name"],
            "domain": source["domain"],
            "category": source["category"],
            "published_at": published_at,
        })
    logger.info("Fetched %d items from %s", len(items), source["name"])
    return items


# ─── Aggregation Job ──────────────────────────────────────────────────────────

async def run_aggregation():
    logger.info("Starting aggregation…")
    db: Session = SessionLocal()
    try:
        window = datetime.utcnow() - timedelta(hours=72)
        existing = db.query(Article.url_hash).filter(Article.created_at >= window).all()
        existing_hashes = {row[0] for row in existing}

        results = await asyncio.gather(
            *[fetch_rss(src) for src in RSS_SOURCES], return_exceptions=True
        )

        new_count = 0
        for batch in results:
            if isinstance(batch, Exception):
                continue
            for item in batch:
                h = url_hash(item["source_url"])
                if h in existing_hashes:
                    continue
                try:
                    summary = await ai_summarise(item["title"], item["content"])
                    category = categorise(item["title"], item["content"]) or item["category"]
                    sentiment = detect_sentiment(item["title"] + " " + item["content"])
                    article = Article(
                        title=item["title"],
                        summary=summary,
                        content=item["content"],
                        source_url=item["source_url"],
                        source_name=item["source_name"],
                        domain=item["domain"],
                        category=category,
                        sentiment=sentiment,
                        url_hash=h,
                        published_at=item["published_at"],
                        created_at=datetime.utcnow(),
                    )
                    db.add(article)
                    db.flush()
                    existing_hashes.add(h)
                    new_count += 1
                except Exception as e:
                    logger.error("Error saving article: %s", e)
        db.commit()
        logger.info("Aggregation complete. New: %d", new_count)
        return {"new_count": new_count}
    finally:
        db.close()


async def generate_daily_briefing():
    today = date.today()
    db: Session = SessionLocal()
    try:
        start = datetime.combine(today, datetime.min.time())
        articles = (
            db.query(Article)
            .filter(Article.created_at >= start)
            .order_by(Article.id.desc())
            .limit(5)
            .all()
        )
        if not articles:
            logger.info("No articles for briefing today")
            return

        headlines = "\n".join(f"{i+1}. [{a.domain}] {a.title}" for i, a in enumerate(articles))
        content = f"Today's Top Stories:\n\n{headlines}"

        if OPENAI_API_KEY:
            try:
                async with httpx.AsyncClient(timeout=45.0) as client:
                    r = await client.post(
                        "https://api.openai.com/v1/chat/completions",
                        headers={"Authorization": f"Bearer {OPENAI_API_KEY}"},
                        json={
                            "model": "gpt-4o-mini",
                            "messages": [
                                {"role": "system", "content": "Write a 2-paragraph daily market briefing for HK stock and Web3 investors based on these headlines. Be analytical and insightful."},
                                {"role": "user", "content": headlines},
                            ],
                            "temperature": 0.6,
                            "max_tokens": 400,
                        },
                    )
                    r.raise_for_status()
                    content = r.json()["choices"][0]["message"]["content"].strip()
            except Exception as e:
                logger.warning("OpenAI briefing error: %s", e)

        existing = db.query(DailyBriefing).filter(DailyBriefing.date == today).first()
        if existing:
            db.delete(existing)

        briefing = DailyBriefing(
            date=today,
            title=f"Daily Briefing — {today.isoformat()}",
            content=content,
            top_article_ids=json.dumps([a.id for a in articles]),
            created_at=datetime.utcnow(),
        )
        db.add(briefing)
        db.commit()
        logger.info("Briefing generated for %s", today)
    finally:
        db.close()


async def fetch_market_snapshot():
    today = date.today()
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            r = await client.get(
                "https://api.coingecko.com/api/v3/coins/markets",
                params={"vs_currency": "usd", "order": "market_cap_desc", "per_page": 10, "page": 1},
                headers={"Accept": "application/json"},
            )
            r.raise_for_status()
            coins = [
                {
                    "id": c["id"], "name": c["name"], "symbol": c["symbol"].upper(),
                    "price_usd": c["current_price"],
                    "change_24h": c["price_change_percentage_24h"],
                    "market_cap": c["market_cap"],
                }
                for c in r.json()
            ]
    except Exception as e:
        logger.error("CoinGecko error: %s", e)
        return

    db: Session = SessionLocal()
    try:
        existing = db.query(MarketSnapshot).filter(MarketSnapshot.date == today).first()
        if existing:
            db.delete(existing)
        db.add(MarketSnapshot(date=today, coins=json.dumps(coins), created_at=datetime.utcnow()))
        db.commit()
        logger.info("Market snapshot saved")
    finally:
        db.close()


# ─── Lifespan ─────────────────────────────────────────────────────────────────


@asynccontextmanager
async def lifespan(app: FastAPI):
    scheduler = AsyncIOScheduler(timezone="Asia/Hong_Kong")
    # Aggregation every 2 hours; first run in 15s
    scheduler.add_job(run_aggregation, "interval", hours=2, id="agg",
                      next_run_time=datetime.utcnow() + timedelta(seconds=15))
    # Daily briefing at 07:00 HKT
    scheduler.add_job(generate_daily_briefing, "cron", hour=7, minute=0, id="brief")
    # Market snapshot every 30 minutes
    scheduler.add_job(fetch_market_snapshot, "interval", minutes=30, id="snap",
                      next_run_time=datetime.utcnow() + timedelta(seconds=5))
    scheduler.start()
    logger.info("Finical backend started. Scheduler running.")
    yield
    scheduler.shutdown()
    logger.info("Finical backend stopped.")


app = FastAPI(
    title="Finical API",
    description="HK Stock & Web3 Daily Intelligence Capsule API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ─── DB Dependency ────────────────────────────────────────────────────────────

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# ─── Endpoints ────────────────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {"status": "ok", "timestamp": datetime.utcnow().isoformat(), "version": "1.0.0"}


@app.get("/api/v1/capsules/daily", response_model=List[CapsuleOut], tags=["Capsules"])
def get_daily_capsules(
    domain: Optional[str] = Query(None, description="HKStock | Web3"),
    category: Optional[str] = Query(None),
    limit: int = Query(30, ge=1, le=50),
    db: Session = Depends(get_db),
):
    """Return today's capsules, optionally filtered by domain/category."""
    today_start = datetime.combine(date.today(), datetime.min.time())
    q = db.query(Article).filter(Article.created_at >= today_start)
    if domain:
        q = q.filter(Article.domain == domain)
    if category:
        q = q.filter(Article.category == category)
    return q.order_by(Article.created_at.desc()).limit(limit).all()


@app.get("/api/v1/capsules", response_model=PaginatedCapsules, tags=["Capsules"])
def get_capsules(
    domain: Optional[str] = Query(None),
    category: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=50),
    db: Session = Depends(get_db),
):
    """Paginated capsules with optional filters."""
    q = db.query(Article)
    if domain:
        q = q.filter(Article.domain == domain)
    if category:
        q = q.filter(Article.category == category)

    total = q.count()
    offset = (page - 1) * limit
    items = q.order_by(Article.created_at.desc()).offset(offset).limit(limit).all()

    return PaginatedCapsules(
        items=items,
        total=total,
        page=page,
        limit=limit,
        has_more=(offset + len(items)) < total,
    )


@app.get("/api/v1/capsules/{capsule_id}", response_model=CapsuleOut, tags=["Capsules"])
def get_capsule(capsule_id: int, db: Session = Depends(get_db)):
    item = db.query(Article).filter(Article.id == capsule_id).first()
    if not item:
        raise HTTPException(404, "Capsule not found")
    return item


@app.get("/api/v1/briefing/daily", response_model=BriefingOut, tags=["Briefing"])
def get_daily_briefing(db: Session = Depends(get_db)):
    """Return today's briefing (or most recent fallback)."""
    item = db.query(DailyBriefing).filter(DailyBriefing.date == date.today()).first()
    if not item:
        item = db.query(DailyBriefing).order_by(DailyBriefing.created_at.desc()).first()
    if not item:
        raise HTTPException(404, "No briefing available yet")
    return item


@app.get("/api/v1/market/snapshot", tags=["Market"])
def get_market_snapshot(db: Session = Depends(get_db)):
    item = db.query(MarketSnapshot).order_by(MarketSnapshot.created_at.desc()).first()
    if not item:
        raise HTTPException(404, "No snapshot available")
    return {"date": str(item.date), "coins": json.loads(item.coins), "created_at": item.created_at}


@app.get("/api/v1/stats", tags=["Stats"])
def get_stats(db: Session = Depends(get_db)):
    today_start = datetime.combine(date.today(), datetime.min.time())
    total = db.query(Article).filter(Article.created_at >= today_start).count()
    hk = db.query(Article).filter(Article.created_at >= today_start, Article.domain == "HKStock").count()
    web3 = db.query(Article).filter(Article.created_at >= today_start, Article.domain == "Web3").count()
    return {"total_today": total, "hk_stock_count": hk, "web3_count": web3}


# ── Admin Triggers ─────────────────────────────────────────────────────────────

@app.post("/admin/trigger-aggregation", tags=["Admin"])
async def trigger_aggregation():
    result = await run_aggregation()
    return {"status": "ok", **result}


@app.post("/admin/trigger-briefing", tags=["Admin"])
async def trigger_briefing():
    await generate_daily_briefing()
    return {"status": "ok"}


@app.post("/admin/trigger-snapshot", tags=["Admin"])
async def trigger_snapshot():
    await fetch_market_snapshot()
    return {"status": "ok"}
