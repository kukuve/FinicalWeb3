# Finical — HK Stock & Web3 Daily Intelligence Capsule / 港股与Web3每日智能情报胶囊

> An AI-powered news aggregator delivering concise daily intelligence capsules on Hong Kong stock markets and Web3, via a WeChat Mini Program.
> 一款基于AI的新闻聚合器，通过微信小程序为港股市场和Web3领域提供精简的每日智能情报胶囊。

> ⚠️ **Security Notice / 安全提示**: Never commit sensitive credentials (API keys, AppIDs, environment IDs) to Git. This project uses `.gitignore` to exclude `.env` files and private configs. Always use the `.env.example` template and fill in your own values. / 切勿将敏感凭据（API密钥、AppID、环境ID）提交到Git。本项目使用 `.gitignore` 排除 `.env` 文件和私有配置。请始终使用 `.env.example` 模板并填入你自己的值。


---
## Project Display
<p align="center">
<img width="816" height="811" alt="Web3" src="https://github.com/user-attachments/assets/65ca800c-ffe2-481e-aec1-ad90a5e11da4" />
<img width="938" height="927" alt="TriggerNews" src="https://github.com/user-attachments/assets/eac3174d-8d00-4780-b3d1-a3675ad49e82" />
<img width="880" height="901" alt="HKStock" src="https://github.com/user-attachments/assets/f797d46d-b803-4ba1-a46a-3d8d3af30d76" />
<img width="457" height="791" alt="Market" src="https://github.com/user-attachments/assets/bb9024e4-4e86-4b3e-be21-3408bf0ba647" />
<img width="556" height="576" alt="DailyBriefing" src="https://github.com/user-attachments/assets/7d410f3b-86aa-4531-a828-5c11314d5f78" />



</p>


## Project Structure / 项目结构

```
Finical_Web3/
├── miniprogram/                    # WeChat Mini Program frontend / 微信小程序前端
│   ├── app.js / app.json / app.wxss
│   └── pages/
│       ├── feed/     — Daily capsule feed with filters / 每日情报流（支持筛选）
│       ├── detail/   — Capsule detail + source link / 情报详情与来源链接
│       └── briefing/ — Daily AI briefing + market prices / 每日AI简报与市场行情
├── cloudfunctions/
│   ├── aggregator/   — Scheduled RSS scraper + AI summariser / 定时RSS采集与AI摘要
│   └── finicalApi/   — On-demand API for all Mini Program queries / 小程序按需查询API
├── backend/                        # Standalone FastAPI server (optional) / 独立FastAPI服务器（可选）
│   ├── main.py
│   ├── requirements.txt
│   ├── Dockerfile
│   └── .env.example
├── docker-compose.yml
├── plan.md                         # Full product requirements document / 完整产品需求文档
└── README.md
```

---

## Architecture Overview / 架构概览

```
[ WeChat Mini Program / 微信小程序 ]
        │  wx.cloud.callFunction()
        ▼
[ CloudBase Cloud Functions ]  ←─ Scheduled Triggers (every 2h / daily 07:00) / 定时触发器（每2小时/每日07:00）
    • aggregator                       │
    • finicalApi                       │  Writes to / 写入
        │                              ▼
        └──────────────► [ Cloud Database / 云数据库 ]
                               • capsules / 情报胶囊
                               • daily_briefings / 每日简报
                               • market_snapshots / 市场快照

External Data Sources / 外部数据源:
  RSS: CoinDesk, Cointelegraph, Decrypt, CryptoSlate, SCMP, HKEJ
  API: CoinGecko (free / 免费), OpenAI GPT-4o-mini (optional / 可选)
```

---

## Prerequisites / 前置条件

| Tool / 工具 | Version / 版本 | Purpose / 用途 |
|---|---|---|
| WeChat DevTools / 微信开发者工具 | Latest / 最新版 | Mini Program development / 小程序开发 |
| Node.js | 16+ | Cloud function dependencies / 云函数依赖 |
| Python | 3.11+ | Standalone backend (optional) / 独立后端（可选） |
| Docker | 20+ | Containerised deployment (optional) / 容器化部署（可选） |

