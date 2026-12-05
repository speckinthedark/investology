import type {
  AnnualFinancials,
  DCFScenarioAssumptions,
  DeepDiveFundamentals,
  ExitMultiplesAssumptions,
  ExitMultipleType,
  SavedValuation,
  ScenarioKey,
  TerminalMethod,
  ValuationModelType,
} from '../types';

export interface DCFProjectionYear {
  year: number;
  fiscalYear: number;
  revenue: number;
  fcfMarginPct: number;
  fcf: number;
  discountFactor: number;
  pvFcf: number;
}

export interface DCFResult {
  valid: boolean;
  error?: string;
  impliedSharePrice: number;
  currentPrice: number;
  upsidePct: number | null;
  marginOfSafetyPct: number | null;
  enterpriseValue: number;
  equityValue: number;
  netCash: number;
  pvOfFcfs: number;
  terminalValue: number;
  terminalValuePV: number;
  terminalShareOfEvPct: number | null;
  terminalShares: number;
  projections: DCFProjectionYear[];
}

export interface SensitivityCell {
  waccPct: number;
  terminalValueParam: number;
  valid: boolean;
  impliedSharePrice: number | null;
  upsidePct: number | null;
}

export interface SensitivityMatrix {
  terminalMethod: TerminalMethod;
  rowWaccPcts: number[];
  colValues: number[];
  cells: SensitivityCell[][];
  baseRowIndex: number;
  baseColIndex: number;
}

export type ReverseDCFStatus = 'solved' | 'below_min' | 'above_max' | 'invalid';

export interface ReverseDCFResult {
  status: ReverseDCFStatus;
  error?: string;
  impliedRevenueGrowthPct: number | null;
  currentPrice: number;
  impliedPriceAtMinGrowth: number | null;
  impliedPriceAtMaxGrowth: number | null;
  historicalCagr3Y: number | null;
  historicalCagr5Y: number | null;
  historicalCagr10Y: number | null;
  spreadVs5YCagrPct: number | null;
}

export interface ExitMultipleProjection {
  futureMetricPerShare: number;
  futureEnterpriseValue: number | null;
  futureEquityValue: number;
  futureSharePrice: number;
  presentFairValue: number;
  presentUpsidePct: number | null;
  marginOfSafetyPct: number | null;
  totalReturnPct: number | null;
  annualizedIrrPct: number | null;
}

export interface ExitMultiplesResult {
  valid: boolean;
  error?: string;
  multipleType: ExitMultipleType;
  horizonYears: 5 | 10;
  discountRatePct: number;
  currentPrice: number;
  baseRevenue: number;
  baseBookValue: number | null;
  projectedRevenue: number;
  projectedFcf: number;
  projectedNetIncome: number;
  projectedBookValue: number;
  projectedShares: number;
  netCash: number;
  currentMultiple: number | null;
  selected: ExitMultipleProjection;
}

export const EXIT_MULTIPLE_TYPES: readonly ExitMultipleType[] = ['ev-fcf', 'pe', 'ps', 'pb'];

const EXIT_DOC_ID_SUFFIX_RE = /__exit-(ev-fcf|pe|ps|pb)$/;

export function isExitMultipleType(value: unknown): value is ExitMultipleType {
  return typeof value === 'string' && (EXIT_MULTIPLE_TYPES as readonly string[]).includes(value);
}

