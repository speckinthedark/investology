import type {
  EarningsScorecard,
  ExitMultipleType,
  Holding,
  LetterGrade,
  PortfolioManagementConfig,
  PositionMode,
  SavedValuation,
  StockData,
  ValuationBasis,
  ValuationModelType,
} from '../types';
import { compareQuarterKeys } from './earningsGrade';
import {
  getValuationModelLabel,
  normalizeSavedValuation,
  toValuationDocId,
} from './valuationMath';

export const DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG: Omit<PortfolioManagementConfig, 'updatedAt'> = {
  modes: {},
  candidates: [],
  selectedModels: {},
  maxPositionPct: 20,
  targetCashPct: 5,
  driftThresholdPct: 1.5,
  useBetaDamping: false,
  valuationBasis: 'base',
};

export type SizingAction = 'anchor' | 'sell' | 'buy' | 'trim' | 'hold' | 'needs-inputs';

export interface AvailableValuationModel {
  id: string;
  label: string;
  fairValue: number | null;
  modelType: ValuationModelType;
  exitMultipleType?: ExitMultipleType;
}

export interface PositionSizingRow {
  ticker: string;
  isCandidate: boolean;
  mode: PositionMode;
  shares: number;
  livePrice: number;
  currentDollars: number;
  currentWeightPct: number;
  targetDollars: number;
  targetWeightPct: number;
  driftPct: number;
  deltaDollars: number;
  deltaShares: number;
  action: SizingAction;
  fairValue: number | null;
  upsidePct: number | null;
  usedBaseFallback: boolean;
  selectedModelId: string | null;
  selectedModelLabel: string | null;
  availableModels: AvailableValuationModel[];
  scorecard: EarningsScorecard | null;
  beta: number | null;
  qualityMultiplier: number | null;
  valuationMultiplier: number | null;
  betaDivisor: number;
  score: number | null;
  wasCapped: boolean;
  missingValuation: boolean;
  missingScorecard: boolean;
}

export interface PortfolioSizingSummary {
  totalPortfolioValue: number;
  currentCashDollars: number;
  currentCashPct: number;
  anchoredDollars: number;
  anchoredPct: number;
  incompleteHeldDollars: number;
  sellProceedsDollars: number;
  deployablePoolDollars: number;
  targetCashDollars: number;
  unallocatedCashDollars: number;
  projectedCashDollars: number;
  projectedCashPct: number;
  poolConstrained: boolean;
  weightedUpsidePct: number | null;
  estimatedBuyDollars: number;
  estimatedTrimSellDollars: number;
  needsInputsCount: number;
}

export interface PortfolioSizingPlan {
  rows: PositionSizingRow[];
  summary: PortfolioSizingSummary;
}

export interface PortfolioSizingInput {
  holdings: Holding[];
  stockPrices: Record<string, StockData>;
  cashBalance: number;
  valuations: Record<string, SavedValuation>;
  valuationsByTicker?: Record<string, SavedValuation[]>;
  scorecards: EarningsScorecard[];
  config: Omit<PortfolioManagementConfig, 'updatedAt'>;
}

const CONVICTION_MULTIPLIERS: Record<LetterGrade, number> = {
  'A+': 1.0,
  A: 0.92,
  'A-': 0.85,
  'B+': 0.76,
  B: 0.68,
  'B-': 0.6,
  'C+': 0.48,
  C: 0.38,
  'C-': 0.28,
  'D+': 0.12,
  D: 0.05,
  'D-': 0.0,
  F: 0.0,
};

const EPS = 1e-9;

function isPositiveFinite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function normalizeTicker(raw: string): string {
  return raw.trim().toUpperCase();
}

function normalizeMode(raw: PositionMode | undefined): PositionMode {
  if (raw === 'anchor' || raw === 'sell' || raw === 'active') {
    return raw;
  }
  return 'active';
}

function normalizeValuationBasis(raw: ValuationBasis | undefined): ValuationBasis {
  if (raw === 'bear' || raw === 'bull' || raw === 'base') {
    return raw;
  }
  return 'base';
}