---

## Setup: WeChat Mini Program + CloudBase (Primary) / 微信小程序 + 云开发（主要方案）

### Step 1 — Open the project / 打开项目

1. Download [WeChat DevTools](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)
2. **Import Project** → select the `/Users/mac/Finical_Web3` directory
3. Use AppID: `wx-your-appid-here` (or your own) / 使用 AppID：`wx-your-appid-here`（或你自己的）

### Step 2 — Create CloudBase environment / 创建云开发环境

1. In DevTools, click **Cloud Development** in the top toolbar
2. Create a new environment (e.g., `finical-prod`)
3. Copy the **Environment ID** (format: `finical-prod-xxxx`)
4. Open `miniprogram/app.js` and set:
   ```js
   env: 'your-environment-id-here',
   ```

> ⚠️ The Environment ID is tied to your WeChat CloudBase account — keep it private and never commit it to Git.

### Step 3 — Create Cloud Database collections / 创建云数据库集合

In the CloudBase console → Database, create these three collections: / 在云开发控制台 → 数据库，创建以下三个集合：

| Collection / 集合 | Purpose / 用途 |
|---|---|
| `capsules` | AI-summarised news articles / AI摘要新闻文章 |
| `daily_briefings` | Daily AI market briefings / 每日AI市场简报 |
| `market_snapshots` | Crypto price snapshots / 加密货币价格快照 |

Set all collections to **Public read** permissions for the Mini Program to read without authentication.

### Step 4 — Deploy Cloud Functions / 部署云函数

In DevTools, right-click each directory under `cloudfunctions/` and select
**"Upload and Deploy: Cloud Install Dependencies"**: / 在开发者工具中，右键 `cloudfunctions/` 下的每个目录，选择 **"上传并部署：云端安装依赖"**：

1. `cloudfunctions/aggregator` — RSS scraper + AI summariser / RSS采集器 + AI摘要生成器
2. `cloudfunctions/finicalApi` — API handler / API处理器

### Step 5 — Set Environment Variables (optional, for AI) / 设置环境变量（可选，用于AI功能）

In the CloudBase console → Cloud Functions → `aggregator` → **Environment Variables**: / 在云开发控制台 → 云函数 → `aggregator` → **环境变量**：

| Variable | Value |
|---|---|
| `OPENAI_API_KEY` | `sk-your-openai-key` |

If not set, the aggregator falls back to extractive summarisation (no AI cost).

> 🔐 **Keep your API key secret!** Never paste your real `OPENAI_API_KEY` into any file tracked by Git. Always inject it via the CloudBase console UI or environment variables at runtime. The `.gitignore` in this project already excludes `.env` files.

### Step 6 — Configure Scheduled Triggers / 配置定时触发器

The `aggregator/config.json` already defines: / `aggregator/config.json` 已定义：
- Every 2 hours: `aggregatorTimer` / 每2小时：`aggregatorTimer`
- Daily at 07:00 HKT: `briefingTimer` / 每日港股时间07:00：`briefingTimer`

Deploy once and triggers activate automatically. / 部署一次后触发器自动激活。

### Step 7 — Seed initial data / 初始化数据

In the Briefing tab of the Mini Program, tap: / 在微信小程序的简报页面，点击：
1. **Trigger Aggregation** — fetches first batch of articles / **触发聚合** — 获取第一批文章
2. **Generate Briefing** — creates today's briefing / **生成简报** — 创建今日简报
3. **Refresh Prices** — fetches crypto prices / **刷新行情** — 获取加密货币价格

### Step 8 — Preview / 预览

Click **Preview** in DevTools to scan the QR code with WeChat. / 在开发者工具中点击**预览**，用微信扫码二维码即可。

---

## Setup: Standalone FastAPI Backend (Alternative) / 独立FastAPI后端部署（替代方案）

Use this if you prefer a self-hosted server instead of CloudBase. / 如果你更喜欢自托管服务器而非云开发，可使用此方案。

### Local Development / 本地开发

