import type {
  DCFScenarioAssumptions,
  DeepDiveFundamentals,
  ExitMultiplesAssumptions,
  ScenarioKey,
  TerminalMethod,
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
  totalReturnPct: number | null;
  annualizedIrrPct: number | null;
}

export interface ExitMultiplesResult {
  valid: boolean;
  error?: string;
  horizonYears: 5 | 10;
  currentPrice: number;
  baseRevenue: number;
  projectedRevenue: number;
  projectedFcf: number;
  projectedNetIncome: number;
  projectedShares: number;
  netCash: number;
  evFcf: ExitMultipleProjection;
  pe: ExitMultipleProjection;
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
 * Seeds Bear, Base, Bull DCF scenarios and Exit Multiples assumptions from company history.
 */
export function buildDefaultValuation(fundamentals: DeepDiveFundamentals): {
  scenarios: Record<ScenarioKey, DCFScenarioAssumptions>;
  exitMultiples: ExitMultiplesAssumptions;
} {
  const anchors = fundamentals.anchors;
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

  const exitMultiples: ExitMultiplesAssumptions = {
    horizonYears: 5,
    revenueGrowthPct: base.revenueGrowthPct,
    targetFcfMarginPct: base.targetFcfMarginPct,
    targetNetMarginPct: clamp(round1(rawNetMargin), 2, 55),
    targetEvFcfMultiple: 20,
    targetPeMultiple: 22,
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

function buildExitProjection(
  futureMetricPerShare: number,
  futureEnterpriseValue: number | null,
  futureEquityValue: number,
  futureSharePrice: number,
  currentPrice: number,
  horizonYears: number,
): ExitMultipleProjection {
  const safePrice = Math.max(0, futureSharePrice);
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
    totalReturnPct,
    annualizedIrrPct,
  };
}

function buildInvalidExitResult(
  horizonYears: 5 | 10,
  currentPrice: number,
  netCash: number,
  error: string,
): ExitMultiplesResult {
  const emptyProjection: ExitMultipleProjection = {
    futureMetricPerShare: 0,
    futureEnterpriseValue: null,
    futureEquityValue: 0,
    futureSharePrice: 0,
    totalReturnPct: null,
    annualizedIrrPct: null,
  };
  return {
    valid: false,
    error,
    horizonYears,
    currentPrice,
    baseRevenue: 0,
    projectedRevenue: 0,
    projectedFcf: 0,
    projectedNetIncome: 0,
    projectedShares: 0,
    netCash,
    evFcf: emptyProjection,
    pe: emptyProjection,
  };
}

/**
 * Projects Year N revenue, FCF, Net Income, and share count to compute implied future
 * share prices, total return %, and annualized IRR under EV/FCF and P/E exit multiples.
 */
export function computeExitMultiples(
  fundamentals: DeepDiveFundamentals,
  assumptions: ExitMultiplesAssumptions,
): ExitMultiplesResult {
  const { baseRevenue, dilutedShares, netCash, currentPrice } = extractBaseInputs(fundamentals);
  const {
    horizonYears,
    revenueGrowthPct,
    targetFcfMarginPct,
    targetNetMarginPct,
    targetEvFcfMultiple,
    targetPeMultiple,
    shareChangePct,
  } = assumptions;

  if (!isFiniteNumber(baseRevenue) || baseRevenue <= 0) {
    return buildInvalidExitResult(horizonYears, currentPrice, netCash, 'Latest revenue must be positive');
  }
  if (!isFiniteNumber(dilutedShares) || dilutedShares <= 0) {
    return buildInvalidExitResult(horizonYears, currentPrice, netCash, 'Diluted shares must be positive');
  }
  if (
    !isFiniteNumber(horizonYears) ||
    horizonYears <= 0 ||
    !isFiniteNumber(revenueGrowthPct) ||
    !isFiniteNumber(targetFcfMarginPct) ||
    !isFiniteNumber(targetNetMarginPct) ||
    !isFiniteNumber(targetEvFcfMultiple) ||
    !isFiniteNumber(targetPeMultiple) ||
    !isFiniteNumber(shareChangePct)
  ) {
    return buildInvalidExitResult(
      horizonYears,
      currentPrice,
      netCash,
      'All exit multiple assumptions must be finite numbers',
    );
  }
  if (revenueGrowthPct <= -100 || shareChangePct <= -100) {
    return buildInvalidExitResult(
      horizonYears,
      currentPrice,
      netCash,
      'Growth and share change rates must be greater than -100%',
    );
  }

  const projectedRevenue = baseRevenue * Math.pow(1 + revenueGrowthPct / 100, horizonYears);
  const projectedFcf = projectedRevenue * (targetFcfMarginPct / 100);
  const projectedNetIncome = projectedRevenue * (targetNetMarginPct / 100);
  const projectedShares = dilutedShares * Math.pow(1 + shareChangePct / 100, horizonYears);

  if (!isFiniteNumber(projectedShares) || projectedShares <= 0) {
    return buildInvalidExitResult(
      horizonYears,
      currentPrice,
      netCash,
      'Projected share count must be positive',
    );
  }

  const futureEv = projectedFcf * targetEvFcfMultiple;
  const evFcfEquity = Math.max(0, futureEv + netCash);
  const evFcfPrice = Math.max(0, evFcfEquity / projectedShares);
  const fcfPerShare = projectedFcf / projectedShares;

  const eps = projectedNetIncome / projectedShares;
  const peEquity = Math.max(0, projectedNetIncome * targetPeMultiple);
  const pePrice = Math.max(0, eps * targetPeMultiple);

  if (
    !isFiniteNumber(projectedRevenue) ||
    !isFiniteNumber(futureEv) ||
    !isFiniteNumber(evFcfPrice) ||
    !isFiniteNumber(pePrice)
  ) {
    return buildInvalidExitResult(
      horizonYears,
      currentPrice,
      netCash,
      'Exit multiple calculation produced non-finite output',
    );
  }

  return {
    valid: true,
    horizonYears,
    currentPrice,
    baseRevenue,
    projectedRevenue,
    projectedFcf,
    projectedNetIncome,
    projectedShares,
    netCash,
    evFcf: buildExitProjection(
      fcfPerShare,
      futureEv,
      evFcfEquity,
      evFcfPrice,
      currentPrice,
      horizonYears,
    ),
    pe: buildExitProjection(
      eps,
      null,
      peEquity,
      pePrice,
      currentPrice,
      horizonYears,
    ),
  };
}
