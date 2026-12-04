# StockPulse Tracker

A personal stock portfolio tracker with real-time quotes, multi-broker import, historical performance charts, stock research, and AI-powered portfolio analysis.

![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue)
![React](https://img.shields.io/badge/React-19-blue)
![Firebase](https://img.shields.io/badge/Firebase-Firestore%20%2B%20Auth-orange)
![Yahoo Finance](https://img.shields.io/badge/Market%20Data-Yahoo%20Finance-purple)
![Gemini](https://img.shields.io/badge/AI-Gemini%20%2B%20Google%20ADK-blue)

---

## Features

### KPI Header (always visible)
- Total portfolio value with USD / INR / AUD toggle (live FX rates)
- Cash balance, total unrealised gain, today's gain
- S&P 500 YTD return for benchmark comparison
- Privacy toggle — masks all dollar amounts and share counts across the entire app
- SnapTrade connection status pill (and mobile account menu)

### Overview Tab
- Holdings table with multi-column sort, 35-day trend sparklines, company logos, and CSV export
- Click any ticker logo or name to jump directly to Research for that stock
- Interactive **treemap** with three views: day change (`Day Δ`), total return (`Total Δ`), cost basis (`Invested`)
- **Sector allocation** donut chart with hover highlights

### Transactions Tab
- Full transaction log (buys, sells, deposits, withdrawals) with type filters (`ALL` / `BUY` / `SELL`), ticker autocomplete search, inline edit, and delete
- CSV export (StockPulse format) and double-confirmed log clear

### Performance Tab
- 5 stat cards: Unrealized P/L, Total Gain %, Best Performer, Worst Performer, Portfolio Beta (weighted average)
- Sortable holdings table: logo, gain % with proportional bar, unrealized P/L, market value, weight, 35-day sparkline
- Attribution panel: diverging dollar P/L contributors chart (top 3 winners / bottom 2 losers) + sector breakdown donut

### Research Tab
- **Default idle state**: tabbed market screeners — Day Gainers, Day Losers, Most Active, Growth Tech, Undervalued Growth, Undervalued Large Caps — 10 stocks each with price, day %, 52W %, market cap, volume ratio, P/E
- **Stock detail view**: search any ticker or click one from your holdings or a screener
  - Company hero with exchange, sector, and industry badges
  - Portfolio callout if you hold the stock
  - Analyst rating strip (rating, price target, upside %) and valuation summary
  - Left column: Trading Snapshot, Fundamentals, Company info, Technical Outlook, Key Technicals — all scrollable
  - Right column: price chart with toggleable MA overlays (21/50/200-day), financials bar chart (income / balance sheet / cash flow), bull & bear case summaries — independently scrollable
  - Back button to return to screeners

### Connections Tab
- Connect brokerage accounts via **SnapTrade** OAuth using your own free SnapTrade API keys (supports 50+ brokers including IBKR, Schwab, Fidelity)
- Auto-syncs holdings after OAuth return and on login if >1 hour stale; manual sync available
- Displays connected accounts with last-sync timestamp and error state
- SnapTrade status pill in the top bar shows connection health at a glance
- Fallback StockPulse CSV backup import wizard

### Earnings Prep Tab
- Structured pre-earnings thesis notebook organized by current holdings (plus an **Archived** section for exited tickers with saved stories)
- Per-ticker stories capturing a title, core question, and tracked metrics (`baseline`, `whatToWatch`, `why`) stored in Firestore
- Toggleable compiled **Markdown** reading view

### Deep Dive / AI Insights (Coming Soon in UI)
- Multi-session agent backend and UI powered by **Google ADK** (`agents/`, `InsightsTab.tsx`) are implemented in the codebase and currently gated behind a "Coming Soon" placeholder in the `Deep Dive` tab
- Agents have access to live Yahoo Finance quotes, fundamentals, price history, Google Search, and interactive bull/base/bear DCF modelling
- Structured outputs: DCF result cards and portfolio risk reports streamed via SSE

### Authentication
- Google Sign-In via Firebase Auth
- All data isolated per user — no data is shared across accounts

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite 6 |
| Styling | Tailwind CSS v4 (no config file) |
| Animations | Framer Motion |
| Charts | Recharts (price chart, sparklines, sector donut) |
| Backend | Express 4, `tsx` (no compile step) |
| Auth + DB | Firebase Authentication (Google), Firestore |
| Market data | `yahoo-finance2` (quotes, insights, screener, FX rates) |
| AI agents | Google ADK (`@google/adk`), Gemini (`@google/genai`) |
| Brokerage sync | SnapTrade (`snaptrade-typescript-sdk`) |
| File parsing | `xlsx` (eToro), `fast-xml-parser` (IBKR) |
| Notifications | Sonner |

---

## Architecture

A single Express process serves everything. There is no separate frontend dev server.

```
Browser
  │
  ▼
Express server  (server.ts — port 3000)
  ├── /api/stock/detail/:ticker       → full fundamentals + 15Y annual / 4Y quarterly financials
  ├── /api/stock/insights/:ticker     → analyst rating, valuation, technicals, bull/bear
  ├── /api/stock/chart/:ticker        → OHLCV history (with 300-day warmup for MA200)
  ├── /api/stock/:ticker              → quote + 35-day price history + beta + sector
  ├── /api/stock-ai/:ticker           → Gemini fallback quote
  ├── /api/screener/:screenerId       → yahoo-finance2 screener (10 results)
  ├── /api/market/sp500-ytd           → ^GSPC YTD return
  ├── /api/market/fx-rates            → USD → INR, AUD live rates
  ├── /api/insights                   → Gemini portfolio analysis
  ├── /api/agent/session              → create ADK chat session
  ├── /api/agent/report               → portfolio risk report (SSE)
  ├── /api/agent/chat                 → agent chat turn (SSE)
  ├── /api/import/etoro               → parse eToro XLSX (legacy backend route)
  ├── /api/import/ibkr                → parse IBKR XML (legacy backend route)
  ├── /api/snaptrade/register         → register user with SnapTrade
  ├── /api/snaptrade/connect-url      → OAuth redirect URL for brokerage connection
  ├── /api/snaptrade/accounts         → fetch connected brokerage accounts
  ├── /api/snaptrade/disconnect       → disconnect a brokerage account
  ├── /api/snaptrade/sync             → sync holdings from connected accounts
  └── /* (dev: Vite middleware, prod: static dist/)

Firebase (client-side SDK)
  ├── Authentication                  → Google Sign-In
  └── Firestore
        └── /users/{uid}
              ├── holdings/{ticker}             → shares + averagePrice
              ├── transactions/{id}             → full transaction log
              ├── earningsStories/{id}          → earnings prep stories & metrics
              ├── settings/portfolio            → cash balance
              ├── settings/snaptrade            → BYO SnapTrade keys + connected accounts
              ├── chatSessions/{id}/messages/*  → AI agent chat history
              └── portfolioReport/{docId}       → cached AI risk report
```

---

## Getting Started

### Prerequisites

- **Node.js** 18 or later
- A **Firebase** project with Firestore and Google Auth enabled
- A **Gemini** API key (free tier at [aistudio.google.com](https://aistudio.google.com))

### Firebase Setup

1. Create a project at [Firebase Console](https://console.firebase.google.com).
2. Enable **Authentication → Sign-in method → Google**.
3. Enable **Firestore Database**.
4. In **Project Settings → General → Your apps**, register a Web app.
5. Download or copy the config — it gets saved as `firebase-applet-config.json` in the repo root (gitignored):

```json
{
  "apiKey": "...",
  "authDomain": "...",
  "projectId": "...",
  "storageBucket": "...",
  "messagingSenderId": "...",
  "appId": "...",
  "firestoreDatabaseId": "(default)"
}
```

### Environment Variables

Create a `.env` file at the repo root:

```env
GEMINI_API_KEY=your_gemini_api_key
```

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | Yes | Powers AI portfolio analysis, quote fallback, and ADK agents |

### Running Locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Sign in with Google.

> **Note:** `npm run dev` runs `tsx watch --exclude "src/**" server.ts` so edits to `server.ts` and `agents/` automatically restart the backend while Vite hot-reloads frontend changes in `src/`.

### Production Build & Deployment

```bash
npm run build
NODE_ENV=production npm start
```

| Script | Description |
|---|---|
| `npm run dev` | Start dev server with backend watch + Vite HMR (port 3000) |
| `npm start` | Start server without watch mode (`tsx server.ts`) |
| `npm run build` | Bundle frontend to `dist/` |
| `npm run preview` | Preview production build locally |
| `npm run lint` | TypeScript type-check (no emit) |
| `npm run clean` | Delete `dist/` |

Production deployments run on **Google Cloud Run** (`us-west1`) via a multi-stage `Dockerfile` and automated Google Cloud Build pipeline (`cloudbuild.yaml`). See `docs/cicd-setup.md` for trigger and IAM setup.

---

## Importing Trade History

Primary brokerage syncing is handled via **SnapTrade** in the **Connections** tab. For manual backups, open **Connections → Or import from a StockPulse CSV backup**.

### StockPulse CSV
Re-import a CSV previously exported from StockPulse. Use on a fresh account (or after clearing your log) — importing into an existing account will duplicate transactions.

```
date,type,ticker,shares,price
2024-03-09T10:22:00.000Z,buy,AAPL,5,172.30
2024-03-09T10:22:00.000Z,sell,MSFT,2,415.00
```

> Legacy server-side parsers for eToro XLSX (`POST /api/import/etoro`) and Interactive Brokers Flex Query XML (`POST /api/import/ibkr`) remain available on the backend, though they are no longer exposed in the UI import wizard.

---

## Firestore Security Rules

Rules live in `firestore.rules`. Deploy via the Firebase Console (Firestore → Rules) or CLI:

```bash
npx firebase deploy --only firestore:rules
```

---

## Project Structure

```
.
├── server.ts                        # Express server + all API routes
├── Dockerfile                       # Multi-stage production container (Cloud Run)
├── cloudbuild.yaml                  # Google Cloud Build CI/CD pipeline
├── firebase-applet-config.json      # Firebase credentials (gitignored — create manually)
├── firestore.rules                  # Per-user Firestore security rules
├── docs/cicd-setup.md               # Cloud Run + Cloud Build setup guide
├── agents/
│   ├── index.ts                     # Google ADK agent definitions
│   ├── tools.ts                     # Agent tool implementations (fundamentals, quotes, DCF)
│   └── prompts.ts                   # Agent system prompts
└── src/
    ├── App.tsx                      # Root: KPI header, tab routing, global state
    ├── types.ts                     # All shared TypeScript interfaces
    ├── firebase.ts                  # Firebase init (auth + db)
    ├── index.css                    # Tailwind import + custom utilities
    ├── contexts/
    │   └── PrivacyContext.tsx       # Global privacy toggle
    ├── hooks/
    │   ├── useAuth.ts               # Firebase auth state
    │   ├── usePortfolio.ts          # Firestore CRUD: holdings, transactions, cash
    │   ├── useEarningsStories.ts    # Firestore CRUD: earnings prep stories
    │   ├── useSnaptrade.ts          # SnapTrade brokerage connection + sync state
    │   ├── useAgentStream.ts        # SSE stream consumer for agent responses
    │   └── useChatSessions.ts       # Chat session management
    ├── services/
    │   └── stockService.ts          # All frontend → backend market data fetches
    ├── lib/
    │   ├── utils.ts                 # cn() helper (clsx + tailwind-merge)
    │   └── earningsMarkdown.ts      # Compiles earnings prep stories to Markdown
    └── components/
        ├── Sidebar.tsx              # Desktop hover-expandable left nav
        ├── MobileBottomNav.tsx      # Mobile bottom tab bar
        ├── AccountMenu.tsx          # Mobile avatar + sign-out dropdown
        ├── PullToRefresh.tsx        # Touch pull-to-refresh wrapper
        ├── tabs/
        │   ├── OverviewTab.tsx      # Holdings table, treemap, sector donut
        │   ├── TransactionsTab.tsx  # Transaction log, filter/search, export
        │   ├── PerformanceTab.tsx   # Stat cards, holdings table, attribution panel
        │   ├── ResearchTab.tsx      # Stock research orchestrator
        │   ├── ConnectionsTab.tsx   # SnapTrade brokerage connections
        │   ├── EarningsPrepTab.tsx  # Per-ticker earnings prep hub
        │   └── InsightsTab.tsx      # AI agent chat & report UI (parked behind Coming Soon)
        ├── earnings-prep/
        │   ├── TickerStoriesView.tsx # Per-ticker story list + Markdown preview
        │   └── StoryEditor.tsx      # Create/edit story & metrics modal
        ├── research/
        │   ├── ScreenerView.tsx     # Tabbed market screeners (default idle state)
        │   ├── StockHero.tsx        # Ticker header (name, price, badges)
        │   ├── StockStatsTable.tsx  # Stats: fundamentals, technicals, key levels
        │   ├── StockSearchBar.tsx   # Ticker search input
        │   ├── StockPriceChart.tsx  # In-house price chart with MA overlays
        │   ├── FinancialsChart.tsx  # Revenue / profit / cashflow bar charts
        │   ├── InsightsStrip.tsx    # Analyst rating + valuation strip
        │   ├── BullBearPanel.tsx    # Bull / bear case bullet points
        │   └── PortfolioCallout.tsx # "You hold X shares" banner
        ├── agent/
        │   ├── AgentChat.tsx
        │   ├── AgentMessage.tsx
        │   ├── SessionSidebar.tsx
        │   ├── PortfolioRiskReport.tsx
        │   ├── DCFResultCard.tsx
        │   └── MentionInput.tsx
        └── shared/
            ├── TickerLogo.tsx       # Company logo (Parqet CDN, FMP fallback)
            └── SnaptradeStatusPill.tsx  # Connection status indicator in KPI header
```

---

## Known Limitations

- **Yahoo Finance**: Unofficial API — not guaranteed for production use. May return incomplete data for non-US exchange tickers or during market outages.
- **Equities only**: Legacy brokerage file importers filter to stock trades; options, futures, and crypto are excluded.
- **Performance tab beta**: Yahoo Finance does not return beta for all tickers (e.g. ETFs, some foreign listings). Portfolio beta excludes holdings without beta data and is labeled accordingly.
- **SnapTrade**: Each user brings their own free SnapTrade developer account (`clientId`/`consumerKey`), entered in the Connections tab. This keeps each user's brokerage connection quota independent rather than shared across everyone using the app. Switching keys later disconnects existing brokerage links, since SnapTrade ties registered users to the developer account that created them.
