import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import YahooFinance from 'yahoo-finance2';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { XMLParser } from 'fast-xml-parser';
import { Snaptrade } from 'snaptrade-typescript-sdk';
const yahooFinance = new YahooFinance();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

dotenv.config();

import { runPortfolioReport, runChat, createChatSession } from './agents/index.js';
import type {
  BenchmarksResponse,
  DeepDiveFundamentals,
  FinancialPeriod,
  HistoricalAnchors,
  Holding,
} from './src/types.js';
import { getAdminServices, type AdminServices } from './server/firebaseAdmin.js';
import {
  computeHistoricalAnchors,
  createProductionFundamentalsDeps,
  filterYahooFtsByCurrency,
  getOrFetchStoredFundamentals,
  normalizeFundamentalsCurrency,
  pickPreferredPeriods,
  pickQuarterlyCashFlowPeriods,
  resolveLatestBalanceSheet,
  runDailyFundamentalsRefresh,
  storedToStockDetailPeriods,
  type ProductionFundamentalsDeps,
} from './server/fundamentals.js';
import {
  captureUserSnapshot,
  createProductionSnapshotDeps,
  resolveLatestTradingDate,
  runDailySnapshotCron,
  type SnapshotDeps,
} from './server/snapshots.js';
import {
  getBenchmarkRangeStart,
  isBenchmarkRange,
  normalizeBenchmarkQuotes,
  verifyCronSecret,
} from './server/cronAuth.js';
import { syncSnaptradeAccounts } from './server/snaptrade.js';
import { fetchEarningsCalendar } from './server/earningsCalendar.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  : null;

const EXCHANGE_MAP: Record<string, string> = {
  NMS: 'NASDAQ', NasdaqGS: 'NASDAQ', NasdaqGM: 'NASDAQ', NCM: 'NASDAQ',
  NYQ: 'NYSE', NYSE: 'NYSE',
  PCX: 'AMEX', ASE: 'AMEX',
};

const CHART_RANGE_DAYS: Record<string, number> = {
  '1W': 10,
  '1M': 35,
  '3M': 100,
  '1Y': 370,
  '5Y': 1830,
};

function shapeOutlook(o: any): {
  stateDescription: string; direction: string; score: number; scoreDescription: string;
  sectorDirection: string | null; sectorScore: number | null; sectorScoreDescription: string | null;
  indexDirection: string; indexScore: number; indexScoreDescription: string;
} {
  return {
    stateDescription: o.stateDescription,
    direction: o.direction,
    score: o.score,
    scoreDescription: o.scoreDescription,
    sectorDirection: o.sectorDirection ?? null,
    sectorScore: o.sectorScore ?? null,
    sectorScoreDescription: o.sectorScoreDescription ?? null,
    indexDirection: o.indexDirection,
    indexScore: o.indexScore,
    indexScoreDescription: o.indexScoreDescription,
  };
}

function buildFTSPeriods(
  data: any[],
  field: string,
  mode: 'annual' | 'quarterly',
): { label: string; value: number }[] {
  return [...data]
    .filter((e: any) => e[field] != null)
    .sort((a: any, b: any) => {
      const toMs = (d: any) => d instanceof Date ? d.getTime() : (d as number) * 1000;
      return toMs(a.date) - toMs(b.date);
    })
    .map((entry: any) => {
      const ts = entry.date instanceof Date ? entry.date.getTime() : (entry.date as number) * 1000;
      const date = new Date(ts);
      const year = date.getFullYear();
      const quarter = Math.ceil((date.getMonth() + 1) / 3);
      const label = mode === 'annual' ? `FY${year}` : `Q${quarter} ${year}`;
      return { label, value: entry[field] as number };
    });
}