function parseTimestampMs(iso: string | undefined): number {
  if (typeof iso !== 'string' || !iso) return Number.NEGATIVE_INFINITY;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

function compareSavedValuationsNewestFirst(a: SavedValuation, b: SavedValuation): number {
  const timeA = parseTimestampMs(a.updatedAt);
  const timeB = parseTimestampMs(b.updatedAt);
  if (timeA !== timeB) {
    return timeB - timeA;
  }
  return (a.id ?? '').localeCompare(b.id ?? '');
}

function normalizeModelEntry(rawKeyTicker: string, rawVal: SavedValuation): SavedValuation | null {
  if (!rawVal || typeof rawVal !== 'object') return null;
  const rawValTicker = typeof rawVal.ticker === 'string' ? normalizeTicker(rawVal.ticker) : '';
  const effectiveTicker = rawValTicker || rawKeyTicker;
  if (!effectiveTicker) return null;

  const docId =
    typeof rawVal.id === 'string' && rawVal.id.trim()
      ? rawVal.id.trim()
      : toValuationDocId(
          effectiveTicker,
          rawVal.modelType === 'exit-multiple' ? 'exit-multiple' : 'dcf',
          rawVal.exitMultipleType ?? rawVal.exitMultiples?.multipleType,
        );

  return normalizeSavedValuation(docId, {
    ...rawVal,
    ticker: effectiveTicker,
  });
}

/** Maps a LetterGrade to its conviction multiplier [0.00 .. 1.00]. Guards malformed runtime values to 0. */
export function gradeToConvictionMultiplier(grade: LetterGrade): number {
  if (
    typeof grade === 'string' &&
    Object.prototype.hasOwnProperty.call(CONVICTION_MULTIPLIERS, grade)
  ) {
    return CONVICTION_MULTIPLIERS[grade];
  }
  return 0;
}

/**
 * Piecewise valuation multiplier from upside %:
 * - non-finite or <= -20% -> 0
 * - (-20%, 0%] -> linear ramp 0.00 .. 0.40
 * - (0%, 60%] -> linear ramp 0.40 .. 1.40
 * - > 60% -> capped at 1.40
 */
export function upsideToValuationMultiplier(upsidePct: number): number {
  if (!Number.isFinite(upsidePct) || upsidePct <= -20) {
    return 0;
  }
  if (upsidePct <= 0) {
    return 0.4 * ((upsidePct + 20) / 20);
  }
  if (upsidePct <= 60) {
    return 0.4 + (upsidePct / 60);
  }
  return 1.4;
}

/**
 * Computes the beta volatility divisor:
 * - disabled -> 1.0
 * - enabled with valid positive beta -> clamped to [0.7, 2.0]
 * - enabled with missing/invalid beta -> 1.0
 */
export function computeBetaDivisor(
  beta: number | null | undefined,
  useBetaDamping: boolean,
): number {
  if (!useBetaDamping) {
    return 1.0;
  }
  if (isPositiveFinite(beta)) {
    return Math.min(2.0, Math.max(0.7, beta));
  }
  return 1.0;
}

/** Returns the most recent EarningsScorecard per normalized uppercase ticker. */
export function getLatestScorecardByTicker(
  scorecards: EarningsScorecard[],
): Record<string, EarningsScorecard> {
  const latest: Record<string, EarningsScorecard> = {};

  for (const sc of scorecards) {
    if (!sc || typeof sc.ticker !== 'string') continue;
    const ticker = normalizeTicker(sc.ticker);
    if (!ticker) continue;

    const existing = Object.prototype.hasOwnProperty.call(latest, ticker)
      ? latest[ticker]
      : undefined;
    if (!existing) {
      latest[ticker] = sc;
      continue;
    }

    const quarterCmp = compareQuarterKeys(sc.quarter ?? '', existing.quarter ?? '');
    if (quarterCmp < 0) {
      latest[ticker] = sc;
    } else if (quarterCmp === 0) {
      const scUpdated = parseTimestampMs(sc.updatedAt);
      const exUpdated = parseTimestampMs(existing.updatedAt);
      if (scUpdated > exUpdated) {
        latest[ticker] = sc;
      } else if (scUpdated === exUpdated) {
        const scCreated = parseTimestampMs(sc.createdAt);
        const exCreated = parseTimestampMs(existing.createdAt);
        if (scCreated > exCreated) {
          latest[ticker] = sc;
        }
      }
    }
  }

  return latest;
}

function resolveFairValue(
  valuation: SavedValuation | undefined,
  basis: ValuationBasis,
): { fairValue: number | null; usedBaseFallback: boolean } {
  if (!valuation) {
    return { fairValue: null, usedBaseFallback: false };
  }

  const base = isPositiveFinite(valuation.baseFairValue) ? valuation.baseFairValue : null;

  if (valuation.modelType === 'exit-multiple') {
    return { fairValue: base, usedBaseFallback: false };
  }

  if (basis === 'bear') {
    if (isPositiveFinite(valuation.bearFairValue)) {
      return { fairValue: valuation.bearFairValue, usedBaseFallback: false };
    }
    if (base !== null) {
      return { fairValue: base, usedBaseFallback: true };
    }
    return { fairValue: null, usedBaseFallback: false };
  }

  if (basis === 'bull') {
    if (isPositiveFinite(valuation.bullFairValue)) {
      return { fairValue: valuation.bullFairValue, usedBaseFallback: false };
    }
    if (base !== null) {
      return { fairValue: base, usedBaseFallback: true };
    }
    return { fairValue: null, usedBaseFallback: false };
  }

  return { fairValue: base, usedBaseFallback: false };
}

interface WorkingPosition {
  ticker: string;
  isCandidate: boolean;
  mode: PositionMode;
  shares: number;
  livePrice: number;
  currentDollars: number;
  fairValue: number | null;
  upsidePct: number | null;
  usedBaseFallback: boolean;
  selectedModelId: string | null;
  selectedModelLabel: string | null;
  availableModels: AvailableValuationModel[];
  scorecard: EarningsScorecard | null;
  beta: number | null;
  qualityMultiplier: number | null;
  valuationMultiplier: number | null;
  betaDivisor: number;
  score: number | null;
  missingValuation: boolean;
  missingScorecard: boolean;
  isEligibleActive: boolean;
  isNeedsInputs: boolean;
}

function rowSortGroup(row: PositionSizingRow): number {
  if (row.mode === 'anchor') return 0;
  if (row.mode === 'sell') return 3;
  if (row.action === 'needs-inputs') return 2;
  return 1;
}

/**
 * Computes a complete deterministic, risk-adjusted portfolio sizing and rebalancing plan.
 */
export function computePortfolioSizingPlan(input: PortfolioSizingInput): PortfolioSizingPlan {
  const config = input.config ?? DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG;

  const currentCashDollars =
    Number.isFinite(input.cashBalance) && input.cashBalance > 0 ? input.cashBalance : 0;
  const maxPositionPct = Number.isFinite(config.maxPositionPct)
    ? Math.max(0, Math.min(100, config.maxPositionPct))
    : DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG.maxPositionPct;
  const targetCashPct = Number.isFinite(config.targetCashPct)
    ? Math.max(0, Math.min(100, config.targetCashPct))
    : DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG.targetCashPct;
  const driftThresholdPct = Number.isFinite(config.driftThresholdPct)
    ? Math.max(0, config.driftThresholdPct)
    : DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG.driftThresholdPct;
  const useBetaDamping = Boolean(config.useBetaDamping);
  const valuationBasis = normalizeValuationBasis(config.valuationBasis);

  // Normalize lookup maps by uppercase ticker (Map for prototype-safe lookups)
  const normalizedModes = new Map<string, PositionMode>();
  for (const [key, val] of Object.entries(config.modes ?? {})) {
    const ticker = normalizeTicker(key);
    if (ticker) {
      normalizedModes.set(ticker, normalizeMode(val));
    }
  }

  const normalizedSelectedModels = new Map<string, string>();
  if (
    config.selectedModels &&
    typeof config.selectedModels === 'object' &&
    !Array.isArray(config.selectedModels)
  ) {
    for (const [key, val] of Object.entries(config.selectedModels)) {
      const ticker = normalizeTicker(key);
      if (ticker && typeof val === 'string' && val.trim()) {
        normalizedSelectedModels.set(ticker, val.trim());
      }
    }
  }

  const normalizedPrices = new Map<string, StockData>();
  for (const [key, val] of Object.entries(input.stockPrices ?? {})) {
    const ticker = normalizeTicker(key);
    if (ticker && val) {
      normalizedPrices.set(ticker, val);
    }
  }

  const modelsByTicker = new Map<string, SavedValuation[]>();
  const appendModel = (bucketKey: string, model: SavedValuation) => {
    const list = modelsByTicker.get(bucketKey);
    if (list) {
      list.push(model);
    } else {
      modelsByTicker.set(bucketKey, [model]);
    }
  };

  if (input.valuationsByTicker !== undefined) {
    for (const [rawKey, rawList] of Object.entries(input.valuationsByTicker ?? {})) {
      const keyTicker = normalizeTicker(rawKey);
      if (!Array.isArray(rawList)) continue;
      for (const rawVal of rawList) {
        const normalized = normalizeModelEntry(keyTicker, rawVal);
        if (!normalized) continue;
        appendModel(keyTicker || normalized.ticker, normalized);
      }
    }
  } else {
    for (const [rawKey, rawVal] of Object.entries(input.valuations ?? {})) {
      const keyTicker = normalizeTicker(rawKey);
      const normalized = normalizeModelEntry(keyTicker, rawVal);
      if (!normalized) continue;
      appendModel(keyTicker || normalized.ticker, normalized);
    }
  }

  for (const [ticker, list] of modelsByTicker.entries()) {
    list.sort(compareSavedValuationsNewestFirst);
    const seenIds = new Set<string>();
    const deduped: SavedValuation[] = [];
    for (const item of list) {
      const id = item.id ?? '';
      if (id && seenIds.has(id)) continue;
      if (id) seenIds.add(id);
      deduped.push(item);
    }
    modelsByTicker.set(ticker, deduped);
  }

  const latestScorecards = getLatestScorecardByTicker(input.scorecards ?? []);

  // Build working positions from holdings + unique unheld candidates
  const working: WorkingPosition[] = [];
  const seenTickers = new Set<string>();

  const buildPosition = (
    ticker: string,
    isCandidate: boolean,
    shares: number,
    avgPrice: number,
  ): WorkingPosition => {
    const quote = normalizedPrices.get(ticker);
    const models = modelsByTicker.get(ticker) ?? [];
    const preferredModelId = normalizedSelectedModels.get(ticker);
    const valuation =
      (preferredModelId ? models.find((m) => m.id === preferredModelId) : undefined) ?? models[0];
    const scorecard = Object.prototype.hasOwnProperty.call(latestScorecards, ticker)
      ? latestScorecards[ticker]
      : null;

    const availableModels: AvailableValuationModel[] = models.map((m) => {
      const modelType: ValuationModelType =
        m.modelType === 'exit-multiple' ? 'exit-multiple' : 'dcf';
      const entry: AvailableValuationModel = {
        id: m.id ?? toValuationDocId(ticker, modelType, m.exitMultipleType),
        label: getValuationModelLabel(m),
        fairValue: resolveFairValue(m, valuationBasis).fairValue,
        modelType,
      };
      if (modelType === 'exit-multiple' && m.exitMultipleType) {
        entry.exitMultipleType = m.exitMultipleType;
      }
      return entry;
    });

    const selectedModelId = valuation
      ? (valuation.id ??
        toValuationDocId(ticker, valuation.modelType ?? 'dcf', valuation.exitMultipleType))
      : null;
    const selectedModelLabel = valuation ? getValuationModelLabel(valuation) : null;

    let livePrice = 0;
    if (isPositiveFinite(quote?.price)) {
      livePrice = quote.price;
    } else if (!isCandidate && isPositiveFinite(avgPrice)) {
      livePrice = avgPrice;
    } else if (isCandidate && isPositiveFinite(valuation?.priceAtSave)) {
      livePrice = valuation.priceAtSave;
    }

    const currentDollars = isCandidate ? 0 : shares * livePrice;
    const mode: PositionMode = isCandidate ? 'active' : (normalizedModes.get(ticker) ?? 'active');

    const { fairValue, usedBaseFallback } = resolveFairValue(valuation, valuationBasis);
    const missingValuation = fairValue === null || livePrice <= 0;
    const upsidePct =
      !missingValuation && fairValue !== null && livePrice > 0
        ? ((fairValue - livePrice) / livePrice) * 100
        : null;

    const missingScorecard = scorecard === null;
    const beta = isPositiveFinite(quote?.beta) ? quote.beta : null;
    const betaDivisor = computeBetaDivisor(beta, useBetaDamping);
    const qualityMultiplier = scorecard ? gradeToConvictionMultiplier(scorecard.overallGrade) : null;
    const valuationMultiplier = upsidePct !== null ? upsideToValuationMultiplier(upsidePct) : null;
    const score =
      qualityMultiplier !== null && valuationMultiplier !== null
        ? (qualityMultiplier * valuationMultiplier) / betaDivisor
        : null;

    const isNeedsInputs = mode === 'active' && (missingValuation || missingScorecard);
    const isEligibleActive = mode === 'active' && !isNeedsInputs && score !== null;

    return {
      ticker,
      isCandidate,
      mode,
      shares,
      livePrice,
      currentDollars,
      fairValue,
      upsidePct,
      usedBaseFallback,
      selectedModelId,
      selectedModelLabel,
      availableModels,
      scorecard,
      beta,
      qualityMultiplier,
      valuationMultiplier,
      betaDivisor,
      score,
      missingValuation,
      missingScorecard,
      isEligibleActive,
      isNeedsInputs,
    };
  };

  for (const holding of input.holdings ?? []) {
    if (!holding || typeof holding.ticker !== 'string') continue;
    const ticker = normalizeTicker(holding.ticker);
    if (!ticker || seenTickers.has(ticker)) continue;
    if (!isPositiveFinite(holding.shares)) continue;
    seenTickers.add(ticker);
    working.push(buildPosition(ticker, false, holding.shares, holding.averagePrice));
  }

  for (const rawCandidate of config.candidates ?? []) {
    if (typeof rawCandidate !== 'string') continue;
    const ticker = normalizeTicker(rawCandidate);
    if (!ticker || seenTickers.has(ticker)) continue;
    seenTickers.add(ticker);
    working.push(buildPosition(ticker, true, 0, 0));
  }

  // Portfolio totals and pool accounting
  let holdingsTotalValue = 0;
  let anchoredDollars = 0;
  let incompleteHeldDollars = 0;
  let sellProceedsDollars = 0;
  let needsInputsCount = 0;

  for (const pos of working) {
    holdingsTotalValue += pos.currentDollars;
    if (pos.mode === 'anchor') {
      anchoredDollars += pos.currentDollars;
    } else if (pos.mode === 'sell') {
      sellProceedsDollars += pos.currentDollars;
    } else if (pos.isNeedsInputs) {
      needsInputsCount += 1;
      if (!pos.isCandidate) {
        incompleteHeldDollars += pos.currentDollars;
      }
    }
  }

  const totalPortfolioValue = holdingsTotalValue + currentCashDollars;
  const currentCashPct =
    totalPortfolioValue > 0 ? (currentCashDollars / totalPortfolioValue) * 100 : 0;
  const anchoredPct = totalPortfolioValue > 0 ? (anchoredDollars / totalPortfolioValue) * 100 : 0;
  const deployablePoolDollars = currentCashDollars + sellProceedsDollars;
  const lockedValue = anchoredDollars + incompleteHeldDollars;
  const targetCashDollars = totalPortfolioValue * (targetCashPct / 100);
  const poolConstrained =
    totalPortfolioValue > 0 && lockedValue + targetCashDollars > totalPortfolioValue + 1e-6;
  const allocatablePool = Math.max(0, totalPortfolioValue - lockedValue - targetCashDollars);
  const poolWeightPct =
    totalPortfolioValue > 0 ? (allocatablePool / totalPortfolioValue) * 100 : 0;

  // Iterative water-filling normalization across eligible active positions with score > 0
  const targetWeightByTicker = new Map<string, number>();
  const cappedTickers = new Set<string>();

  const eligiblePositive = working.filter((pos) => pos.isEligibleActive && (pos.score ?? 0) > 0);

  if (poolWeightPct > 0 && eligiblePositive.length > 0) {
    if (maxPositionPct <= 0) {
      for (const pos of eligiblePositive) {
        targetWeightByTicker.set(pos.ticker, 0);
        cappedTickers.add(pos.ticker);
      }
    } else {
      let remainingWeightPct = poolWeightPct;
      let uncapped = [...eligiblePositive];

      while (uncapped.length > 0 && remainingWeightPct > EPS) {
        const totalScore = uncapped.reduce((acc, pos) => acc + (pos.score ?? 0), 0);
        if (totalScore <= 0) break;

        const exceeding = uncapped.filter(
          (pos) => ((pos.score ?? 0) / totalScore) * remainingWeightPct > maxPositionPct + EPS,
        );

        if (exceeding.length > 0) {
          for (const pos of exceeding) {
            targetWeightByTicker.set(pos.ticker, maxPositionPct);
            cappedTickers.add(pos.ticker);
            remainingWeightPct = Math.max(0, remainingWeightPct - maxPositionPct);
          }
          uncapped = uncapped.filter((pos) => !cappedTickers.has(pos.ticker));
        } else {
          for (const pos of uncapped) {
            const weight = Math.min(
              maxPositionPct,
              ((pos.score ?? 0) / totalScore) * remainingWeightPct,
            );
            targetWeightByTicker.set(pos.ticker, weight);
          }
          remainingWeightPct = 0;
          break;
        }
      }
    }
  }

  // Assemble final rows and aggregate summary metrics
  let allocatedActiveWeightPct = 0;
  let totalTargetInvestedDollars = 0;
  let estimatedBuyDollars = 0;
  let estimatedTrimSellDollars = 0;
  let upsideWeightedSum = 0;
  let upsideWeightTotalDollars = 0;

  const rows: PositionSizingRow[] = working.map((pos) => {
    const currentWeightPct =
      totalPortfolioValue > 0 ? (pos.currentDollars / totalPortfolioValue) * 100 : 0;

    let targetWeightPct = 0;
    let targetDollars = 0;
    let driftPct = 0;
    let deltaDollars = 0;
    let deltaShares = 0;
    let action: SizingAction = 'hold';
    let wasCapped = false;

    if (pos.mode === 'anchor') {
      targetDollars = pos.currentDollars;
      targetWeightPct = currentWeightPct;
      driftPct = 0;
      deltaDollars = 0;
      deltaShares = 0;
      action = 'anchor';
    } else if (pos.mode === 'sell') {
      targetDollars = 0;
      targetWeightPct = 0;
      driftPct = -currentWeightPct;
      deltaDollars = -pos.currentDollars;
      deltaShares = -pos.shares;
      action = 'sell';
    } else if (pos.isNeedsInputs) {
      targetDollars = pos.currentDollars;
      targetWeightPct = currentWeightPct;
      driftPct = 0;
      deltaDollars = 0;
      deltaShares = 0;
      action = 'needs-inputs';
    } else {
      targetWeightPct = targetWeightByTicker.get(pos.ticker) ?? 0;
      targetDollars = totalPortfolioValue * (targetWeightPct / 100);
      driftPct = targetWeightPct - currentWeightPct;
      deltaDollars = targetDollars - pos.currentDollars;
      deltaShares = pos.livePrice > 0 ? deltaDollars / pos.livePrice : 0;
      wasCapped = cappedTickers.has(pos.ticker);
      allocatedActiveWeightPct += targetWeightPct;

      if (targetDollars === 0 && pos.currentDollars > 0) {
        action = 'trim';
        deltaDollars = -pos.currentDollars;
        deltaShares = -pos.shares;
      } else if (Math.abs(deltaDollars) < EPS || Math.abs(driftPct) < driftThresholdPct) {
        action = 'hold';
      } else if (deltaDollars > 0) {
        action = 'buy';
      } else {
        action = 'trim';
      }
    }

    totalTargetInvestedDollars += targetDollars;

    if (action === 'buy') {
      estimatedBuyDollars += deltaDollars;
    } else if (action === 'trim' || action === 'sell') {
      estimatedTrimSellDollars += Math.abs(deltaDollars);
    }

    if (pos.upsidePct !== null && Number.isFinite(pos.upsidePct) && targetDollars > 0) {
      upsideWeightedSum += pos.upsidePct * targetDollars;
      upsideWeightTotalDollars += targetDollars;
    }

    return {
      ticker: pos.ticker,
      isCandidate: pos.isCandidate,
      mode: pos.mode,
      shares: pos.shares,
      livePrice: pos.livePrice,
      currentDollars: pos.currentDollars,
      currentWeightPct,
      targetDollars,
      targetWeightPct,
      driftPct,
      deltaDollars,
      deltaShares,
      action,
      fairValue: pos.fairValue,
      upsidePct: pos.upsidePct,
      usedBaseFallback: pos.usedBaseFallback,
      selectedModelId: pos.selectedModelId,
      selectedModelLabel: pos.selectedModelLabel,
      availableModels: pos.availableModels,
      scorecard: pos.scorecard,
      beta: pos.beta,
      qualityMultiplier: pos.qualityMultiplier,
      valuationMultiplier: pos.valuationMultiplier,
      betaDivisor: pos.betaDivisor,
      score: pos.score,
      wasCapped,
      missingValuation: pos.missingValuation,
      missingScorecard: pos.missingScorecard,
    };
  });

  // Deterministic ordering: Anchors (desc currentDollars) -> Active eligible (desc targetWeightPct)
  // -> Active needs-inputs (desc currentDollars) -> Sells (desc currentDollars)
  rows.sort((a, b) => {
    const groupDiff = rowSortGroup(a) - rowSortGroup(b);
    if (groupDiff !== 0) return groupDiff;
    if (rowSortGroup(a) === 1) {
      const targetDiff = b.targetWeightPct - a.targetWeightPct;
      if (Math.abs(targetDiff) > EPS) return targetDiff;
    }
    const currentDiff = b.currentDollars - a.currentDollars;
    if (Math.abs(currentDiff) > EPS) return currentDiff;
    return a.ticker.localeCompare(b.ticker);
  });

  const unallocatedWeightPct = Math.max(0, poolWeightPct - allocatedActiveWeightPct);
  const unallocatedCashDollars =
    unallocatedWeightPct > EPS ? totalPortfolioValue * (unallocatedWeightPct / 100) : 0;
  const rawProjectedCash = totalPortfolioValue - totalTargetInvestedDollars;
  const projectedCashDollars = rawProjectedCash > EPS ? rawProjectedCash : 0;
  const projectedCashPct =
    totalPortfolioValue > 0 ? (projectedCashDollars / totalPortfolioValue) * 100 : 0;
  const weightedUpsidePct =
    upsideWeightTotalDollars > 0 ? upsideWeightedSum / upsideWeightTotalDollars : null;

  return {
    rows,
    summary: {
      totalPortfolioValue,
      currentCashDollars,
      currentCashPct,
      anchoredDollars,
      anchoredPct,
      incompleteHeldDollars,
      sellProceedsDollars,
      deployablePoolDollars,
      targetCashDollars,
      unallocatedCashDollars,
      projectedCashDollars,
      projectedCashPct,
      poolConstrained,
      weightedUpsidePct,
      estimatedBuyDollars,
      estimatedTrimSellDollars,
      needsInputsCount,
    },
  };
}