```bash
cd backend

# Create virtual environment
python -m venv venv
source venv/bin/activate        # macOS / Linux
# venv\Scripts\activate         # Windows

# Install dependencies
pip install -r requirements.txt

# Configure environment
cp .env.example .env
# Edit .env: set OPENAI_API_KEY if needed

# Start server
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

Server runs at: http://localhost:8000
API docs: http://localhost:8000/docs

### Docker Deployment / Docker部署

```bash
# Build and start
OPENAI_API_KEY=sk-xxx docker-compose up --build -d

# Check logs
docker-compose logs -f backend

# Stop
docker-compose down
```

### Connect Mini Program to Standalone Backend / 将小程序连接到独立后端

Update `miniprogram/app.js` to call your server directly instead of cloud functions.
Note: WeChat Mini Program requires HTTPS and domain whitelisting in the WeChat MP console. / 更新 `miniprogram/app.js` 直接调用你的服务器而非云函数。
注意：微信小程序需要HTTPS，并在微信公众平台后台配置域名白名单。

---

## API Reference (Standalone Backend) / API参考（独立后端）

| Method / 方法 | Endpoint / 端点 | Description / 描述 |
|---|---|---|
| GET | `/health` | Health check / 健康检查 |
| GET | `/api/v1/capsules/daily` | Today's capsules (`?domain=HKStock\|Web3&limit=30`) / 今日情报胶囊 |
| GET | `/api/v1/capsules` | Paginated capsules (`?page=1&limit=20&domain=&category=`) / 分页情报胶囊 |
| GET | `/api/v1/capsules/{id}` | Single capsule / 单个情报胶囊 |
| GET | `/api/v1/briefing/daily` | Today's AI briefing / 今日AI简报 |
| GET | `/api/v1/market/snapshot` | Latest crypto prices / 最新加密货币价格 |
| GET | `/api/v1/stats` | Today's stats summary / 今日统计摘要 |
| POST | `/admin/trigger-aggregation` | Manual scrape trigger / 手动触发采集 |
| POST | `/admin/trigger-briefing` | Generate today's briefing / 生成今日简报 |
| POST | `/admin/trigger-snapshot` | Refresh market prices / 刷新市场行情 |

Full interactive docs: **`/docs`** (Swagger UI) / 完整交互文档：**`/docs`**（Swagger UI）

---

## Cloud Function API (CloudBase) / 云函数API（云开发）

All Mini Program queries call `finicalApi` via `wx.cloud.callFunction`: / 所有小程序查询均通过 `wx.cloud.callFunction` 调用 `finicalApi`：

| `type` / 类型 | Parameters / 参数 | Returns / 返回 |
|---|---|---|
| `getDailyCapsules` | `domain?, category?, limit?` | Today's capsule array / 今日情报胶囊数组 |
| `getCapsules` | `domain?, category?, page?, limit?` | Paginated result / 分页结果 |
| `getCapsuleById` | `id` | Single capsule object / 单个情报胶囊对象 |
| `getDailyBriefing` | — | Today's briefing object / 今日简报对象 |
| `getMarketSnapshot` | — | Latest coin prices / 最新币价 |
| `getStats` | — | Count summary / 计数摘要 |
| `triggerAggregation` | — | Admin: run scraper / 管理员：运行采集器 |
| `triggerBriefing` | — | Admin: generate briefing / 管理员：生成简报 |
| `triggerSnapshot` | — | Admin: refresh prices / 管理员：刷新行情 |

---

## Environment Variables / 环境变量

| Variable / 变量 | Default / 默认值 | Description / 描述 |
|---|---|---|
| `OPENAI_API_KEY` | *(empty) / (空)* | GPT-4o-mini for AI summaries. Falls back to extractive if unset. / 用于AI摘要的GPT-4o-mini密钥。未设置时自动降级为提取式摘要。 |
| `DATABASE_URL` | `sqlite:///./data/finical.db` | SQLAlchemy DB URL. Change to `postgresql://` for production. / SQLAlchemy数据库URL。生产环境请改为 `postgresql://`。 |
| `LOG_LEVEL` | `INFO` | Logging verbosity: DEBUG / INFO / WARNING / ERROR / 日志详细级别：DEBUG / INFO / WARNING / ERROR |