export function toValuationDocId(
  ticker: string,
  modelType: ValuationModelType = 'dcf',
  exitMultipleType?: ExitMultipleType,
): string {
  const safeTicker = ticker.trim().toUpperCase().replace(/\//g, '-');
  if (modelType === 'exit-multiple') {
    const resolvedMultiple: ExitMultipleType = isExitMultipleType(exitMultipleType)
      ? exitMultipleType
      : 'ev-fcf';
    return `${safeTicker}__exit-${resolvedMultiple}`;
  }
  return safeTicker;
}

export function normalizeSavedValuation(docId: string, raw: SavedValuation): SavedValuation {
  const suffixMatch = EXIT_DOC_ID_SUFFIX_RE.exec(docId);
  const suffixMultiple =
    suffixMatch && isExitMultipleType(suffixMatch[1]) ? suffixMatch[1] : undefined;

  const modelType: ValuationModelType =
    raw.modelType === 'exit-multiple' || raw.modelType === 'dcf'
      ? raw.modelType
      : suffixMultiple
        ? 'exit-multiple'
        : 'dcf';

  const exitMultipleType: ExitMultipleType | undefined =
    modelType === 'exit-multiple'
      ? isExitMultipleType(raw.exitMultipleType)
        ? raw.exitMultipleType
        : (suffixMultiple ??
          (isExitMultipleType(raw.exitMultiples?.multipleType)
            ? raw.exitMultiples.multipleType
            : 'ev-fcf'))
      : undefined;

  const rawTicker = typeof raw.ticker === 'string' ? raw.ticker.trim().toUpperCase() : '';
  const fallbackTicker = docId.replace(EXIT_DOC_ID_SUFFIX_RE, '').trim().toUpperCase();
  const ticker = rawTicker || fallbackTicker;

  return {
    ...raw,
    id: docId,
    ticker,
    modelType,
    exitMultipleType,
  };
}

export function getExitMultipleShortLabel(type: ExitMultipleType): string {
  switch (type) {
    case 'ev-fcf':
      return 'EV/FCF';
    case 'pe':
      return 'P/E';
    case 'ps':
      return 'P/S';
    case 'pb':
      return 'P/B';
  }
}

export function getValuationModelLabel(
  valuation: Pick<SavedValuation, 'modelType' | 'exitMultipleType'>,
): string {
  if (valuation.modelType === 'exit-multiple') {
    const multiple: ExitMultipleType = isExitMultipleType(valuation.exitMultipleType)
      ? valuation.exitMultipleType
      : 'ev-fcf';
    return `Exit ${getExitMultipleShortLabel(multiple)}`;
  }
  return 'DCF';
}

const REVERSE_DCF_MIN_GROWTH = -30;
const REVERSE_DCF_MAX_GROWTH = 80;
const REVERSE_DCF_ITERATIONS = 60;

const WACC_SENSITIVITY_DELTAS = [-2, -1, 0, 1, 2] as const;
const TGR_SENSITIVITY_DELTAS = [-1, -0.5, 0, 0.5, 1] as const;
const MULTIPLE_SENSITIVITY_DELTAS = [-4, -2, 0, 2, 4] as const;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function firstFinite(values: Array<number | null | undefined>, fallback: number): number {
  for (const val of values) {
    if (isFiniteNumber(val)) {
      return val;
    }
  }
  return fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function computeUpsidePct(targetPrice: number, currentPrice: number): number | null {
  if (!isFiniteNumber(targetPrice) || !isFiniteNumber(currentPrice) || currentPrice <= 0) {
    return null;
  }
  return ((targetPrice - currentPrice) / currentPrice) * 100;
}

function computeMarginOfSafetyPct(fairValue: number, currentPrice: number): number | null {
  if (
    !isFiniteNumber(fairValue) ||
    !isFiniteNumber(currentPrice) ||
    fairValue <= 0 ||
    currentPrice <= 0
  ) {
    return null;
  }
  return ((fairValue - currentPrice) / fairValue) * 100;
}

interface ExtractedInputs {
  baseRevenue: number;
  baseFiscalYear: number;
  dilutedShares: number;
  netCash: number;
  currentPrice: number;
}

function extractBaseInputs(fundamentals: DeepDiveFundamentals): ExtractedInputs {
  const sorted = [...fundamentals.annuals].sort((a, b) => a.fiscalYear - b.fiscalYear);
  let latestRevenueRow = null;
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    if (isFiniteNumber(sorted[i].revenue)) {
      latestRevenueRow = sorted[i];
      break;
    }
  }

  const baseRevenue = latestRevenueRow && isFiniteNumber(latestRevenueRow.revenue)
    ? latestRevenueRow.revenue
    : 0;
  const baseFiscalYear = latestRevenueRow?.fiscalYear ?? new Date().getUTCFullYear();
  const dilutedShares = isFiniteNumber(fundamentals.latestBalanceSheet?.dilutedShares)
    ? fundamentals.latestBalanceSheet.dilutedShares
    : 0;
  const netCash = isFiniteNumber(fundamentals.latestBalanceSheet?.netCash)
    ? fundamentals.latestBalanceSheet.netCash
    : 0;
  const currentPrice = isFiniteNumber(fundamentals.price) && fundamentals.price > 0
    ? fundamentals.price
    : 0;

  return {
    baseRevenue,
    baseFiscalYear,
    dilutedShares,
    netCash,
    currentPrice,
  };
}

function resolveStartFcfMarginPct(
  fundamentals: DeepDiveFundamentals,
  targetFcfMarginPct: number,
): number {
  const candidate = isFiniteNumber(fundamentals.anchors?.latestFcfMargin)
    ? fundamentals.anchors.latestFcfMargin
    : isFiniteNumber(fundamentals.anchors?.avgFcfMargin5Y)
      ? fundamentals.anchors.avgFcfMargin5Y
      : null;

  if (candidate !== null) {
    return clamp(candidate, -20, 65);
  }
  return targetFcfMarginPct;
}

function buildInvalidDCFResult(
  currentPrice: number,
  netCash: number,
  error: string,
): DCFResult {
  return {
    valid: false,
    error,
    impliedSharePrice: 0,
    currentPrice,
    upsidePct: null,
    marginOfSafetyPct: null,
    enterpriseValue: 0,
    equityValue: 0,
    netCash,
    pvOfFcfs: 0,
    terminalValue: 0,
    terminalValuePV: 0,
    terminalShareOfEvPct: null,
    terminalShares: 0,
    projections: [],
  };
}

/**
 * Computes latest book value (totalAssets - totalLiabilities) and up-to-5Y book value CAGR
 * across annual rows sorted ascending by fiscalYear.
 */
export function computeHistoricalBookValueCagr(annuals: AnnualFinancials[]): {
  latestBookValue: number | null;
  bookValueCagr5Y: number | null;
} {
  const sorted = [...annuals].sort((a, b) => a.fiscalYear - b.fiscalYear);
  const bvRows: Array<{ fiscalYear: number; bookValue: number }> = [];

  for (const row of sorted) {
    if (isFiniteNumber(row.totalAssets) && isFiniteNumber(row.totalLiabilities)) {
      const bookValue = row.totalAssets - row.totalLiabilities;
      if (isFiniteNumber(bookValue)) {
        bvRows.push({ fiscalYear: row.fiscalYear, bookValue });
      }
    }
  }

  if (bvRows.length === 0) {
    return { latestBookValue: null, bookValueCagr5Y: null };
  }

  const latestBookValue = bvRows[bvRows.length - 1].bookValue;
  if (latestBookValue <= 0) {
    return { latestBookValue, bookValueCagr5Y: null };
  }

  const positiveRows = bvRows.filter((row) => row.bookValue > 0);
  if (positiveRows.length < 2) {
    return { latestBookValue, bookValueCagr5Y: null };
  }

  const endRow = positiveRows[positiveRows.length - 1];
  let startRow = positiveRows.find((row) => endRow.fiscalYear - row.fiscalYear === 5);
  if (!startRow) {
    startRow = positiveRows.find((row) => {
      const span = endRow.fiscalYear - row.fiscalYear;
      return span >= 1 && span <= 5;
    });
  }

  if (!startRow) {
    return { latestBookValue, bookValueCagr5Y: null };
  }

  const span = endRow.fiscalYear - startRow.fiscalYear;
  if (span <= 0 || startRow.bookValue <= 0) {
    return { latestBookValue, bookValueCagr5Y: null };
  }

  const cagr = (Math.pow(endRow.bookValue / startRow.bookValue, 1 / span) - 1) * 100;
  return {
    latestBookValue,
    bookValueCagr5Y: isFiniteNumber(cagr) ? round2(cagr) : null,
  };
}

/**
 * Seeds Bear, Base, Bull DCF scenarios and Exit Multiples assumptions from company history.
 */
export function buildDefaultValuation(fundamentals: DeepDiveFundamentals): {
  scenarios: Record<ScenarioKey, DCFScenarioAssumptions>;
  exitMultiples: ExitMultiplesAssumptions;
} {
  const anchors = fundamentals.anchors;
  const { baseRevenue } = extractBaseInputs(fundamentals);
  const { latestBookValue, bookValueCagr5Y } = computeHistoricalBookValueCagr(fundamentals.annuals);
  const marketCap =
    isFiniteNumber(fundamentals.marketCap) && fundamentals.marketCap > 0
      ? fundamentals.marketCap
      : null;

  const rawGrowth = firstFinite(
    [anchors.revenueCagr5Y, anchors.revenueCagr3Y, anchors.revenueCagr10Y],
    8,
  );
  const rawFcfMargin = firstFinite(
    [anchors.avgFcfMargin5Y, anchors.latestFcfMargin],
    15,
  );
  const rawNetMargin = firstFinite(
    [anchors.latestNetMargin, anchors.avgOperatingMargin5Y],
    rawFcfMargin,
  );
  const rawShareChange = firstFinite([anchors.shareCountCagr5Y], 0);
  const beta = isFiniteNumber(fundamentals.beta) ? fundamentals.beta : 1.1;

  const baseGrowth = clamp(round1(rawGrowth), -5, 35);
  const baseFcfMargin = clamp(round1(rawFcfMargin), 2, 55);
  const baseWacc = clamp(round1(4.2 + beta * 5.0), 7, 14);
  const baseShareChange = clamp(round1(rawShareChange), -6, 6);

  const base: DCFScenarioAssumptions = {
    horizonYears: 5,
    revenueGrowthPct: baseGrowth,
    targetFcfMarginPct: baseFcfMargin,
    waccPct: baseWacc,
    terminalMethod: 'perpetuity',
    terminalGrowthPct: 2.5,
    terminalMultiple: 18,
    shareChangePct: baseShareChange,
    sbcAdjust: false,
  };

  const bear: DCFScenarioAssumptions = {
    horizonYears: 5,
    revenueGrowthPct: clamp(round1(base.revenueGrowthPct - 4), -10, 35),
    targetFcfMarginPct: clamp(round1(base.targetFcfMarginPct - 3), 0.5, 55),
    waccPct: round1(base.waccPct + 1.5),
    terminalMethod: 'perpetuity',
    terminalGrowthPct: clamp(round1(base.terminalGrowthPct - 0.5), 0, 6),
    terminalMultiple: Math.max(4, round1(base.terminalMultiple - 4)),
    shareChangePct: base.shareChangePct,
    sbcAdjust: false,
  };

  const bull: DCFScenarioAssumptions = {
    horizonYears: 5,
    revenueGrowthPct: clamp(round1(base.revenueGrowthPct + 4), -5, 40),
    targetFcfMarginPct: clamp(round1(base.targetFcfMarginPct + 3), 2, 60),
    waccPct: Math.max(3, round1(base.waccPct - 1.0)),
    terminalMethod: 'perpetuity',
    terminalGrowthPct: clamp(round1(base.terminalGrowthPct + 0.5), 0, 6),
    terminalMultiple: round1(base.terminalMultiple + 4),
    shareChangePct: base.shareChangePct,
    sbcAdjust: false,
  };

  const bookValueGrowthPct = isFiniteNumber(bookValueCagr5Y)
    ? clamp(round1(bookValueCagr5Y), -5, 30)
    : clamp(round1(base.revenueGrowthPct * 0.8), 2, 15);

  const targetPsMultiple =
    marketCap !== null && baseRevenue > 0
      ? clamp(round1(marketCap / baseRevenue), 1, 25)
      : 5;

  const targetPbMultiple =
    marketCap !== null && latestBookValue !== null && latestBookValue > 0
      ? clamp(round1(marketCap / latestBookValue), 0.5, 15)
      : 2;

  const exitMultiples: ExitMultiplesAssumptions = {
    multipleType: 'ev-fcf',
    horizonYears: 5,
    revenueGrowthPct: base.revenueGrowthPct,
    targetFcfMarginPct: base.targetFcfMarginPct,
    targetNetMarginPct: clamp(round1(rawNetMargin), 2, 55),
    bookValueGrowthPct,
    targetEvFcfMultiple: 20,
    targetPeMultiple: 22,
    targetPsMultiple,
    targetPbMultiple,
    discountRatePct: base.waccPct,
    shareChangePct: base.shareChangePct,
  };

  return {
    scenarios: { bear, base, bull },
    exitMultiples,
  };
}

/**
 * Computes a deterministic multi-year DCF valuation with smooth FCF margin ramp,
 * optional SBC deduction, and perpetuity or exit-multiple terminal value.
 */
export function computeDCF(
  fundamentals: DeepDiveFundamentals,
  assumptions: DCFScenarioAssumptions,
): DCFResult {
  const { baseRevenue, baseFiscalYear, dilutedShares, netCash, currentPrice } =
    extractBaseInputs(fundamentals);

  if (!isFiniteNumber(baseRevenue) || baseRevenue <= 0) {
    return buildInvalidDCFResult(currentPrice, netCash, 'Latest revenue must be positive');
  }
  if (!isFiniteNumber(dilutedShares) || dilutedShares <= 0) {
    return buildInvalidDCFResult(currentPrice, netCash, 'Diluted shares must be positive');
  }

  const {
    horizonYears,
    revenueGrowthPct,
    targetFcfMarginPct,
    waccPct,
    terminalMethod,
    terminalGrowthPct,
    terminalMultiple,
    shareChangePct,
    sbcAdjust,
  } = assumptions;

  if (
    !isFiniteNumber(horizonYears) ||
    horizonYears <= 0 ||
    !isFiniteNumber(revenueGrowthPct) ||
    !isFiniteNumber(targetFcfMarginPct) ||
    !isFiniteNumber(waccPct) ||
    !isFiniteNumber(terminalGrowthPct) ||
    !isFiniteNumber(terminalMultiple) ||
    !isFiniteNumber(shareChangePct)
  ) {
    return buildInvalidDCFResult(currentPrice, netCash, 'All DCF assumptions must be finite numbers');
  }

  if (waccPct <= -100) {
    return buildInvalidDCFResult(currentPrice, netCash, 'WACC must be greater than -100%');
  }
  if (revenueGrowthPct <= -100) {
    return buildInvalidDCFResult(currentPrice, netCash, 'Revenue growth must be greater than -100%');
  }
  if (shareChangePct <= -100) {
    return buildInvalidDCFResult(currentPrice, netCash, 'Share change must be greater than -100%');
  }
  if (terminalMethod === 'perpetuity' && waccPct <= terminalGrowthPct) {
    return buildInvalidDCFResult(
      currentPrice,
      netCash,
      'WACC must be greater than terminal growth rate',
    );
  }

  const g = revenueGrowthPct / 100;
  const wacc = waccPct / 100;
  const tgr = terminalGrowthPct / 100;
  const shareRate = shareChangePct / 100;
  const startMarginPct = resolveStartFcfMarginPct(fundamentals, targetFcfMarginPct);
  const sbcDeductionPct =
    sbcAdjust && isFiniteNumber(fundamentals.anchors?.latestSbcPctRevenue)
      ? fundamentals.anchors.latestSbcPctRevenue
      : 0;

  const projections: DCFProjectionYear[] = [];
  let pvOfFcfs = 0;

  for (let year = 1; year <= horizonYears; year += 1) {
    const revenue = baseRevenue * Math.pow(1 + g, year);
    const rampedMarginPct =
      startMarginPct + ((targetFcfMarginPct - startMarginPct) * year) / horizonYears;
    const fcfMarginPct = rampedMarginPct - sbcDeductionPct;
    const fcf = revenue * (fcfMarginPct / 100);
    const discountFactor = Math.pow(1 + wacc, year);
    const pvFcf = fcf / discountFactor;

    pvOfFcfs += pvFcf;
    projections.push({
      year,
      fiscalYear: baseFiscalYear + year,
      revenue,
      fcfMarginPct,
      fcf,
      discountFactor,
      pvFcf,
    });
  }

  const lastYear = projections[projections.length - 1];
  const terminalDiscount = lastYear.discountFactor;
  const terminalValue =
    terminalMethod === 'perpetuity'
      ? (lastYear.fcf * (1 + tgr)) / (wacc - tgr)
      : lastYear.fcf * terminalMultiple;
  const terminalValuePV = terminalValue / terminalDiscount;
  const enterpriseValue = pvOfFcfs + terminalValuePV;
  const equityValue = Math.max(0, enterpriseValue + netCash);
  const terminalShares = dilutedShares * Math.pow(1 + shareRate, horizonYears);

  if (!isFiniteNumber(terminalShares) || terminalShares <= 0) {
    return buildInvalidDCFResult(currentPrice, netCash, 'Projected terminal shares must be positive');
  }

  const impliedSharePrice = Math.max(0, equityValue / terminalShares);

  if (
    !isFiniteNumber(enterpriseValue) ||
    !isFiniteNumber(equityValue) ||
    !isFiniteNumber(impliedSharePrice)
  ) {
    return buildInvalidDCFResult(currentPrice, netCash, 'DCF calculation produced non-finite output');
  }

  return {
    valid: true,
    impliedSharePrice,
    currentPrice,
    upsidePct: computeUpsidePct(impliedSharePrice, currentPrice),
    marginOfSafetyPct: computeMarginOfSafetyPct(impliedSharePrice, currentPrice),
    enterpriseValue,
    equityValue,
    netCash,
    pvOfFcfs,
    terminalValue,
    terminalValuePV,
    terminalShareOfEvPct: enterpriseValue > 0 ? (terminalValuePV / enterpriseValue) * 100 : null,
    terminalShares,
    projections,
  };
}

/**
 * Computes a 5x5 sensitivity grid varying WACC across rows and either
 * terminal growth rate (perpetuity) or exit multiple (multiple) across columns.
 */
export function computeSensitivityMatrix(
  fundamentals: DeepDiveFundamentals,
  assumptions: DCFScenarioAssumptions,
): SensitivityMatrix {
  const rowWaccPcts = WACC_SENSITIVITY_DELTAS.map((delta) =>
    delta === 0
      ? Math.max(3, assumptions.waccPct)
      : Math.max(3, round2(assumptions.waccPct + delta)),
  );

  const colValues =
    assumptions.terminalMethod === 'perpetuity'
      ? TGR_SENSITIVITY_DELTAS.map((delta) =>
          delta === 0
            ? clamp(assumptions.terminalGrowthPct, 0, 6)
            : clamp(round2(assumptions.terminalGrowthPct + delta), 0, 6),
        )
      : MULTIPLE_SENSITIVITY_DELTAS.map((delta) =>
          delta === 0
            ? Math.max(4, assumptions.terminalMultiple)
            : Math.max(4, round2(assumptions.terminalMultiple + delta)),
        );

  const cells: SensitivityCell[][] = rowWaccPcts.map((waccPct) =>
    colValues.map((colVal) => {
      const cellAssumptions: DCFScenarioAssumptions =
        assumptions.terminalMethod === 'perpetuity'
          ? { ...assumptions, waccPct, terminalGrowthPct: colVal }
          : { ...assumptions, waccPct, terminalMultiple: colVal };

      const res = computeDCF(fundamentals, cellAssumptions);
      if (!res.valid) {
        return {
          waccPct,
          terminalValueParam: colVal,
          valid: false,
          impliedSharePrice: null,
          upsidePct: null,
        };
      }

      return {
        waccPct,
        terminalValueParam: colVal,
        valid: true,
        impliedSharePrice: res.impliedSharePrice,
        upsidePct: res.upsidePct,
      };
    }),
  );

  return {
    terminalMethod: assumptions.terminalMethod,
    rowWaccPcts,
    colValues,
    cells,
    baseRowIndex: 2,
    baseColIndex: 2,
  };
}

/**
 * Solves via 60-iteration binary search over revenueGrowthPct in [-30%, +80%]
 * for the growth rate implied by the current share price.
 */
export function computeReverseDCF(
  fundamentals: DeepDiveFundamentals,
  assumptions: DCFScenarioAssumptions,
): ReverseDCFResult {
  const currentPrice = isFiniteNumber(fundamentals.price) && fundamentals.price > 0
    ? fundamentals.price
    : 0;
  const historicalCagr3Y = fundamentals.anchors?.revenueCagr3Y ?? null;
  const historicalCagr5Y = fundamentals.anchors?.revenueCagr5Y ?? null;
  const historicalCagr10Y = fundamentals.anchors?.revenueCagr10Y ?? null;

  const baseMeta = {
    currentPrice,
    historicalCagr3Y,
    historicalCagr5Y,
    historicalCagr10Y,
  };

  if (currentPrice <= 0) {
    return {
      ...baseMeta,
      status: 'invalid',
      error: 'Current share price must be positive',
      impliedRevenueGrowthPct: null,
      impliedPriceAtMinGrowth: null,
      impliedPriceAtMaxGrowth: null,
      spreadVs5YCagrPct: null,
    };
  }

  const minRes = computeDCF(fundamentals, {
    ...assumptions,
    revenueGrowthPct: REVERSE_DCF_MIN_GROWTH,
  });
  const maxRes = computeDCF(fundamentals, {
    ...assumptions,
    revenueGrowthPct: REVERSE_DCF_MAX_GROWTH,
  });

  if (!minRes.valid || !maxRes.valid) {
    return {
      ...baseMeta,
      status: 'invalid',
      error: minRes.error ?? maxRes.error ?? 'Invalid DCF assumptions',
      impliedRevenueGrowthPct: null,
      impliedPriceAtMinGrowth: null,
      impliedPriceAtMaxGrowth: null,
      spreadVs5YCagrPct: null,
    };
  }

  if (maxRes.enterpriseValue <= minRes.enterpriseValue) {
    return {
      ...baseMeta,
      status: 'invalid',
      error:
        'Higher revenue growth does not increase enterprise value under current margin or terminal assumptions',
      impliedRevenueGrowthPct: null,
      impliedPriceAtMinGrowth: null,
      impliedPriceAtMaxGrowth: null,
      spreadVs5YCagrPct: null,
    };
  }

  const impliedPriceAtMinGrowth = minRes.impliedSharePrice;
  const impliedPriceAtMaxGrowth = maxRes.impliedSharePrice;

  if (currentPrice < impliedPriceAtMinGrowth) {
    return {
      ...baseMeta,
      status: 'below_min',
      impliedRevenueGrowthPct: null,
      impliedPriceAtMinGrowth,
      impliedPriceAtMaxGrowth,
      spreadVs5YCagrPct: null,
    };
  }

  if (currentPrice > impliedPriceAtMaxGrowth) {
    return {
      ...baseMeta,
      status: 'above_max',
      impliedRevenueGrowthPct: null,
      impliedPriceAtMinGrowth,
      impliedPriceAtMaxGrowth,
      spreadVs5YCagrPct: null,
    };
  }

  let lo = REVERSE_DCF_MIN_GROWTH;
  let hi = REVERSE_DCF_MAX_GROWTH;

  for (let i = 0; i < REVERSE_DCF_ITERATIONS; i += 1) {
    const mid = (lo + hi) / 2;
    const midRes = computeDCF(fundamentals, {
      ...assumptions,
      revenueGrowthPct: mid,
    });
    if (!midRes.valid) {
      return {
        ...baseMeta,
        status: 'invalid',
        error: midRes.error ?? 'Invalid DCF assumptions',
        impliedRevenueGrowthPct: null,
        impliedPriceAtMinGrowth,
        impliedPriceAtMaxGrowth,
        spreadVs5YCagrPct: null,
      };
    }

    if (midRes.impliedSharePrice < currentPrice) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const solvedGrowth = (lo + hi) / 2;
  const spreadVs5YCagrPct = isFiniteNumber(historicalCagr5Y)
    ? solvedGrowth - historicalCagr5Y
    : null;

  return {
    ...baseMeta,
    status: 'solved',
    impliedRevenueGrowthPct: solvedGrowth,
    impliedPriceAtMinGrowth,
    impliedPriceAtMaxGrowth,
    spreadVs5YCagrPct,
  };
}

function extractLatestFiniteMetric(
  annuals: AnnualFinancials[],
  getter: (row: AnnualFinancials) => number | null,
): number | null {
  const sorted = [...annuals].sort((a, b) => a.fiscalYear - b.fiscalYear);
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const val = getter(sorted[i]);
    if (isFiniteNumber(val)) {
      return val;
    }
  }
  return null;
}

function computeCurrentMultiple(
  fundamentals: DeepDiveFundamentals,
  multipleType: ExitMultipleType,
  baseRevenue: number,
  baseBookValue: number | null,
  netCash: number,
): number | null {
  const marketCap = fundamentals.marketCap;
  if (!isFiniteNumber(marketCap) || marketCap <= 0) {
    return null;
  }

  let multiple: number | null = null;
  switch (multipleType) {
    case 'ps':
      multiple = baseRevenue > 0 ? marketCap / baseRevenue : null;
      break;
    case 'pb':
      multiple = baseBookValue !== null && baseBookValue > 0 ? marketCap / baseBookValue : null;
      break;
    case 'pe': {
      const latestNetIncome = extractLatestFiniteMetric(fundamentals.annuals, (r) => r.netIncome);
      multiple = latestNetIncome !== null && latestNetIncome > 0 ? marketCap / latestNetIncome : null;
      break;
    }
    case 'ev-fcf': {
      const latestFcf = extractLatestFiniteMetric(fundamentals.annuals, (r) => r.freeCashFlow);
      const ev = marketCap - netCash;
      multiple = ev > 0 && latestFcf !== null && latestFcf > 0 ? ev / latestFcf : null;
      break;
    }
  }

  return multiple !== null && isFiniteNumber(multiple) ? multiple : null;
}

function buildExitProjection(
  futureMetricPerShare: number,
  futureEnterpriseValue: number | null,
  futureEquityValue: number,
  futureSharePrice: number,
  currentPrice: number,
  horizonYears: number,
  discountRatePct: number,
): ExitMultipleProjection {
  const safePrice = Math.max(0, futureSharePrice);
  const discountFactor = Math.pow(1 + discountRatePct / 100, horizonYears);
  const presentFairValue = Math.max(0, safePrice / discountFactor);
  const presentUpsidePct = computeUpsidePct(presentFairValue, currentPrice);
  const marginOfSafetyPct = computeMarginOfSafetyPct(presentFairValue, currentPrice);
  const totalReturnPct = computeUpsidePct(safePrice, currentPrice);
  let annualizedIrrPct: number | null = null;

  if (currentPrice > 0 && horizonYears > 0) {
    annualizedIrrPct =
      safePrice <= 0
        ? -100
        : (Math.pow(safePrice / currentPrice, 1 / horizonYears) - 1) * 100;
  }

  return {
    futureMetricPerShare,
    futureEnterpriseValue,
    futureEquityValue: Math.max(0, futureEquityValue),
    futureSharePrice: safePrice,
    presentFairValue,
    presentUpsidePct,
    marginOfSafetyPct,
    totalReturnPct,
    annualizedIrrPct,
  };
}

function buildInvalidExitResult(
  multipleType: ExitMultipleType,
  horizonYears: 5 | 10,
  discountRatePct: number,
  currentPrice: number,
  baseRevenue: number,
  baseBookValue: number | null,
  netCash: number,
  currentMultiple: number | null,
  error: string,
): ExitMultiplesResult {
  const emptyProjection: ExitMultipleProjection = {
    futureMetricPerShare: 0,
    futureEnterpriseValue: null,
    futureEquityValue: 0,
    futureSharePrice: 0,
    presentFairValue: 0,
    presentUpsidePct: null,
    marginOfSafetyPct: null,
    totalReturnPct: null,
    annualizedIrrPct: null,
  };
  return {
    valid: false,
    error,
    multipleType,
    horizonYears,
    discountRatePct: isFiniteNumber(discountRatePct) ? discountRatePct : 10,
    currentPrice,
    baseRevenue,
    baseBookValue,
    projectedRevenue: 0,
    projectedFcf: 0,
    projectedNetIncome: 0,
    projectedBookValue: 0,
    projectedShares: 0,
    netCash,
    currentMultiple,
    selected: emptyProjection,
  };
}

/**
 * Projects Year N fundamentals for the selected exit multiple (EV/FCF, P/E, P/S, or P/B),
 * computing implied future share price, discounted present fair value, upside, margin of safety,
 * total return %, and annualized IRR.
 */
export function computeExitMultiples(
  fundamentals: DeepDiveFundamentals,
  assumptions: ExitMultiplesAssumptions,
): ExitMultiplesResult {
  const { baseRevenue, dilutedShares, netCash, currentPrice } = extractBaseInputs(fundamentals);
  const { latestBookValue: baseBookValue } = computeHistoricalBookValueCagr(fundamentals.annuals);

  const multipleType: ExitMultipleType = isExitMultipleType(assumptions.multipleType)
    ? assumptions.multipleType
    : 'ev-fcf';
  const horizonYears = assumptions.horizonYears;
  const revenueGrowthPct = assumptions.revenueGrowthPct;
  const targetFcfMarginPct = assumptions.targetFcfMarginPct;
  const targetNetMarginPct = assumptions.targetNetMarginPct;
  const targetEvFcfMultiple = assumptions.targetEvFcfMultiple;
  const targetPeMultiple = assumptions.targetPeMultiple;
  const shareChangePct = assumptions.shareChangePct;

  const discountRatePct =
    assumptions.discountRatePct == null ? 10 : assumptions.discountRatePct;
  const bookValueGrowthPct =
    assumptions.bookValueGrowthPct == null ? 8 : assumptions.bookValueGrowthPct;
  const targetPsMultiple =
    assumptions.targetPsMultiple == null ? 5 : assumptions.targetPsMultiple;
  const targetPbMultiple =
    assumptions.targetPbMultiple == null ? 2 : assumptions.targetPbMultiple;

  const currentMultiple = computeCurrentMultiple(
    fundamentals,
    multipleType,
    baseRevenue,
    baseBookValue,
    netCash,
  );

  const fail = (error: string): ExitMultiplesResult =>
    buildInvalidExitResult(
      multipleType,
      horizonYears,
      discountRatePct,
      currentPrice,
      baseRevenue,
      baseBookValue,
      netCash,
      currentMultiple,
      error,
    );

  // Common validation across all 4 multiples
  if (!isFiniteNumber(dilutedShares) || dilutedShares <= 0) {
    return fail('Diluted shares must be positive');
  }
  if (!isFiniteNumber(horizonYears) || horizonYears <= 0) {
    return fail('Horizon years must be positive');
  }
  if (!isFiniteNumber(shareChangePct) || shareChangePct <= -100) {
    return fail('Share change rate must be a finite number greater than -100%');
  }
  if (!isFiniteNumber(discountRatePct) || discountRatePct <= -100) {
    return fail('Discount rate must be a finite number greater than -100%');
  }

  const projectedShares = dilutedShares * Math.pow(1 + shareChangePct / 100, horizonYears);
  if (!isFiniteNumber(projectedShares) || projectedShares <= 0) {
    return fail('Projected share count must be positive');
  }

  const discountFactor = Math.pow(1 + discountRatePct / 100, horizonYears);
  if (!isFiniteNumber(discountFactor) || discountFactor <= 0) {
    return fail('Discount factor must be positive');
  }

  // Scoped validation for the selected multiple
  if (multipleType === 'pb') {
    if (baseBookValue === null || !isFiniteNumber(baseBookValue) || baseBookValue <= 0) {
      return fail('Latest book value (total assets minus total liabilities) must be positive for P/B');
    }
    if (!isFiniteNumber(bookValueGrowthPct) || bookValueGrowthPct <= -100) {
      return fail('Book value growth rate must be a finite number greater than -100%');
    }
    if (!isFiniteNumber(targetPbMultiple) || targetPbMultiple < 0) {
      return fail('Target P/B multiple must be a non-negative finite number');
    }
  } else {
    if (!isFiniteNumber(baseRevenue) || baseRevenue <= 0) {
      return fail('Latest revenue must be positive');
    }
    if (!isFiniteNumber(revenueGrowthPct) || revenueGrowthPct <= -100) {
      return fail('Revenue growth rate must be a finite number greater than -100%');
    }
    if (multipleType === 'ev-fcf') {
      if (!isFiniteNumber(targetFcfMarginPct)) {
        return fail('Target FCF margin must be a finite number');
      }
      if (!isFiniteNumber(targetEvFcfMultiple) || targetEvFcfMultiple < 0) {
        return fail('Target EV/FCF multiple must be a non-negative finite number');
      }
    } else if (multipleType === 'pe') {
      if (!isFiniteNumber(targetNetMarginPct)) {
        return fail('Target net margin must be a finite number');
      }
      if (!isFiniteNumber(targetPeMultiple) || targetPeMultiple < 0) {
        return fail('Target P/E multiple must be a non-negative finite number');
      }
    } else if (multipleType === 'ps') {
      if (!isFiniteNumber(targetPsMultiple) || targetPsMultiple < 0) {
        return fail('Target P/S multiple must be a non-negative finite number');
      }
    }
  }

  // Compute projected fundamentals safely (non-active metrics default to 0 if unavailable)
  const rawProjectedRevenue =
    isFiniteNumber(baseRevenue) &&
    baseRevenue > 0 &&
    isFiniteNumber(revenueGrowthPct) &&
    revenueGrowthPct > -100
      ? baseRevenue * Math.pow(1 + revenueGrowthPct / 100, horizonYears)
      : 0;
  const projectedRevenue = isFiniteNumber(rawProjectedRevenue) ? rawProjectedRevenue : 0;

  const rawProjectedFcf =
    projectedRevenue > 0 && isFiniteNumber(targetFcfMarginPct)
      ? projectedRevenue * (targetFcfMarginPct / 100)
      : 0;
  const projectedFcf = isFiniteNumber(rawProjectedFcf) ? rawProjectedFcf : 0;

  const rawProjectedNetIncome =
    projectedRevenue > 0 && isFiniteNumber(targetNetMarginPct)
      ? projectedRevenue * (targetNetMarginPct / 100)
      : 0;
  const projectedNetIncome = isFiniteNumber(rawProjectedNetIncome) ? rawProjectedNetIncome : 0;

  const rawProjectedBookValue =
    baseBookValue !== null &&
    baseBookValue > 0 &&
    isFiniteNumber(bookValueGrowthPct) &&
    bookValueGrowthPct > -100
      ? baseBookValue * Math.pow(1 + bookValueGrowthPct / 100, horizonYears)
      : 0;
  const projectedBookValue = isFiniteNumber(rawProjectedBookValue) ? rawProjectedBookValue : 0;

  // Verify the active projected base metric didn't overflow to Infinity
  if (multipleType === 'pb' && !isFiniteNumber(rawProjectedBookValue)) {
    return fail('Exit multiple calculation produced non-finite output');
  }
  if (multipleType !== 'pb' && !isFiniteNumber(rawProjectedRevenue)) {
    return fail('Exit multiple calculation produced non-finite output');
  }

  let futureMetricPerShare: number;
  let futureEnterpriseValue: number | null = null;
  let futureEquityValue: number;

  switch (multipleType) {
    case 'ev-fcf': {
      futureEnterpriseValue = projectedFcf * targetEvFcfMultiple;
      futureEquityValue = Math.max(0, futureEnterpriseValue + netCash);
      futureMetricPerShare = projectedFcf / projectedShares;
      break;
    }
    case 'pe': {
      futureEquityValue = Math.max(0, projectedNetIncome * targetPeMultiple);
      futureMetricPerShare = projectedNetIncome / projectedShares;
      break;
    }
    case 'ps': {
      futureEquityValue = Math.max(0, projectedRevenue * targetPsMultiple);
      futureMetricPerShare = projectedRevenue / projectedShares;
      break;
    }
    case 'pb': {
      futureEquityValue = Math.max(0, projectedBookValue * targetPbMultiple);
      futureMetricPerShare = projectedBookValue / projectedShares;
      break;
    }
  }

  const futureSharePrice = Math.max(0, futureEquityValue / projectedShares);
  const selected = buildExitProjection(
    futureMetricPerShare,
    futureEnterpriseValue,
    futureEquityValue,
    futureSharePrice,
    currentPrice,
    horizonYears,
    discountRatePct,
  );

  if (
    !isFiniteNumber(selected.futureMetricPerShare) ||
    !isFiniteNumber(selected.futureEquityValue) ||
    !isFiniteNumber(selected.futureSharePrice) ||
    !isFiniteNumber(selected.presentFairValue) ||
    (selected.futureEnterpriseValue !== null && !isFiniteNumber(selected.futureEnterpriseValue))
  ) {
    return fail('Exit multiple calculation produced non-finite output');
  }

  return {
    valid: true,
    multipleType,
    horizonYears,
    discountRatePct,
    currentPrice,
    baseRevenue,
    baseBookValue,
    projectedRevenue,
    projectedFcf,
    projectedNetIncome,
    projectedBookValue,
    projectedShares,
    netCash,
    currentMultiple,
    selected,
  };
}
