export interface UserProfile {
  uid: string;
  displayName?: string;
  email: string;
}

export interface Holding {
  ticker: string;
  shares: number;
  averagePrice: number;
}

export interface Transaction {
  id?: string;
  ticker: string;
  type: 'buy' | 'sell' | 'deposit' | 'withdrawal';
  shares: number;
  price: number;
  timestamp: string;
}

export interface StockData {
  ticker: string;
  price: number;
  change: number;
  changePercent: number;
  sector: string;
  history: { date: string; price: number }[];
  beta: number | null;
}

export type TransactionType = Transaction['type'];
export type SortConfig = { key: string; direction: 'asc' | 'desc' };

export interface StoredMessage {
  id: string;
  role: 'user' | 'agent';
  text: string;
  agent?: string;
  structured?: { type: string; [key: string]: unknown };
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface StoredReport {
  data: Record<string, unknown>;
  generatedAt: Date;
}

export interface FinancialPeriod {
  label: string;  // e.g. "FY2024" or "Q3 2024"
  value: number;  // raw dollars
}

export interface StockDetail {
  // Identity
  ticker: string;
  companyName: string;
  exchange: string;          // human-readable, e.g. "NASDAQ"
  sector: string;
  industry: string;
  country: string;
  website: string;
  fullTimeEmployees: number;
  longBusinessSummary: string;

  // Price
  price: number;
  change: number;
  changePercent: number;

  // Trading snapshot
  marketCap: number | null;
  volume: number | null;
  averageVolume: number | null;
  dayLow: number | null;
  dayHigh: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  fiftyDayAverage: number | null;
  twoHundredDayAverage: number | null;
  beta: number | null;
  sharesOutstanding: number | null;
  floatShares: number | null;
  shortRatio: number | null;
  shortPercentOfFloat: number | null;

  // Fundamentals
  trailingPE: number | null;
  forwardPE: number | null;
  trailingEps: number | null;
  pegRatio: number | null;
  priceToSalesTrailing12Months: number | null;
  priceToBook: number | null;
  dividendYield: number | null;
  totalRevenue: number | null;
  revenueGrowth: number | null;
  ebitda: number | null;
  profitMargins: number | null;
  operatingMargins: number | null;
  returnOnEquity: number | null;
  returnOnAssets: number | null;
  freeCashflow: number | null;
  totalDebt: number | null;
  debtToEquity: number | null;
  currentRatio: number | null;
  quickRatio: number | null;

  // Financial history (for bar chart)
  // Metadata & multi-year anchors (enriched from stored fundamentals)
  currency?: string;
  reportedCurrency?: string;
  fundamentalsSource?: FundamentalsSource;
  latestFilingDate?: string | null;
  fundamentalsRefreshedAt?: string | null;
  currencyConvertedFrom?: string | null;
  currencyMismatch?: boolean;
  anchors?: HistoricalAnchors | null;