function buildNetCashPeriods(
  data: any[],
  mode: 'annual' | 'quarterly',
): { label: string; value: number }[] {
  return [...data]
    .filter((e: any) => e.cashAndCashEquivalents != null)
    .sort((a: any, b: any) => {
      const toMs = (d: any) => d instanceof Date ? d.getTime() : (d as number) * 1000;
      return toMs(a.date) - toMs(b.date);
    })
    .map((entry: any) => {
      const ts = entry.date instanceof Date ? entry.date.getTime() : (entry.date as number) * 1000;
      const date = new Date(ts);
      const year = date.getFullYear();
      const quarter = Math.ceil((date.getMonth() + 1) / 3);
      const label = mode === 'annual' ? `FY${year}` : `Q${quarter} ${year}`;
      const cash = entry.cashAndCashEquivalents as number;
      const debt = typeof entry.totalDebt === 'number' ? entry.totalDebt : 0;
      return { label, value: cash - debt };
    });
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json());

  let cachedFundamentalsDeps: ProductionFundamentalsDeps | null = null;
  function getFundamentalsDeps(): ProductionFundamentalsDeps {
    if (!cachedFundamentalsDeps) {
      const admin = getAdminServices();
      cachedFundamentalsDeps = createProductionFundamentalsDeps(admin?.db ?? null);
    }
    return cachedFundamentalsDeps;
  }

  let cachedStrictFundamentalsDeps: ProductionFundamentalsDeps | null = null;
  function getCronFundamentalsDeps(): ProductionFundamentalsDeps | null {
    const admin = getAdminServices();
    if (!admin) return null;
    if (!cachedStrictFundamentalsDeps) {
      cachedStrictFundamentalsDeps = createProductionFundamentalsDeps(admin.db, {
        strictPersistence: true,
      });
    }
    return cachedStrictFundamentalsDeps;
  }

  // --- Rich stock detail for Research tab ---
  app.get('/api/stock/detail/:ticker', async (req, res) => {
    const ticker = (req.params.ticker as string).toUpperCase();
    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
    try {
      const fifteenYearsAgo = new Date(Date.now() - 15 * 365 * 86400 * 1000).toISOString().split('T')[0];
      const fourYearsAgo    = new Date(Date.now() -  4 * 365 * 86400 * 1000).toISOString().split('T')[0];
      const fundamentalsDeps = getFundamentalsDeps();

      const [quote, summary, annualFTS, quarterlyFTS, storedFundamentals] = await Promise.all([
        yahooFinance.quote(ticker),
        yahooFinance.quoteSummary(ticker, {
          modules: ['assetProfile', 'summaryDetail', 'defaultKeyStatistics', 'financialData'] as any,
        }).catch(() => null),
        (yahooFinance as any).fundamentalsTimeSeries(ticker, {
          period1: fifteenYearsAgo, type: 'annual', module: 'all',
        }).catch(() => []),
        (yahooFinance as any).fundamentalsTimeSeries(ticker, {
          period1: fourYearsAgo, type: 'quarterly', module: 'all',
        }).catch(() => []),
        getOrFetchStoredFundamentals(fundamentalsDeps, ticker, { forceRefresh }).catch(() => null),
      ]);

      const price = (quote as any).regularMarketPrice ?? null;
      if (price == null) return res.status(400).json({ error: `Ticker not found: ${ticker}` });

      const profile  = (summary as any)?.assetProfile ?? {};
      const detail   = (summary as any)?.summaryDetail ?? {};
      const keyStats = (summary as any)?.defaultKeyStatistics ?? {};
      const finData  = (summary as any)?.financialData ?? {};

      const rawExchange = (quote as any).exchange ?? '';
      const exchange = EXCHANGE_MAP[rawExchange] ?? (quote as any).fullExchangeName ?? rawExchange;
      const quoteCurrency = ((quote as any).currency || 'USD').trim().toUpperCase();
      const marketCap = (quote as any).marketCap ?? detail.marketCap ?? null;

      let storedPeriods: ReturnType<typeof storedToStockDetailPeriods> | null = null;
      let anchors: HistoricalAnchors | null = null;
      let reportedCurrency = quoteCurrency;
      let currencyConvertedFrom: string | null = null;
      let currencyMismatch = false;

      if (storedFundamentals) {
        reportedCurrency = (storedFundamentals.reportedCurrency || 'USD').trim().toUpperCase();
        if (reportedCurrency !== quoteCurrency) {
          const normalized = await normalizeFundamentalsCurrency(
            storedFundamentals,
            quoteCurrency,
            marketCap,
            price,
            fundamentalsDeps.fetchFxRate,
          );
          currencyConvertedFrom = normalized.currencyConvertedFrom;
          currencyMismatch = normalized.currencyMismatch;
          if (normalized.annuals.length > 0) {
            anchors = computeHistoricalAnchors(normalized.annuals);
          }
          storedPeriods = storedToStockDetailPeriods({
            ...storedFundamentals,
            annuals: normalized.annuals,
            quarterlies: normalized.quarterlies,
          });
        } else {
          storedPeriods = storedToStockDetailPeriods(storedFundamentals);
          if (storedFundamentals.annuals.length > 0) {
            anchors = computeHistoricalAnchors(storedFundamentals.annuals);
          }
        }
      }

      const activeStatementCurrency = currencyMismatch ? reportedCurrency : quoteCurrency;
      const requireExplicitYahooCurrency = reportedCurrency !== quoteCurrency;
      const safeAnnualFTS = storedFundamentals
        ? filterYahooFtsByCurrency(annualFTS, activeStatementCurrency, requireExplicitYahooCurrency)
        : annualFTS;
      const safeQuarterlyFTS = storedFundamentals
        ? filterYahooFtsByCurrency(quarterlyFTS, activeStatementCurrency, requireExplicitYahooCurrency)
        : quarterlyFTS;

      const pickPeriods = (
        primary: FinancialPeriod[] | undefined,
        fallback: FinancialPeriod[],
      ): FinancialPeriod[] => (primary && primary.length > 0 ? primary : fallback);

      const buildFirstAvailableFTSPeriods = (
        data: any[],
        fields: string[],
        mode: 'annual' | 'quarterly',
      ): FinancialPeriod[] => {
        for (const field of fields) {
          const periods = buildFTSPeriods(data, field, mode);
          if (periods.length > 0) return periods;
        }
        return [];
      };

      res.json({
        ticker,
        companyName: (quote as any).longName ?? (quote as any).shortName ?? ticker,
        exchange,
        sector:              profile.sector ?? '',
        industry:            profile.industry ?? '',
        country:             profile.country ?? '',
        website:             profile.website ?? '',
        fullTimeEmployees:   profile.fullTimeEmployees ?? 0,
        longBusinessSummary: profile.longBusinessSummary ?? '',

        price,
        change:        (quote as any).regularMarketChange ?? 0,
        changePercent: (quote as any).regularMarketChangePercent ?? 0,

        marketCap:        (quote as any).marketCap ?? detail.marketCap ?? null,
        volume:           (quote as any).regularMarketVolume ?? null,
        averageVolume:    detail.averageVolume ?? null,
        dayLow:           detail.dayLow ?? null,
        dayHigh:          detail.dayHigh ?? null,
        fiftyTwoWeekHigh: detail.fiftyTwoWeekHigh ?? null,
        fiftyTwoWeekLow:  detail.fiftyTwoWeekLow ?? null,
        fiftyDayAverage:  detail.fiftyDayAverage ?? null,
        twoHundredDayAverage: detail.twoHundredDayAverage ?? null,
        beta:             detail.beta ?? keyStats.beta ?? null,
        sharesOutstanding:   keyStats.sharesOutstanding ?? null,
        floatShares:         keyStats.floatShares ?? null,
        shortRatio:          keyStats.shortRatio ?? null,
        shortPercentOfFloat: keyStats.shortPercentOfFloat ?? null,

        trailingPE:    detail.trailingPE ?? null,
        forwardPE:     detail.forwardPE ?? null,
        trailingEps:   keyStats.trailingEps ?? null,
        pegRatio:      keyStats.pegRatio ?? null,
        priceToSalesTrailing12Months: detail.priceToSalesTrailing12Months ?? null,
        priceToBook:   keyStats.priceToBook ?? null,
        dividendYield: detail.dividendYield ?? null,
        totalRevenue:  finData.totalRevenue ?? null,
        revenueGrowth: finData.revenueGrowth ?? null,
        ebitda:        finData.ebitda ?? null,
        profitMargins:    finData.profitMargins ?? null,
        operatingMargins: finData.operatingMargins ?? null,
        returnOnEquity:   finData.returnOnEquity ?? null,
        returnOnAssets:   finData.returnOnAssets ?? null,
        freeCashflow:     finData.freeCashflow ?? null,
        totalDebt:        finData.totalDebt ?? null,
        debtToEquity:     finData.debtToEquity ?? null,
        currentRatio:     finData.currentRatio ?? null,
        quickRatio:       finData.quickRatio ?? null,

        // Metadata & historical anchors
        currency:                quoteCurrency,
        reportedCurrency,
        fundamentalsSource:      storedFundamentals?.source ?? 'yahoo',
        latestFilingDate:        storedFundamentals?.latestFilingDate ?? null,
        fundamentalsRefreshedAt: storedFundamentals?.refreshedAt ?? null,
        currencyConvertedFrom,
        currencyMismatch,
        anchors,

        // Annual — Income
        annualRevenue:            pickPeriods(storedPeriods?.annualRevenue, buildFTSPeriods(safeAnnualFTS, 'totalRevenue', 'annual')),
        annualGrossProfit:        pickPreferredPeriods(storedPeriods?.annualGrossProfit, buildFTSPeriods(safeAnnualFTS, 'grossProfit',  'annual')),
        annualOperatingIncome:    pickPreferredPeriods(storedPeriods?.annualOperatingIncome, buildFTSPeriods(safeAnnualFTS, 'operatingIncome', 'annual')),
        annualNetIncome:          pickPeriods(storedPeriods?.annualNetIncome, buildFTSPeriods(safeAnnualFTS, 'netIncome',    'annual')),
        // Annual — Per-Share & Dilution
        annualEps:                    pickPreferredPeriods(storedPeriods?.annualEps, buildFirstAvailableFTSPeriods(safeAnnualFTS, ['dilutedEPS', 'basicEPS'], 'annual')),
        annualDilutedShares:          pickPreferredPeriods(storedPeriods?.annualDilutedShares, buildFirstAvailableFTSPeriods(safeAnnualFTS, ['dilutedAverageShares', 'basicAverageShares', 'ordinarySharesNumber'], 'annual')),
        annualStockBasedCompensation: pickPreferredPeriods(storedPeriods?.annualStockBasedCompensation, buildFTSPeriods(safeAnnualFTS, 'stockBasedCompensation', 'annual')),
        // Annual — Balance Sheet
        annualTotalAssets:        pickPeriods(storedPeriods?.annualTotalAssets, buildFTSPeriods(safeAnnualFTS, 'totalAssets',                         'annual')),
        annualTotalLiabilities:   pickPeriods(storedPeriods?.annualTotalLiabilities, buildFTSPeriods(safeAnnualFTS, 'totalLiabilitiesNetMinorityInterest', 'annual')),
        annualNetCash:            pickPeriods(storedPeriods?.annualNetCash, buildNetCashPeriods(safeAnnualFTS, 'annual')),
        // Annual — Cash Flow
        annualOperatingCashFlow:  pickPeriods(storedPeriods?.annualOperatingCashFlow, buildFTSPeriods(safeAnnualFTS, 'operatingCashFlow',  'annual')),
        annualInvestingCashFlow:  pickPeriods(storedPeriods?.annualInvestingCashFlow, buildFTSPeriods(safeAnnualFTS, 'investingCashFlow',  'annual')),
        annualFinancingCashFlow:  pickPeriods(storedPeriods?.annualFinancingCashFlow, buildFTSPeriods(safeAnnualFTS, 'financingCashFlow',  'annual')),
        annualFreeCashFlow:       pickPeriods(storedPeriods?.annualFreeCashFlow, buildFTSPeriods(safeAnnualFTS, 'freeCashFlow',       'annual')),
        // Quarterly — Income
        quarterlyRevenue:           pickPeriods(storedPeriods?.quarterlyRevenue, buildFTSPeriods(safeQuarterlyFTS, 'totalRevenue', 'quarterly')),
        quarterlyGrossProfit:       pickPreferredPeriods(storedPeriods?.quarterlyGrossProfit, buildFTSPeriods(safeQuarterlyFTS, 'grossProfit',  'quarterly')),
        quarterlyOperatingIncome:   pickPreferredPeriods(storedPeriods?.quarterlyOperatingIncome, buildFTSPeriods(safeQuarterlyFTS, 'operatingIncome', 'quarterly')),
        quarterlyNetIncome:         pickPeriods(storedPeriods?.quarterlyNetIncome, buildFTSPeriods(safeQuarterlyFTS, 'netIncome',    'quarterly')),
        // Quarterly — Per-Share & Dilution
        quarterlyEps:                    pickPreferredPeriods(storedPeriods?.quarterlyEps, buildFirstAvailableFTSPeriods(safeQuarterlyFTS, ['dilutedEPS', 'basicEPS'], 'quarterly')),
        quarterlyDilutedShares:          pickPreferredPeriods(storedPeriods?.quarterlyDilutedShares, buildFirstAvailableFTSPeriods(safeQuarterlyFTS, ['dilutedAverageShares', 'basicAverageShares', 'ordinarySharesNumber'], 'quarterly')),
        quarterlyStockBasedCompensation: pickQuarterlyCashFlowPeriods(storedPeriods?.quarterlyStockBasedCompensation, buildFTSPeriods(safeQuarterlyFTS, 'stockBasedCompensation', 'quarterly')),
        // Quarterly — Balance Sheet
        quarterlyTotalAssets:       pickPeriods(storedPeriods?.quarterlyTotalAssets, buildFTSPeriods(safeQuarterlyFTS, 'totalAssets',                         'quarterly')),
        quarterlyTotalLiabilities:  pickPeriods(storedPeriods?.quarterlyTotalLiabilities, buildFTSPeriods(safeQuarterlyFTS, 'totalLiabilitiesNetMinorityInterest', 'quarterly')),
        quarterlyNetCash:           pickPeriods(storedPeriods?.quarterlyNetCash, buildNetCashPeriods(safeQuarterlyFTS, 'quarterly')),
        // Quarterly — Cash Flow
        quarterlyOperatingCashFlow: pickQuarterlyCashFlowPeriods(storedPeriods?.quarterlyOperatingCashFlow, buildFTSPeriods(safeQuarterlyFTS, 'operatingCashFlow',  'quarterly')),
        quarterlyInvestingCashFlow: pickQuarterlyCashFlowPeriods(storedPeriods?.quarterlyInvestingCashFlow, buildFTSPeriods(safeQuarterlyFTS, 'investingCashFlow',  'quarterly')),
        quarterlyFinancingCashFlow: pickQuarterlyCashFlowPeriods(storedPeriods?.quarterlyFinancingCashFlow, buildFTSPeriods(safeQuarterlyFTS, 'financingCashFlow',  'quarterly')),
        quarterlyFreeCashFlow:      pickQuarterlyCashFlowPeriods(storedPeriods?.quarterlyFreeCashFlow, buildFTSPeriods(safeQuarterlyFTS, 'freeCashFlow',       'quarterly')),
      });
    } catch (e) {
      console.error('Stock detail error:', e);
      res.status(500).json({ error: 'Failed to fetch stock data' });
    }
  });

  // --- Yahoo Finance Insights for Research tab ---
  app.get('/api/stock/insights/:ticker', async (req, res) => {
    const ticker = (req.params.ticker as string).toUpperCase();
    try {
      const raw = await yahooFinance.insights(ticker, { reportsCount: 0 });

      res.json({
        recommendation: raw.recommendation
          ? {
              rating: raw.recommendation.rating,
              targetPrice: raw.recommendation.targetPrice ?? null,
              provider: raw.recommendation.provider,
            }
          : null,
        valuation: raw.instrumentInfo?.valuation
          ? {
              description: raw.instrumentInfo.valuation.description ?? null,
              discount: raw.instrumentInfo.valuation.discount ?? null,
              relativeValue: raw.instrumentInfo.valuation.relativeValue ?? null,
              provider: raw.instrumentInfo.valuation.provider,
            }
          : null,
        technicalEvents: raw.instrumentInfo?.technicalEvents
          ? {
              shortTermOutlook: shapeOutlook(raw.instrumentInfo.technicalEvents.shortTermOutlook),
              intermediateTermOutlook: shapeOutlook(raw.instrumentInfo.technicalEvents.intermediateTermOutlook),
              longTermOutlook: shapeOutlook(raw.instrumentInfo.technicalEvents.longTermOutlook),
            }
          : null,
        keyTechnicals: raw.instrumentInfo?.keyTechnicals
          ? {
              support: raw.instrumentInfo.keyTechnicals.support ?? null,
              resistance: raw.instrumentInfo.keyTechnicals.resistance ?? null,
              stopLoss: raw.instrumentInfo.keyTechnicals.stopLoss ?? null,
              provider: raw.instrumentInfo.keyTechnicals.provider,
            }
          : null,
        upsell: raw.upsell
          ? {
              bullishSummary: raw.upsell.msBullishSummary ?? null,
              bearishSummary: raw.upsell.msBearishSummary ?? null,
              companyName: raw.upsell.companyName ?? null,
            }
          : null,
      });
    } catch (e) {
      console.error('Insights error:', e);
      res.status(500).json({ error: 'Failed to fetch insights' });
    }
  });

  // --- OHLCV chart data for StockPriceChart ---
  app.get('/api/stock/chart/:ticker', async (req, res) => {
    const ticker = (req.params.ticker as string).toUpperCase();
    const range = (req.query.range as string) || '1M';
    const interval = (req.query.interval as string) || '1d';
    const days = CHART_RANGE_DAYS[range] ?? 35;
    // Fetch 300 extra calendar days (~214 trading days, comfortably above 200)
    // so the client has enough warmup data to compute MA200 on all visible dates
    // even on short-range views like 1W/1M/3M.
    const from = new Date(Date.now() - (days + 300) * 86400000);
    const rangeStart = new Date(Date.now() - days * 86400000).toISOString().split('T')[0];

    try {
      const chartData = await (yahooFinance as any).chart(ticker, { period1: from, interval });
      const quotes = (chartData?.quotes ?? [])
        .filter((q: any) => q.close != null)
        .map((q: any) => ({
          date: new Date(q.date).toISOString().split('T')[0],
          open: q.open ?? null,
          high: q.high ?? null,
          low: q.low ?? null,
          close: parseFloat((q.close as number).toFixed(2)),
          volume: q.volume ?? null,
        }));

      res.json({
        quotes,
        rangeStart,
        meta: {
          currency: chartData?.meta?.currency ?? 'USD',
          regularMarketPrice: chartData?.meta?.regularMarketPrice ?? 0,
          chartPreviousClose: chartData?.meta?.chartPreviousClose ?? 0,
        },
      });
    } catch (e) {
      console.error('Chart error:', e);
      res.status(500).json({ error: 'Failed to fetch chart data' });
    }
  });

  // --- Deep Dive fundamentals (Firestore-backed EDGAR -> FMP -> Yahoo + live Yahoo quote) ---
  app.get('/api/fundamentals/:ticker', async (req, res) => {
    const ticker = (req.params.ticker as string).trim().toUpperCase();
    if (!ticker) {
      return res.status(400).json({ error: 'Ticker is required' });
    }

    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
    const deps = getFundamentalsDeps();

    try {
      const [stored, quote, summary] = await Promise.all([
        getOrFetchStoredFundamentals(deps, ticker, { forceRefresh }),
        yahooFinance.quote(ticker).catch(() => null),
        yahooFinance
          .quoteSummary(ticker, {
            modules: ['assetProfile', 'defaultKeyStatistics'] as any,
          })
          .catch(() => null),
      ]);

      const rawPrice = (quote as any)?.regularMarketPrice;
      if (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || rawPrice <= 0) {
        return res.status(404).json({ error: `Ticker not found: ${ticker}` });
      }

      if (!stored || stored.annuals.length === 0) {
        return res.status(404).json({ error: `No fundamental history found for ${ticker}` });
      }

      const profile = (summary as any)?.assetProfile ?? {};
      const keyStats = (summary as any)?.defaultKeyStatistics ?? {};

      const quoteCurrency = ((quote as any)?.currency || 'USD').trim().toUpperCase();
      const rawMarketCap = (quote as any)?.marketCap;
      const marketCap =
        typeof rawMarketCap === 'number' && Number.isFinite(rawMarketCap) && rawMarketCap > 0
          ? rawMarketCap
          : null;
      const rawBeta = (quote as any)?.beta ?? keyStats.beta ?? null;
      const beta = typeof rawBeta === 'number' && Number.isFinite(rawBeta) ? rawBeta : null;
      const rawChangePercent = (quote as any)?.regularMarketChangePercent;
      const changePercent =
        typeof rawChangePercent === 'number' && Number.isFinite(rawChangePercent)
          ? rawChangePercent
          : 0;

      const normalized = await normalizeFundamentalsCurrency(
        stored,
        quoteCurrency,
        marketCap,
        rawPrice,
        deps.fetchFxRate,
      );
      const anchors = computeHistoricalAnchors(normalized.annuals);

      const sortedAnnuals = [...normalized.annuals].sort((a, b) => a.fiscalYear - b.fiscalYear);

      const fallbackShares =
        typeof keyStats.sharesOutstanding === 'number' &&
        Number.isFinite(keyStats.sharesOutstanding) &&
        keyStats.sharesOutstanding > 0
          ? keyStats.sharesOutstanding
          : marketCap != null
            ? marketCap / rawPrice
            : 0;

      const latestBalanceSheet = resolveLatestBalanceSheet(
        sortedAnnuals,
        normalized.dilutedShares ?? fallbackShares,
      );

      const payload: DeepDiveFundamentals = {
        ticker,
        name: (quote as any)?.longName ?? (quote as any)?.shortName ?? ticker,
        sector: typeof profile.sector === 'string' && profile.sector ? profile.sector : null,
        industry: typeof profile.industry === 'string' && profile.industry ? profile.industry : null,
        currency: quoteCurrency,
        reportedCurrency: (stored.reportedCurrency || 'USD').trim().toUpperCase(),
        currencyConvertedFrom: normalized.currencyConvertedFrom,
        currencyMismatch: normalized.currencyMismatch,
        source: stored.source,
        yearsAvailable: sortedAnnuals.length,
        latestFilingDate: stored.latestFilingDate,
        refreshedAt: stored.refreshedAt,
        price: rawPrice,
        changePercent,
        marketCap,
        beta,
        latestBalanceSheet,
        annuals: sortedAnnuals,
        anchors,
      };

      res.json(payload);
    } catch (e) {
      console.error('Fundamentals error:', e instanceof Error ? e.message : e);
      res.status(500).json({ error: 'Failed to fetch fundamentals' });
    }
  });

  // NOTE: This catch-all must remain BELOW all /api/stock/[specific]/:ticker routes
  // (e.g. /api/stock/detail/:ticker, /api/stock/insights/:ticker). Express matches
  // routes in registration order; moving this above them would silently swallow requests.
  // --- Stock quote + 35-day price history ---
  app.get('/api/stock/:ticker', async (req, res) => {
    const { ticker } = req.params;

    try {
      const from = new Date(Date.now() - 35 * 86400000).toISOString().split('T')[0];

      const [quote, chartData, summary] = await Promise.all([
        yahooFinance.quote(ticker),
        // chart() uses the v8 API — more reliable than historical() for short windows
        (yahooFinance as any).chart(ticker, { period1: from, interval: '1d' }).catch(() => null),
        yahooFinance.quoteSummary(ticker, { modules: ['assetProfile'] }).catch(() => null),
      ]);

      const price = (quote as any).regularMarketPrice ?? 0;
      if (!price) throw new Error(`No price data for ${ticker}`);

      const quotes: any[] = chartData?.quotes ?? [];
      const history = quotes
        .filter((q: any) => q.close != null)
        .map((q: any) => ({
          date: new Date(q.date).toISOString().split('T')[0],
          price: parseFloat(q.close.toFixed(2)),
        }));

      res.json({
        ticker,
        price,
        change: (quote as any).regularMarketChange ?? 0,
        changePercent: (quote as any).regularMarketChangePercent ?? 0,
        sector: (summary as any)?.assetProfile?.sector ?? 'Other',
        history,
        beta: (quote as any).beta ?? null,
      });
    } catch (e) {
      console.error('Yahoo Finance quote error:', e);
      res.status(500).json({ error: 'Failed to fetch stock data' });
    }
  });

  // --- Gemini AI stock data fallback ---
  app.get('/api/stock-ai/:ticker', async (req, res) => {
    const { ticker } = req.params;

    if (!ai) {
      return res.status(500).json({ error: 'GEMINI_API_KEY not configured' });
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: `Provide realistic stock data for ${ticker} based on recent market trends.
Return ONLY a JSON object with these fields:
- ticker: string
- price: number (realistic current price)
- change: number (today's absolute change)
- changePercent: number (today's % change)
- sector: string (e.g. Technology, Healthcare, Finance, Energy, Consumer Cyclical)
- history: array of 7 objects { date: "YYYY-MM-DD", price: number } for the last 7 trading days`,
        config: { responseMimeType: 'application/json' },
      });

      const data = JSON.parse(response.text);
      res.json(data);
    } catch (e) {
      console.error('Gemini stock error:', e);
      res.status(500).json({ error: 'Gemini fallback failed' });
    }
  });

  // --- Gemini portfolio insights ---
  app.post('/api/insights', async (req, res) => {
    const { holdings, persona } = req.body;

    if (!ai) {
      return res.status(500).json({ error: 'GEMINI_API_KEY not configured' });
    }

    if (!holdings || holdings.length === 0) {
      return res.json({ insights: 'Add some stocks to get AI-powered insights.' });
    }

    const personaPrompts: Record<string, string> = {
      buffett:
        'You are a value investor inspired by Warren Buffett and Charlie Munger. Focus on competitive moats, long-term intrinsic value, and margin of safety.',
      lynch:
        "You are an investor inspired by Peter Lynch. Focus on 'invest in what you know', growth at a reasonable price (GARP), and spotting ten-baggers.",
    };

    const holdingsStr = holdings
      .map((h: any) => `${h.ticker}: ${h.shares} shares @ avg $${h.averagePrice.toFixed(2)}`)
      .join(', ');

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: `${personaPrompts[persona] || personaPrompts.buffett}

Analyze this portfolio: ${holdingsStr}.

Write 2-3 sentences of professional analysis covering diversification, strengths, and one specific observation about this portfolio from your investment philosophy. Be direct and insightful.`,
      });

      res.json({ insights: response.text });
    } catch (e) {
      console.error('Gemini insights error:', e);
      res.status(500).json({ error: 'Failed to generate insights' });
    }
  });

  // ─── Agent: create chat session ────────────────────────────────────────────
  app.post('/api/agent/session', async (req, res) => {
    const { uid } = req.body as { uid: string };
    if (!uid) return res.status(400).json({ error: 'uid required' });
    try {
      const sessionId = await createChatSession(uid);
      res.json({ sessionId });
    } catch (e) {
      console.error('Session creation error:', e);
      res.status(500).json({ error: 'Failed to create session' });
    }
  });

  // ─── Agent: portfolio risk report (SSE) ───────────────────────────────────
  app.post('/api/agent/report', async (req, res) => {
    const { uid, holdings, cashBalance } = req.body as {
      uid: string;
      holdings: Holding[];
      cashBalance: number;
    };

    if (!uid || !holdings) return res.status(400).json({ error: 'uid and holdings required' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    try {
      for await (const event of runPortfolioReport(uid, holdings, cashBalance)) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    } catch (e) {
      console.error('Report agent error:', e);
      res.write(`data: ${JSON.stringify({ error: 'Report generation failed' })}\n\n`);
    } finally {
      res.write('data: [DONE]\n\n');
      res.end();
    }
  });

  // ─── Agent: research chat (SSE) ───────────────────────────────────────────
  app.post('/api/agent/chat', async (req, res) => {
    const { uid, sessionId, message, holdings, cashBalance } = req.body as {
      uid: string;
      sessionId: string;
      message: string;
      holdings: Holding[];
      cashBalance: number;
    };

    if (!uid || !sessionId || !message) {
      return res.status(400).json({ error: 'uid, sessionId, and message required' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const stream = async (sid: string) => {
      for await (const event of runChat(uid, sid, message, holdings, cashBalance)) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };

    try {
      try {
        await stream(sessionId);
      } catch (e: any) {
        if (e?.message?.includes('Session not found')) {
          const newSessionId = await createChatSession(uid);
          res.write(`data: ${JSON.stringify({ newSessionId })}\n\n`);
          await stream(newSessionId);
        } else {
          throw e;
        }
      }
    } catch (e) {
      console.error('Chat agent error:', e);
      res.write(`data: ${JSON.stringify({ error: 'Agent failed to respond' })}\n\n`);
    } finally {
      res.write('data: [DONE]\n\n');
      res.end();
    }
  });

  // --- Live FX rates (USD base) ---
  app.get('/api/market/fx-rates', async (req, res) => {
    try {
      const [inr, aud] = await Promise.all([
        yahooFinance.quote('USDINR=X'),
        yahooFinance.quote('USDAUD=X'),
      ]);
      res.json({
        INR: (inr as any).regularMarketPrice ?? null,
        AUD: (aud as any).regularMarketPrice ?? null,
      });
    } catch (e) {
      console.error('FX rates error:', e);
      res.status(500).json({ error: 'Failed to fetch FX rates' });
    }
  });

  // --- S&P 500 YTD performance ---
  app.get('/api/market/sp500-ytd', async (req, res) => {
    try {
      const year = new Date().getFullYear();
      const period1 = `${year - 1}-12-26`; // late Dec to capture last trading day of prev year
      const chart = await (yahooFinance as any).chart('^GSPC', { period1, interval: '1d' });
      const quotes: { date: Date; close: number | null }[] = (chart.quotes ?? []).filter(
        (q: any) => q.close != null,
      );
      if (quotes.length === 0) return res.status(500).json({ error: 'No S&P 500 data' });

      const janFirst = new Date(year, 0, 1).getTime();
      const prevYearQuotes = quotes.filter((q) => new Date(q.date).getTime() < janFirst);
      if (prevYearQuotes.length === 0) return res.status(500).json({ error: 'No baseline data' });

      const baseline = prevYearQuotes[prevYearQuotes.length - 1].close as number;
      const current  = quotes[quotes.length - 1].close as number;
      res.json({ ytdPct: ((current - baseline) / baseline) * 100 });
    } catch (e) {
      console.error('S&P 500 YTD error:', e);
      res.status(500).json({ error: 'Failed to fetch S&P 500 data' });
    }
  });

  // --- Benchmark daily close series (SPY & QQQ) ---
  app.get('/api/market/benchmarks', async (req, res) => {
    const rawRange = typeof req.query.range === 'string' ? req.query.range : '';
    if (!isBenchmarkRange(rawRange)) {
      return res.status(400).json({ error: 'Invalid range. Expected one of: 1M, 3M, 6M, YTD, 1Y, 5Y' });
    }

    try {
      const period1 = getBenchmarkRangeStart(rawRange);
      const [spyChart, qqqChart] = await Promise.all([
        yahooFinance.chart('SPY', { period1, interval: '1d' }),
        yahooFinance.chart('QQQ', { period1, interval: '1d' }),
      ]);

      const payload: BenchmarksResponse = {
        range: rawRange,
        spy: normalizeBenchmarkQuotes(spyChart?.quotes ?? []),
        qqq: normalizeBenchmarkQuotes(qqqChart?.quotes ?? []),
      };
      res.json(payload);
    } catch (e) {
      console.error('Benchmarks error:', e);
      res.status(500).json({ error: 'Failed to fetch benchmark data' });
    }
  });

  // --- Portfolio / watchlist earnings calendar ---
  app.post('/api/earnings/calendar', async (req, res) => {
    const rawTickers = req.body?.tickers;
    if (!Array.isArray(rawTickers)) {
      return res.status(400).json({ error: 'tickers array is required' });
    }

    const uniqueTickers: string[] = [];
    const seen = new Set<string>();
    for (const item of rawTickers) {
      if (typeof item !== 'string') continue;
      const normalized = item.trim().toUpperCase();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      uniqueTickers.push(normalized);
      if (uniqueTickers.length >= 50) break;
    }

    if (uniqueTickers.length === 0) {
      return res.json({ entries: {} });
    }

    try {
      const entries = await fetchEarningsCalendar(uniqueTickers);
      res.json({ entries });
    } catch (e) {
      console.error('Earnings calendar error:', e);
      res.status(500).json({ error: 'Failed to fetch earnings calendar' });
    }
  });

  let cachedSnapshotDeps: SnapshotDeps | null = null;
  function getSnapshotContext(): { admin: AdminServices; deps: SnapshotDeps } | null {
    const admin = getAdminServices();
    if (!admin) return null;
    if (!cachedSnapshotDeps) {
      cachedSnapshotDeps = createProductionSnapshotDeps(admin.db);
    }
    return { admin, deps: cachedSnapshotDeps };
  }

  // --- Daily portfolio snapshot cron ---
  app.post('/api/cron/snapshot', async (req, res) => {
    const authCheck = verifyCronSecret(req.headers.authorization, process.env.CRON_SECRET);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }

    const ctx = getSnapshotContext();
    if (!ctx) {
      return res.status(503).json({ error: 'Firebase Admin not configured' });
    }

    try {
      const result = await runDailySnapshotCron(ctx.deps, {
        force: req.body?.force === true,
      });
      res.json(result);
    } catch (e) {
      console.error('Daily snapshot cron error:', e);
      res.status(500).json({ error: e instanceof Error ? e.message : 'Failed to run snapshot cron' });
    }
  });

  // --- Daily filing-aware fundamentals refresh cron ---
  app.post('/api/cron/fundamentals', async (req, res) => {
    const authCheck = verifyCronSecret(req.headers.authorization, process.env.CRON_SECRET);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }

    const deps = getCronFundamentalsDeps();
    if (!deps) {
      return res.status(503).json({ error: 'Firebase Admin not configured' });
    }

    try {
      const result = await runDailyFundamentalsRefresh(deps, {
        force: req.body?.force === true,
      });
      res.json(result);
    } catch (e) {
      console.error('Daily fundamentals cron error:', e instanceof Error ? e.message : e);
      res.status(500).json({
        error: e instanceof Error ? e.message : 'Failed to run fundamentals refresh cron',
      });
    }
  });

  // --- Manual snapshot capture for authenticated user ---
  app.post('/api/snapshots/capture', async (req, res) => {
    const ctx = getSnapshotContext();
    if (!ctx) {
      return res.status(503).json({ error: 'Firebase Admin not configured' });
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing or invalid Authorization header' });
    }

    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken) {
      return res.status(401).json({ error: 'Missing ID token' });
    }

    let uid: string;
    try {
      const decoded = await ctx.admin.auth.verifyIdToken(idToken);
      uid = decoded.uid;
    } catch {
      return res.status(401).json({ error: 'Invalid or expired ID token' });
    }

    try {
      const latestTradingDate = await resolveLatestTradingDate(ctx.deps.fetchQuote);
      const result = await captureUserSnapshot(ctx.deps, uid, latestTradingDate, 'manual');
      res.json(result);
    } catch (e) {
      console.error('Manual snapshot capture error:', e);
      res.status(500).json({ error: e instanceof Error ? e.message : 'Failed to capture snapshot' });
    }
  });

  // --- Yahoo Finance screener ---
  app.get('/api/screener/:screenerId', async (req, res) => {
    const { screenerId } = req.params;
    try {
      const result = await (yahooFinance as any).screener(
        screenerId,
        { count: 10 },
        { validateResult: false },
      );
      const quotes = (Array.isArray(result?.quotes) ? result.quotes : [])
        .filter((q: any) => typeof q?.symbol === 'string' && q.symbol.length > 0)
        .map((q: any) => ({
          symbol:                     q.symbol,
          shortName:                  q.shortName ?? q.longName ?? q.symbol,
          regularMarketPrice:         q.regularMarketPrice ?? null,
          regularMarketChangePercent: q.regularMarketChangePercent ?? null,
          marketCap:                  q.marketCap ?? null,
          regularMarketVolume:        q.regularMarketVolume ?? null,
          averageDailyVolume3Month:   q.averageDailyVolume3Month ?? null,
          trailingPE:                 q.trailingPE ?? null,
          fiftyTwoWeekChangePercent:  q.fiftyTwoWeekChangePercent ?? null,
        }));
      res.json({ quotes });
    } catch (e) {
      console.error('Screener error:', e);
      res.status(500).json({ error: 'Failed to fetch screener data' });
    }
  });

  function snaptradeClient(clientId: string, consumerKey: string) {
    return new Snaptrade({ clientId, consumerKey });
  }

  // --- SnapTrade routes ---
  app.post('/api/snaptrade/register', async (req, res) => {
    const { firebaseUid, clientId, consumerKey } = req.body as { firebaseUid: string; clientId: string; consumerKey: string };
    if (!firebaseUid || !clientId || !consumerKey) {
      return res.status(400).json({ error: 'firebaseUid, clientId, and consumerKey required' });
    }
    const client = snaptradeClient(clientId, consumerKey);
    const doRegister = () => client.authentication.registerSnapTradeUser({ userId: firebaseUid });
    try {
      const response = await doRegister();
      const { userId: snaptradeUserId, userSecret } = response.data as { userId: string; userSecret: string };
      res.json({ snaptradeUserId, userSecret });
    } catch (e: any) {
      if (e?.status === 400) {
        // User already exists in SnapTrade — delete and re-register to get a fresh secret
        try {
          await client.authentication.deleteSnapTradeUser({ userId: firebaseUid });
          const response = await doRegister();
          const { userId: snaptradeUserId, userSecret } = response.data as { userId: string; userSecret: string };
          return res.json({ snaptradeUserId, userSecret });
        } catch (e2: any) {
          console.error('SnapTrade re-register error:', e2);
          let detail: string | null = null;
          try {
            detail = typeof e2?.responseBody === 'string'
              ? JSON.parse(e2.responseBody)?.detail
              : e2?.responseBody?.detail ?? null;
          } catch {
            detail = null;
          }
          return res.status(500).json({ error: detail ?? 'Registration failed — delete existing users from the SnapTrade dashboard and try again' });
        }
      }
      console.error('SnapTrade register error:', e);
      res.status(500).json({ error: 'Registration failed' });
    }
  });

  app.post('/api/snaptrade/connect-url', async (req, res) => {
    const { snaptradeUserId, userSecret, clientId, consumerKey } = req.body as {
      snaptradeUserId: string;
      userSecret: string;
      clientId: string;
      consumerKey: string;
    };
    if (!snaptradeUserId || !userSecret || !clientId || !consumerKey) {
      return res.status(400).json({ error: 'snaptradeUserId, userSecret, clientId, and consumerKey required' });
    }
    const redirectUri = `${req.headers.origin ?? ''}?snaptrade_auth=success`;
    try {
      const response = await snaptradeClient(clientId, consumerKey).authentication.loginSnapTradeUser({
        userId: snaptradeUserId,
        userSecret,
        customRedirect: redirectUri,
      });
      const { redirectURI } = response.data as { redirectURI: string };
      res.json({ redirectUri: redirectURI });
    } catch (e) {
      console.error('SnapTrade connect-url error:', e);
      res.status(500).json({ error: 'Failed to generate connect URL' });
    }
  });

  app.post('/api/snaptrade/accounts', async (req, res) => {
    const { snaptradeUserId, userSecret, clientId, consumerKey } = req.body as {
      snaptradeUserId: string;
      userSecret: string;
      clientId: string;
      consumerKey: string;
    };
    if (!snaptradeUserId || !userSecret || !clientId || !consumerKey) {
      return res.status(400).json({ error: 'snaptradeUserId, userSecret, clientId, and consumerKey required' });
    }
    try {
      const response = await snaptradeClient(clientId, consumerKey).accountInformation.listUserAccounts({
        userId: snaptradeUserId,
        userSecret,
      });
      const raw = response.data as { id: string; name: string; institution_name: string; brokerage_authorization?: string }[];
      const accounts = raw.map((a) => ({
        id: a.id,
        name: a.name ?? a.institution_name ?? 'Account',
        brokerage: a.institution_name ?? 'Unknown',
        authorizationId: a.brokerage_authorization ?? '',
      }));
      res.json({ accounts });
    } catch (e) {
      console.error('SnapTrade accounts error:', e);
      res.status(500).json({ error: 'Failed to fetch accounts' });
    }
  });

  app.delete('/api/snaptrade/disconnect', async (req, res) => {
    const { snaptradeUserId, userSecret, authorizationId, clientId, consumerKey } = req.body as {
      snaptradeUserId: string;
      userSecret: string;
      authorizationId: string;
      clientId: string;
      consumerKey: string;
    };
    if (!snaptradeUserId || !userSecret || !authorizationId || !clientId || !consumerKey) {
      return res.status(400).json({ error: 'snaptradeUserId, userSecret, authorizationId, clientId, and consumerKey required' });
    }
    try {
      await snaptradeClient(clientId, consumerKey).connections.removeBrokerageAuthorization({
        authorizationId,
        userId: snaptradeUserId,
        userSecret,
      });
      res.json({ ok: true });
    } catch (e) {
      console.error('SnapTrade disconnect error:', e);
      res.status(500).json({ error: 'Failed to disconnect' });
    }
  });

  app.post('/api/snaptrade/sync', async (req, res) => {
    const { snaptradeUserId, userSecret, accountIds, clientId, consumerKey } = req.body as {
      snaptradeUserId: string;
      userSecret: string;
      accountIds: string[];
      clientId: string;
      consumerKey: string;
    };
    if (!snaptradeUserId || !userSecret || !clientId || !consumerKey) {
      return res.status(400).json({ error: 'snaptradeUserId, userSecret, clientId, and consumerKey required' });
    }
    if (!accountIds?.length) {
      return res.json({ transactions: [], cashBalance: null, cashSynced: false });
    }
    try {
      const { positions, cashBalance, cashSynced } = await syncSnaptradeAccounts({
        clientId,
        consumerKey,
        snaptradeUserId,
        userSecret,
        accountIds,
      });

      const today = new Date().toISOString();
      const transactions = positions.map((pos) => ({
        ticker: pos.ticker,
        type: 'buy' as const,
        shares: pos.shares,
        price: pos.averagePrice,
        timestamp: today,
      }));

      res.json({ transactions, cashBalance, cashSynced });
    } catch (e: any) {
      console.error('SnapTrade sync error:', e?.status, e?.responseBody ?? e?.message);
      res.status(500).json({ error: 'Sync failed' });
    }
  });

  // --- eToro XLSX import ---
  app.post('/api/import/etoro', upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    try {
      const wb = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true });

      const sheetName = wb.SheetNames.find((n) => n.toLowerCase().includes('account activity'));
      if (!sheetName) return res.status(400).json({ error: 'Could not find "Account Activity" sheet' });

      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], { defval: null });

      type PreviewTx = {
        type: 'buy' | 'sell' | 'deposit' | 'withdrawal';
        ticker: string;
        shares: number;
        price: number;
        timestamp: string;
      };

      const transactions: PreviewTx[] = [];

      // For lot-specific avg cost: track open lots by Position ID
      const openLots = new Map<string, { ticker: string; units: number; amount: number }>();
      const closedPositionIds = new Set<string>();

      const parseDate = (dateRaw: unknown): string | null => {
        if (dateRaw instanceof Date) return dateRaw.toISOString();
        const s = String(dateRaw ?? '');
        const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/);
        if (!m) return null;
        return new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6]}`).toISOString();
      };

      for (const row of rows) {
        const rowType = String(row['Type'] ?? '').trim();
        const assetType = String(row['Asset type'] ?? '').trim();
        const positionId = String(row['Position ID'] ?? '').trim();
        const timestamp = parseDate(row['Date']);
        if (!timestamp) continue;

        const amountRaw = row['Amount'];
        const unitsRaw = row['Units / Contracts'];
        const details = String(row['Details'] ?? '').trim();

        const amount = typeof amountRaw === 'number' ? amountRaw : parseFloat(String(amountRaw ?? '').replace(/[^0-9.\-]/g, ''));
        const unitsNum = typeof unitsRaw === 'number' ? unitsRaw : parseFloat(String(unitsRaw ?? ''));
        const units = isNaN(unitsNum) || unitsNum <= 0 ? null : unitsNum;

        if (rowType === 'Open Position' && assetType === 'Stocks' && units) {
          const ticker = details.split('/')[0].trim().replace(/\.[A-Z]{2}$/, '');
          if (!ticker) continue;
          transactions.push({ type: 'buy', ticker, shares: units, price: amount / units, timestamp });
          if (positionId && positionId !== '-') openLots.set(positionId, { ticker, units, amount });

        } else if (rowType === 'Position closed' && assetType === 'Stocks' && units) {
          const ticker = details.split('/')[0].trim().replace(/\.[A-Z]{2}$/, '');
          if (!ticker) continue;
          transactions.push({ type: 'sell', ticker, shares: units, price: amount / units, timestamp });
          if (positionId && positionId !== '-') closedPositionIds.add(positionId);
        }
      }

      // Sort chronologically
      transactions.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

      // Compute holdings using lot-specific tracking (only open = unmatched lots)
      const holdingsMap: Record<string, { shares: number; totalCost: number }> = {};
      for (const [posId, lot] of openLots) {
        if (!closedPositionIds.has(posId)) {
          if (!holdingsMap[lot.ticker]) holdingsMap[lot.ticker] = { shares: 0, totalCost: 0 };
          holdingsMap[lot.ticker].shares += lot.units;
          holdingsMap[lot.ticker].totalCost += lot.amount;
        }
      }
      const holdings: Record<string, { shares: number; averagePrice: number }> = {};
      for (const [ticker, { shares, totalCost }] of Object.entries(holdingsMap)) {
        if (shares > 0.0001) holdings[ticker] = { shares, averagePrice: totalCost / shares };
      }

      res.json({ transactions, holdings, count: transactions.length });
    } catch (e: unknown) {
      console.error('eToro import error:', e);
      res.status(500).json({ error: e instanceof Error ? e.message : 'Failed to parse file' });
    }
  });

  // --- IBKR Flex Query XML import ---
  app.post('/api/import/ibkr', upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    try {
      const xmlStr = req.file.buffer.toString('utf-8');
      const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' });
      const parsed = parser.parse(xmlStr);

      const flexStatements = parsed?.FlexQueryResponse?.FlexStatements?.FlexStatement;
      const statements = Array.isArray(flexStatements) ? flexStatements : flexStatements ? [flexStatements] : [];

      const parseIBKRDate = (dateTime: string): string => {
        const [datePart, timePart = '000000'] = dateTime.split(';');
        const y = datePart.slice(0, 4);
        const mo = datePart.slice(4, 6);
        const d = datePart.slice(6, 8);
        const hh = timePart.slice(0, 2);
        const mi = timePart.slice(2, 4);
        const ss = timePart.slice(4, 6);
        return new Date(`${y}-${mo}-${d}T${hh}:${mi}:${ss}Z`).toISOString();
      };

      type PreviewTx = {
        type: 'buy' | 'sell';
        ticker: string;
        shares: number;
        price: number;
        timestamp: string;
      };

      const transactions: PreviewTx[] = [];

      for (const statement of statements) {
        const tradesRaw = statement?.Trades?.Trade;
        const trades = tradesRaw ? (Array.isArray(tradesRaw) ? tradesRaw : [tradesRaw]) : [];

        for (const trade of trades) {
          // Skip non-stock trades (FX swaps, options, etc.) and empty symbols (AssetSummary rows)
          if (String(trade.assetCategory) !== 'STK') continue;
          const symbol = String(trade.symbol ?? '').trim();
          if (!symbol) continue;
          const dateTime = String(trade.dateTime ?? '').trim();
          if (!dateTime) continue;

          const quantity = parseFloat(String(trade.quantity));
          const tradePrice = parseFloat(String(trade.tradePrice));
          if (isNaN(quantity) || isNaN(tradePrice) || quantity === 0) continue;

          transactions.push({
            type: trade.buySell === 'BUY' ? 'buy' : 'sell',
            ticker: symbol,
            shares: Math.abs(quantity),
            price: tradePrice,
            timestamp: parseIBKRDate(dateTime),
          });
        }
      }

      // Sort chronologically — critical for correct weighted-average computation
      transactions.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

      // Compute holdings via running weighted average across all accounts combined.
      // Do NOT clamp shares to 0 on sells — a sell that drives shares negative represents
      // either a short position or a cross-account transfer (sell in one account that offsets
      // a buy recorded in the other account). Clamping to 0 would treat the subsequent cover
      // buy as a new long entry and produce a phantom position.
      const positions: Record<string, { shares: number; avgPrice: number }> = {};
      for (const tx of transactions) {
        const pos = positions[tx.ticker] ?? { shares: 0, avgPrice: 0 };
        if (tx.type === 'buy') {
          const newShares = pos.shares + tx.shares;
          pos.avgPrice = (pos.shares * pos.avgPrice + tx.shares * tx.price) / newShares;
          pos.shares = newShares;
        } else {
          pos.shares -= tx.shares;
          if (pos.shares <= 0) pos.avgPrice = 0;
        }
        positions[tx.ticker] = pos;
      }

      const holdings: Record<string, { shares: number; averagePrice: number }> = {};
      for (const [ticker, { shares, avgPrice }] of Object.entries(positions)) {
        if (shares > 0.0001) holdings[ticker] = { shares, averagePrice: avgPrice };
      }

      res.json({ transactions, holdings, count: transactions.length });
    } catch (e: unknown) {
      console.error('IBKR import error:', e);
      res.status(500).json({ error: e instanceof Error ? e.message : 'Failed to parse IBKR XML' });
    }
  });

  // --- Vite dev / static production ---
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, _res) => {
      _res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