> ⚠️ **Security Reminder / 安全提醒**: Copy `.env.example` to `.env` and fill in your real keys there. The `.env` file is excluded by `.gitignore` and will **never** be pushed to GitHub. Never hardcode API keys in source files. / 将 `.env.example` 复制为 `.env` 并在其中填入真实密钥。`.env` 文件已被 `.gitignore` 排除，**永远不会**被推送到 GitHub。切勿在源码中硬编码 API 密钥。

---

## Testing / 测试

### Smoke Test (Standalone Backend) / 冒烟测试（独立后端）

```bash
# 1. Start server
uvicorn main:app --reload

# 2. Trigger aggregation
curl -X POST http://localhost:8000/admin/trigger-aggregation

# 3. Check today's capsules
curl http://localhost:8000/api/v1/capsules/daily | python3 -m json.tool

# 4. Check daily stats
curl http://localhost:8000/api/v1/stats

# 5. Get market snapshot
curl -X POST http://localhost:8000/admin/trigger-snapshot
curl http://localhost:8000/api/v1/market/snapshot
```

### Mini Program Test Checklist / 小程序测试清单

- [ ] Feed page loads with category tabs / 情报流页面加载并显示分类标签
- [ ] Pull-to-refresh fetches latest capsules / 下拉刷新获取最新情报
- [ ] HK Stock / Web3 tab filter works / 港股/Web3标签筛选正常
- [ ] Briefing banner appears and navigates to Briefing tab / 简报横幅显示并可跳转至简报页
- [ ] Capsule card → Detail page navigation works / 情报卡片 → 详情页跳转正常
- [ ] "Copy Source Link" copies URL to clipboard / "复制来源链接"可复制URL到剪贴板
- [ ] Briefing tab shows market grid / 简报页显示行情网格
- [ ] Admin buttons trigger aggregation / briefing / snapshot / 管理员按钮可触发聚合/简报/快照

---

## Data Sources / 数据来源

| Source / 来源 | Domain / 领域 | Type / 类型 | Notes / 备注 |
|---|---|---|---|
| CoinDesk | Web3 | RSS | crypto news / 加密货币新闻 |
| Cointelegraph | Web3 | RSS | crypto / blockchain / 加密货币/区块链 |
| Decrypt | Web3 | RSS | DeFi / NFT |
| CryptoSlate | Web3 | RSS | market news / 市场新闻 |
| SCMP Finance / 南华早报财经 | HKStock | RSS | HK / Asia finance / 香港/亚洲财经 |
| HKEJ / 香港经济日报 | HKStock | RSS | HK economic journal / 香港财经资讯 |
| CoinGecko | Web3 | REST | top-10 coin prices, free / 前十大币种价格，免费 |
| OpenAI | — | REST | GPT-4o-mini summarisation, optional / GPT-4o-mini摘要，可选 |

---

## Troubleshooting / 故障排除

| Problem / 问题 | Fix / 解决方法 |
|---|---|
| "Environment not found" in Mini Program / 小程序提示"环境未找到" | Set correct `env` in `app.js` / 在 `app.js` 中设置正确的 `env` |
| Cloud function deploy fails / 云函数部署失败 | Check Node.js version in CloudBase console (use Node 16) / 检查云开发控制台中的Node.js版本（使用Node 16） |
| 0 articles after aggregation / 聚合后文章数为0 | Some RSS sources may be geo-blocked; check cloud function logs / 部分RSS源可能被地域限制；检查云函数日志 |
| OpenAI errors / OpenAI报错 | Verify `OPENAI_API_KEY` is set; fallback summarisation still works / 确认 `OPENAI_API_KEY` 已设置；降级摘要仍可正常工作 |
| CoinGecko rate limit / CoinGecko频率限制 | Free tier allows 30 calls/min; snapshot runs every 30min / 免费版允许每分钟30次调用；快照每30分钟运行一次 |
| Mini Program can't call HTTPS API / 小程序无法调用HTTPS API | Add domain to WeChat MP console → Development → Server Domain / 在微信公众平台后台 → 开发 → 服务器域名中添加域名 |