  // Annual — Income Statement
  annualRevenue: FinancialPeriod[];
  annualGrossProfit: FinancialPeriod[];
  annualOperatingIncome?: FinancialPeriod[];
  annualNetIncome: FinancialPeriod[];
  // Annual — Per-Share & Dilution
  annualEps?: FinancialPeriod[];
  annualDilutedShares?: FinancialPeriod[];
  annualStockBasedCompensation?: FinancialPeriod[];
  // Annual — Balance Sheet
  annualTotalAssets: FinancialPeriod[];
  annualTotalLiabilities: FinancialPeriod[];
  annualNetCash: FinancialPeriod[];
  // Annual — Cash Flow
  annualOperatingCashFlow: FinancialPeriod[];
  annualInvestingCashFlow: FinancialPeriod[];
  annualFinancingCashFlow: FinancialPeriod[];
  annualFreeCashFlow: FinancialPeriod[];
  // Quarterly — Income Statement
  quarterlyRevenue: FinancialPeriod[];
  quarterlyGrossProfit: FinancialPeriod[];
  quarterlyOperatingIncome?: FinancialPeriod[];
  quarterlyNetIncome: FinancialPeriod[];
  // Quarterly — Per-Share & Dilution
  quarterlyEps?: FinancialPeriod[];
  quarterlyDilutedShares?: FinancialPeriod[];
  quarterlyStockBasedCompensation?: FinancialPeriod[];
  // Quarterly — Balance Sheet
  quarterlyTotalAssets: FinancialPeriod[];
  quarterlyTotalLiabilities: FinancialPeriod[];
  quarterlyNetCash: FinancialPeriod[];
  // Quarterly — Cash Flow
  quarterlyOperatingCashFlow: FinancialPeriod[];
  quarterlyInvestingCashFlow: FinancialPeriod[];
  quarterlyFinancingCashFlow: FinancialPeriod[];
  quarterlyFreeCashFlow: FinancialPeriod[];
}

export interface ScreenerQuote {
  symbol: string;
  shortName: string;
  regularMarketPrice: number | null;
  regularMarketChangePercent: number | null;
  marketCap: number | null;
  regularMarketVolume: number | null;
  averageDailyVolume3Month: number | null;
  trailingPE: number | null;
  fiftyTwoWeekChangePercent: number | null;
}

export interface ChartQuote {
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
}

export interface StockChartData {
  quotes: ChartQuote[];
  rangeStart: string;
  meta: {
    currency: string;
    regularMarketPrice: number;
    chartPreviousClose: number;
  };
}

export type InsightsDirection = 'Bearish' | 'Bullish' | 'Neutral';

export interface InsightsOutlook {
  stateDescription: string;
  direction: InsightsDirection;
  score: number;
  scoreDescription: string;
  sectorDirection?: InsightsDirection;
  sectorScore?: number;
  sectorScoreDescription?: string;
  indexDirection: InsightsDirection;
  indexScore: number;
  indexScoreDescription: string;
}

export interface StockInsights {
  recommendation: {
    rating: 'BUY' | 'SELL' | 'HOLD';
    targetPrice: number | null;
    provider: string;
  } | null;
  valuation: {
    description: string | null;
    discount: string | null;
    relativeValue: string | null;
    provider: string;
  } | null;
  technicalEvents: {
    shortTermOutlook: InsightsOutlook;
    intermediateTermOutlook: InsightsOutlook;
    longTermOutlook: InsightsOutlook;
  } | null;
  keyTechnicals: {
    support: number | null;
    resistance: number | null;
    stopLoss: number | null;
    provider: string;
  } | null;
  upsell: {
    bullishSummary: string[] | null;
    bearishSummary: string[] | null;
    companyName: string | null;
  } | null;
}

export interface SnaptradeAccount {
  id: string;
  name: string;
  brokerage: string;
  authorizationId: string;
}

export interface SnaptradeSettings {
  clientId: string;
  consumerKey: string;
  snaptradeUserId: string;
  userSecret: string;
  connectedAt: string;
  lastSyncedAt: string | null;
  accounts: SnaptradeAccount[];
}

export interface EarningsMetric {
  id: string;
  metric: string;
  baseline: string;
  whatToWatch: string;
  rejectSignal?: string;
  why: string;
}

export interface EarningsStory {
  id: string;
  ticker: string;
  title: string;
  question: string;
  metrics: EarningsMetric[];
  createdAt: string;
  updatedAt: string;
}

export type SaveStoryInput = {
  id?: string;
  ticker: string;
  title: string;
  question: string;
  metrics: EarningsMetric[];
};

export type LetterGrade =
  | 'F'
  | 'D-'
  | 'D'
  | 'D+'
  | 'C-'
  | 'C'
  | 'C+'
  | 'B-'
  | 'B'
  | 'B+'
  | 'A-'
  | 'A'
  | 'A+';

export type EarningsVerdict = 'buy-more' | 'hold' | 'trim' | 'sell';

export interface EarningsThesis {
  ticker: string;
  thesis: string;
  updatedAt: string;
}

export interface StoryScoreEntry {
  storyId: string;
  storyTitle: string;
  grade: LetterGrade;
  notes: string;
}

export interface EarningsScorecard {
  id: string;
  ticker: string;
  quarter: string;
  earningsDate?: string | null;
  storyScores: StoryScoreEntry[];
  overallGrade: LetterGrade;
  overallGradeManual: boolean;
  verdict: EarningsVerdict;
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export type SaveScorecardInput = Omit<EarningsScorecard, 'id' | 'createdAt' | 'updatedAt'>;

export interface QuarterlySurprise {
  period: string;
  quarterDate: string | null;
  epsActual: number | null;
  epsEstimate: number | null;
  surprisePercent: number | null;
}

export interface EarningsCalendarEntry {
  ticker: string;
  companyName: string;
  earningsDate: string | null;
  earningsDateEnd: string | null;
  isEstimate: boolean;
  epsEstimate: number | null;
  revenueEstimate: number | null;
  currency: string;
  recentSurprises: QuarterlySurprise[];
}

export interface SnapshotTrade {
  ticker: string;
  side: 'buy' | 'sell';
  sharesDelta: number;      // always positive
  price: number;            // EOD close price on snapshot date
}

export interface SnapshotPosition {
  shares: number;
  price: number;            // EOD close price on snapshot date
  avgCost: number;
}

export interface PortfolioSnapshot {
  date: string;                                  // "YYYY-MM-DD" (America/New_York)
  totalValue: number;                            // stockValue + cashBalance (USD)
  stockValue: number;                            // sum(shares * price)
  costBasis: number;                             // sum(shares * avgCost)
  cashBalance: number;                           // USD cash from settings/portfolio
  netFlow: number;                               // external capital flow vs prior snapshot
  dailyReturn: number;                           // decimal return vs prior snapshot (e.g. 0.0142 = +1.42%)
  trades: SnapshotTrade[];                       // share-count diffs vs prior snapshot
  positions: Record<string, SnapshotPosition>;   // internal state for next-day diff & netFlow
  source: 'eod' | 'manual';
  snaptradeSynced: boolean;                      // true if SnapTrade sync succeeded on this run
  updatedAt: string;                             // ISO timestamp
}

export type BenchmarkRange = '1M' | '3M' | '6M' | 'YTD' | '1Y' | '5Y';

export interface BenchmarkPoint {
  date: string;
  close: number;
}

export interface BenchmarksResponse {
  range: BenchmarkRange;
  spy: BenchmarkPoint[];
  qqq: BenchmarkPoint[];
}

export type FundamentalsSource = 'edgar' | 'fmp' | 'yahoo';

export interface AnnualFinancials {
  fiscalYear: number;
  date: string;                         // "YYYY-MM-DD" period end date
  revenue: number | null;
  grossProfit: number | null;
  operatingIncome: number | null;
  netIncome: number | null;
  eps: number | null;
  operatingCashFlow: number | null;
  investingCashFlow: number | null;
  financingCashFlow: number | null;
  capex: number | null;                 // stored as positive outflow magnitude (or null)
  freeCashFlow: number | null;          // operatingCashFlow - Math.abs(capex)
  stockBasedCompensation: number | null;
  cashAndEquivalents: number | null;
  totalDebt: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  dilutedShares: number | null;
}

export interface QuarterlyFinancials {
  label: string;                        // e.g. "Q3 25"
  date: string;                         // "YYYY-MM-DD" period end date
  revenue: number | null;
  grossProfit: number | null;
  operatingIncome?: number | null;
  netIncome: number | null;
  eps?: number | null;
  dilutedShares?: number | null;
  stockBasedCompensation?: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  cashAndEquivalents: number | null;
  totalDebt: number | null;
  operatingCashFlow: number | null;
  investingCashFlow: number | null;
  financingCashFlow: number | null;
  freeCashFlow: number | null;
}

export interface HistoricalAnchors {
  revenueCagr3Y: number | null;         // percentage, e.g. 14.2
  revenueCagr5Y: number | null;
  revenueCagr10Y: number | null;
  fcfCagr3Y: number | null;
  fcfCagr5Y: number | null;
  fcfCagr10Y: number | null;
  avgOperatingMargin5Y: number | null;  // percentage, e.g. 28.5
  avgFcfMargin5Y: number | null;
  latestFcfMargin: number | null;
  latestOperatingMargin: number | null;
  latestNetMargin: number | null;
  shareCountCagr5Y: number | null;      // negative = buybacks, positive = dilution
  latestSbcPctRevenue: number | null;
}

export interface StoredFundamentals {
  ticker: string;
  source: FundamentalsSource;
  parserVersion?: number;
  cik?: string | null;
  reportedCurrency: string;               // raw filing currency (e.g. "USD", "TWD", "EUR")
  latestFilingDate: string | null;        // "YYYY-MM-DD" of newest 10-K/10-Q/20-F seen
  annuals: AnnualFinancials[];            // up to 15Y raw-currency statements, ascending
  quarterlies: QuarterlyFinancials[];     // up to 20Q raw-currency statements, ascending
  refreshedAt: string;                    // ISO timestamp
}

export interface DeepDiveFundamentals {
  ticker: string;
  name: string;
  sector: string | null;
  industry: string | null;
  currency: string;                     // live quote currency (e.g. "USD")
  reportedCurrency: string;             // raw filing currency (e.g. "USD", "TWD", "EUR")
  currencyConvertedFrom: string | null; // non-null when FX-converted into quote currency
  currencyMismatch: boolean;            // true when reportedCurrency !== currency and FX failed
  source: FundamentalsSource;
  yearsAvailable: number;
  latestFilingDate: string | null;
  refreshedAt: string;
  price: number;
  changePercent: number;
  marketCap: number | null;
  beta: number | null;
  latestBalanceSheet: {
    cashAndEquivalents: number;
    totalDebt: number;
    netCash: number;
    dilutedShares: number;
  };
  annuals: AnnualFinancials[];
  anchors: HistoricalAnchors;
}

export type TerminalMethod = 'perpetuity' | 'multiple';
export type ScenarioKey = 'bear' | 'base' | 'bull';

export interface DCFScenarioAssumptions {
  horizonYears: 5 | 10;
  revenueGrowthPct: number;        // %
  targetFcfMarginPct: number;      // %
  waccPct: number;                 // %
  terminalMethod: TerminalMethod;
  terminalGrowthPct: number;       // %
  terminalMultiple: number;        // EV / FCF
  shareChangePct: number;          // annual share count change % (-2 = buybacks, +1 = dilution)
  sbcAdjust: boolean;              // subtract latestSbcPctRevenue from projected FCF margin
}

export type ValuationModelType = 'dcf' | 'exit-multiple';
export type ExitMultipleType = 'ev-fcf' | 'pe' | 'ps' | 'pb';

export interface ExitMultiplesAssumptions {
  multipleType?: ExitMultipleType;       // defaults to 'ev-fcf' on legacy docs
  horizonYears: 5 | 10;
  revenueGrowthPct: number;              // used by ev-fcf, pe, ps
  targetFcfMarginPct: number;            // used by ev-fcf
  targetNetMarginPct: number;            // used by pe
  bookValueGrowthPct?: number;           // used by pb (seeded from historical BV CAGR)
  targetEvFcfMultiple: number;           // used by ev-fcf
  targetPeMultiple: number;              // used by pe
  targetPsMultiple?: number;             // used by ps
  targetPbMultiple?: number;             // used by pb
  discountRatePct?: number;              // Target Return / Discount Rate % (all 4 multiples)
  shareChangePct: number;                // annual share count change % (all 4 multiples)
}

export interface SavedValuation {
  id?: string;                           // Firestore doc ID: e.g. "AAPL" or "JPM__exit-pb"
  ticker: string;                        // uppercase ticker, e.g. "JPM", "BRK-B"
  modelType?: ValuationModelType;        // defaults to 'dcf' on legacy docs
  exitMultipleType?: ExitMultipleType;   // present when modelType === 'exit-multiple'
  scenarios: Record<ScenarioKey, DCFScenarioAssumptions>;
  exitMultiples: ExitMultiplesAssumptions;
  baseFairValue: number | null;          // cached DCF base PV or Exit Multiple discounted Present Fair Value
  bearFairValue?: number | null;         // cached bear-case DCF fair value for portfolio sizing
  bullFairValue?: number | null;         // cached bull-case DCF fair value for portfolio sizing
  exitFuturePrice?: number | null;       // cached projected FY+N share price (exit-multiple only)
  exitIrrPct?: number | null;            // cached annualized IRR % (exit-multiple only)
  exitHorizonYears?: 5 | 10;             // cached horizon (exit-multiple only)
  priceAtSave: number | null;
  notes?: string;
  updatedAt: string;
}

export type PositionMode = 'anchor' | 'active' | 'sell';
export type ValuationBasis = 'base' | 'bear' | 'bull';

export interface PortfolioManagementConfig {
  modes: Record<string, PositionMode>;
  candidates: string[];
  selectedModels?: Record<string, string>; // UPPER_TICKER -> SavedValuation.id
  maxPositionPct: number;
  targetCashPct: number;
  driftThresholdPct: number;
  useBetaDamping: boolean;
  valuationBasis: ValuationBasis;
  updatedAt: string;
}
