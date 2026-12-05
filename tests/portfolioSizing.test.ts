import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG,
  gradeToConvictionMultiplier,
  upsideToValuationMultiplier,
  computeBetaDivisor,
  getLatestScorecardByTicker,
  computePortfolioSizingPlan,
  type PortfolioSizingInput,
} from '../src/lib/portfolioSizing.ts';
import type {
  DCFScenarioAssumptions,
  EarningsScorecard,
  ExitMultiplesAssumptions,
  Holding,
  LetterGrade,
  PortfolioManagementConfig,
  SavedValuation,
  StockData,
} from '../src/types.ts';

function assertClose(actual: number | null, expected: number, eps = 1e-6, msg?: string) {
  assert.notEqual(actual, null, msg ?? `expected ${expected}, got null`);
  assert.ok(
    Math.abs((actual as number) - expected) <= eps,
    msg ?? `expected ${actual} to be within ${eps} of ${expected}`,
  );
}

const DUMMY_SCENARIO: DCFScenarioAssumptions = {
  horizonYears: 10,
  revenueGrowthPct: 10,
  targetFcfMarginPct: 20,
  waccPct: 9,
  terminalMethod: 'perpetuity',
  terminalGrowthPct: 3,
  terminalMultiple: 18,
  shareChangePct: 0,
  sbcAdjust: false,
};

const DUMMY_EXIT: ExitMultiplesAssumptions = {
  horizonYears: 5,
  revenueGrowthPct: 10,
  targetFcfMarginPct: 20,
  targetNetMarginPct: 18,
  targetEvFcfMultiple: 20,
  targetPeMultiple: 22,
  shareChangePct: 0,
};

function makeStock(ticker: string, price: number, beta: number | null = 1.0): StockData {
  return {
    ticker,
    price,
    change: 0,
    changePercent: 0,
    sector: 'Technology',
    history: [],
    beta,
  };
}

function makeValuation(
  ticker: string,
  baseFairValue: number | null,
  opts?: {
    id?: string;
    modelType?: SavedValuation['modelType'];
    exitMultipleType?: SavedValuation['exitMultipleType'];
    bearFairValue?: number | null;
    bullFairValue?: number | null;
    priceAtSave?: number | null;
    updatedAt?: string;
  },
): SavedValuation {
  return {
    id: opts?.id,
    ticker,
    modelType: opts?.modelType,
    exitMultipleType: opts?.exitMultipleType,
    scenarios: {
      bear: DUMMY_SCENARIO,
      base: DUMMY_SCENARIO,
      bull: DUMMY_SCENARIO,
    },
    exitMultiples: DUMMY_EXIT,
    baseFairValue,
    bearFairValue: opts?.bearFairValue,
    bullFairValue: opts?.bullFairValue,
    priceAtSave: opts?.priceAtSave ?? 100,
    updatedAt: opts?.updatedAt ?? '2026-12-01T00:00:00.000Z',
  };
}

function makeScorecard(
  ticker: string,
  overallGrade: LetterGrade,
  opts?: {
    id?: string;
    quarter?: string;
    verdict?: EarningsScorecard['verdict'];
    updatedAt?: string;
  },
): EarningsScorecard {
  return {
    id: opts?.id ?? `${ticker}-${opts?.quarter ?? '2026-Q1'}`,
    ticker,
    quarter: opts?.quarter ?? '2026-Q1',
    storyScores: [],
    overallGrade,
    overallGradeManual: true,
    verdict: opts?.verdict ?? 'hold',
    summary: '',
    createdAt: opts?.updatedAt ?? '2026-11-01T00:00:00.000Z',
    updatedAt: opts?.updatedAt ?? '2026-11-01T00:00:00.000Z',
  };
}

function makeConfig(
  overrides: Partial<Omit<PortfolioManagementConfig, 'updatedAt'>> = {},
): Omit<PortfolioManagementConfig, 'updatedAt'> {
  return {
    ...DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG,
    ...overrides,
  };
}

test('gradeToConvictionMultiplier, upsideToValuationMultiplier, and computeBetaDivisor match exact spec curves', () => {
  const expectedGrades: Record<LetterGrade, number> = {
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

  for (const [grade, expected] of Object.entries(expectedGrades) as [LetterGrade, number][]) {
    assert.equal(gradeToConvictionMultiplier(grade), expected, `grade ${grade}`);
  }
  // Runtime guards for malformed grades
  assert.equal(gradeToConvictionMultiplier('invalid' as LetterGrade), 0);
  assert.equal(gradeToConvictionMultiplier('toString' as LetterGrade), 0);
  assert.equal(gradeToConvictionMultiplier(undefined as unknown as LetterGrade), 0);

  // Valuation multiplier piecewise curve
  assert.equal(upsideToValuationMultiplier(-50), 0);
  assert.equal(upsideToValuationMultiplier(-20), 0);
  assertClose(upsideToValuationMultiplier(-10), 0.2);
  assertClose(upsideToValuationMultiplier(0), 0.4);
  assertClose(upsideToValuationMultiplier(30), 0.9);
  assertClose(upsideToValuationMultiplier(60), 1.4);
  assert.equal(upsideToValuationMultiplier(150), 1.4);
  assert.equal(upsideToValuationMultiplier(Number.NaN), 0);
  assert.equal(upsideToValuationMultiplier(Number.POSITIVE_INFINITY), 0);
  assert.equal(upsideToValuationMultiplier(Number.NEGATIVE_INFINITY), 0);

  // Beta divisor clamping [0.7, 2.0] when enabled; 1.0 when disabled or invalid
  assert.equal(computeBetaDivisor(1.6, false), 1.0);
  assert.equal(computeBetaDivisor(0.3, false), 1.0);
  assert.equal(computeBetaDivisor(0.3, true), 0.7);
  assert.equal(computeBetaDivisor(0.7, true), 0.7);
  assert.equal(computeBetaDivisor(1.25, true), 1.25);
  assert.equal(computeBetaDivisor(2.0, true), 2.0);
  assert.equal(computeBetaDivisor(3.1, true), 2.0);
  assert.equal(computeBetaDivisor(0, true), 1.0);
  assert.equal(computeBetaDivisor(-1.2, true), 1.0);
  assert.equal(computeBetaDivisor(null, true), 1.0);
  assert.equal(computeBetaDivisor(undefined, true), 1.0);
  assert.equal(computeBetaDivisor(Number.NaN, true), 1.0);
});

test('getLatestScorecardByTicker picks latest quarter and breaks same-quarter ties by updatedAt', () => {
  const scorecards: EarningsScorecard[] = [
    makeScorecard('aapl', 'B', { id: '1', quarter: '2025-Q4', updatedAt: '2026-01-10T00:00:00Z' }),
    makeScorecard('AAPL', 'A-', { id: '2', quarter: '2026-Q2', updatedAt: '2026-05-01T00:00:00Z' }),
    makeScorecard('AAPL', 'A', { id: '3', quarter: '2026-Q2', updatedAt: '2026-05-05T00:00:00Z' }),
    makeScorecard('MSFT', 'B+', { id: '4', quarter: '2026-Q1', updatedAt: '2026-03-01T00:00:00Z' }),
  ];

  const latest = getLatestScorecardByTicker(scorecards);
  assert.equal(latest.AAPL?.id, '3');
  assert.equal(latest.AAPL?.overallGrade, 'A');
  assert.equal(latest.MSFT?.id, '4');
});

test('computePortfolioSizingPlan handles anchor, sell, needs-inputs, Conviction x Upside sizing, and beta damping', () => {
  // Total portfolio = 20k (ANCH) + 10k (SELL) + 10k (MISS) + 25k (ACT1) + 25k (ACT2) + 10k cash = $100,000
  const holdings: Holding[] = [
    { ticker: 'ANCH', shares: 200, averagePrice: 90 },
    { ticker: 'SELL', shares: 100, averagePrice: 110 },
    { ticker: 'MISS', shares: 100, averagePrice: 100 },
    { ticker: 'ACT1', shares: 250, averagePrice: 100 },
    { ticker: 'ACT2', shares: 250, averagePrice: 100 },
  ];
  const stockPrices: Record<string, StockData> = {
    ANCH: makeStock('ANCH', 100, 1.0),
    SELL: makeStock('SELL', 100, 1.1),
    MISS: makeStock('MISS', 100, 1.0),
    ACT1: makeStock('ACT1', 100, 1.8), // higher beta
    ACT2: makeStock('ACT2', 100, 0.9), // lower beta
  };
  // ACT1: A+ (1.00) and +60% upside (1.40) -> score = 1.40
  // ACT2: B  (0.68) and +30% upside (0.90) -> score = 0.612
  const valuations: Record<string, SavedValuation> = {
    ANCH: makeValuation('ANCH', 120),
    SELL: makeValuation('SELL', 80),
    ACT1: makeValuation('ACT1', 160),
    ACT2: makeValuation('ACT2', 130),
  };
  const scorecards: EarningsScorecard[] = [
    makeScorecard('ACT1', 'A+'),
    makeScorecard('ACT2', 'B'),
    makeScorecard('MISS', 'A'), // missing valuation!
  ];

  // lockedValue = 20k (ANCH) + 10k (MISS) = 30k
  // targetCash = 10% of 100k = 10k
  // allocatablePool = 100k - 30k - 10k = 60k (60% of portfolio)
  // maxPositionPct = 50 so neither active stock caps
  const baseInput: PortfolioSizingInput = {
    holdings,
    stockPrices,
    cashBalance: 10_000,
    valuations,
    scorecards,
    config: makeConfig({
      modes: { ANCH: 'anchor', SELL: 'sell' },
      maxPositionPct: 50,
      targetCashPct: 10,
      driftThresholdPct: 1.5,
      useBetaDamping: false,
    }),
  };

  const plan = computePortfolioSizingPlan(baseInput);

  // Verify deterministic ordering: Anchors -> Active eligible (desc targetWeight) -> Active needs-inputs -> Sells
  assert.deepEqual(
    plan.rows.map((r) => r.ticker),
    ['ANCH', 'ACT1', 'ACT2', 'MISS', 'SELL'],
  );

  const byTicker = Object.fromEntries(plan.rows.map((r) => [r.ticker, r]));

  // Anchor untouched
  assert.equal(byTicker.ANCH.action, 'anchor');
  assertClose(byTicker.ANCH.targetDollars, 20_000);
  assertClose(byTicker.ANCH.deltaDollars, 0);
  assertClose(byTicker.ANCH.deltaShares, 0);

  // Sell liquidated to 0
  assert.equal(byTicker.SELL.action, 'sell');
  assertClose(byTicker.SELL.targetDollars, 0);
  assertClose(byTicker.SELL.targetWeightPct, 0);
  assertClose(byTicker.SELL.deltaDollars, -10_000);
  assertClose(byTicker.SELL.deltaShares, -100);

  // Needs-inputs held untouched
  assert.equal(byTicker.MISS.action, 'needs-inputs');
  assert.equal(byTicker.MISS.missingValuation, true);
  assert.equal(byTicker.MISS.missingScorecard, false);
  assertClose(byTicker.MISS.targetDollars, 10_000);
  assertClose(byTicker.MISS.deltaDollars, 0);

  // Eligible active proportional sizing: 1.40 / (1.40 + 0.612) * 60% and 0.612 / (1.40 + 0.612) * 60%
  const expectedAct1Weight = (1.4 / (1.4 + 0.612)) * 60;
  const expectedAct2Weight = (0.612 / (1.4 + 0.612)) * 60;
  assertClose(byTicker.ACT1.score, 1.4);
  assertClose(byTicker.ACT2.score, 0.612);
  assertClose(byTicker.ACT1.targetWeightPct, expectedAct1Weight, 1e-5);
  assertClose(byTicker.ACT2.targetWeightPct, expectedAct2Weight, 1e-5);
  assert.equal(byTicker.ACT1.action, 'buy');
  assert.equal(byTicker.ACT2.action, 'trim');
  assertClose(byTicker.ACT1.deltaShares, (byTicker.ACT1.targetDollars - 25_000) / 100, 1e-5);

  // Summary metrics
  assertClose(plan.summary.totalPortfolioValue, 100_000);
  assertClose(plan.summary.currentCashDollars, 10_000);
  assertClose(plan.summary.currentCashPct, 10);
  assertClose(plan.summary.anchoredDollars, 20_000);
  assertClose(plan.summary.anchoredPct, 20);
  assertClose(plan.summary.incompleteHeldDollars, 10_000);
  assertClose(plan.summary.sellProceedsDollars, 10_000);
  assertClose(plan.summary.deployablePoolDollars, 20_000); // 10k cash + 10k sells
  assertClose(plan.summary.targetCashDollars, 10_000);
  assertClose(plan.summary.unallocatedCashDollars, 0);
  assertClose(plan.summary.projectedCashDollars, 10_000);
  assertClose(plan.summary.projectedCashPct, 10);
  assert.equal(plan.summary.poolConstrained, false);
  assert.equal(plan.summary.needsInputsCount, 1);

  // Weighted upside across rows with finite upside & targetDollars > 0: ANCH (+20% on 20k), ACT1 (+60% on target1), ACT2 (+30% on target2)
  const expectedWeightedUpside =
    (20 * 20_000 + 60 * byTicker.ACT1.targetDollars + 30 * byTicker.ACT2.targetDollars) /
    (20_000 + byTicker.ACT1.targetDollars + byTicker.ACT2.targetDollars);
  assertClose(plan.summary.weightedUpsidePct, expectedWeightedUpside, 1e-5);

  // Beta damping reduces higher-beta ACT1 (1.8) and boosts lower-beta ACT2 (0.9)
  const dampedPlan = computePortfolioSizingPlan({
    ...baseInput,
    config: { ...baseInput.config, useBetaDamping: true },
  });
  const dampedByTicker = Object.fromEntries(dampedPlan.rows.map((r) => [r.ticker, r]));
  assertClose(dampedByTicker.ACT1.betaDivisor, 1.8);
  assertClose(dampedByTicker.ACT2.betaDivisor, 0.9);
  assertClose(dampedByTicker.ACT1.score, 1.4 / 1.8);
  assertClose(dampedByTicker.ACT2.score, 0.612 / 0.9);
  assert.ok(dampedByTicker.ACT1.targetWeightPct < byTicker.ACT1.targetWeightPct);
  assert.ok(dampedByTicker.ACT2.targetWeightPct > byTicker.ACT2.targetWeightPct);
});

test('iterative water-filling caps high-scoring stocks, redistributes excess, and rolls overflow or zero-score weight to unallocated cash', () => {
  // Case A: 1 dominant stock exceeds maxPositionPct (25%), excess redistributes to remaining 2 uncapped stocks
  // Total = $100,000 (all active, 0% target cash -> poolWeightPct = 100%)
  const holdingsA: Holding[] = [
    { ticker: 'BIG', shares: 300, averagePrice: 100 },
    { ticker: 'MID', shares: 300, averagePrice: 100 },
    { ticker: 'SML', shares: 400, averagePrice: 100 },
  ];
  const stockPricesA: Record<string, StockData> = {
    BIG: makeStock('BIG', 100),
    MID: makeStock('MID', 100),
    SML: makeStock('SML', 100),
  };
  // BIG: A+ (1.0) * +60% (1.4) = 1.40
  // MID: B  (0.68) * 0%  (0.4) = 0.272
  // SML: C  (0.38) * 0%  (0.4) = 0.152
  // Uncapped pass 1: BIG ~76.8% (> 50% cap) -> cap BIG at 50%, remaining 50% split 0.272 : 0.152 = 32.075% and 17.925% (both <= 50%)
  const planA = computePortfolioSizingPlan({
    holdings: holdingsA,
    stockPrices: stockPricesA,
    cashBalance: 0,
    valuations: {
      BIG: makeValuation('BIG', 160),
      MID: makeValuation('MID', 100),
      SML: makeValuation('SML', 100),
    },
    scorecards: [
      makeScorecard('BIG', 'A+'),
      makeScorecard('MID', 'B'),
      makeScorecard('SML', 'C'),
    ],
    config: makeConfig({ maxPositionPct: 50, targetCashPct: 0 }),
  });

  const rowsA = Object.fromEntries(planA.rows.map((r) => [r.ticker, r]));
  assert.equal(rowsA.BIG.wasCapped, true);
  assertClose(rowsA.BIG.targetWeightPct, 50);
  assert.equal(rowsA.MID.wasCapped, false);
  assert.equal(rowsA.SML.wasCapped, false);
  assertClose(rowsA.MID.targetWeightPct, (0.272 / (0.272 + 0.152)) * 50, 1e-5);
  assertClose(rowsA.SML.targetWeightPct, (0.152 / (0.272 + 0.152)) * 50, 1e-5);
  assertClose(planA.summary.unallocatedCashDollars, 0);
  assertClose(planA.summary.projectedCashDollars, 0);

  // Case A2: Multi-pass water-filling cascade (BIG caps in pass 1 -> excess pushes MID over 40% cap in pass 2 -> SML gets remaining 20%)
  const planA2 = computePortfolioSizingPlan({
    holdings: holdingsA,
    stockPrices: stockPricesA,
    cashBalance: 0,
    valuations: {
      BIG: makeValuation('BIG', 160), // score 1.40
      MID: makeValuation('MID', 160), // B (0.68) * 1.40 = 0.952
      SML: makeValuation('SML', 100), // C (0.38) * 0.40 = 0.152
    },
    scorecards: [
      makeScorecard('BIG', 'A+'),
      makeScorecard('MID', 'B'),
      makeScorecard('SML', 'C'),
    ],
    config: makeConfig({ maxPositionPct: 40, targetCashPct: 0 }),
  });
  const rowsA2 = Object.fromEntries(planA2.rows.map((r) => [r.ticker, r]));
  assert.equal(rowsA2.BIG.wasCapped, true);
  assertClose(rowsA2.BIG.targetWeightPct, 40);
  assert.equal(rowsA2.MID.wasCapped, true);
  assertClose(rowsA2.MID.targetWeightPct, 40);
  assert.equal(rowsA2.SML.wasCapped, false);
  assertClose(rowsA2.SML.targetWeightPct, 20);
  assertClose(planA2.summary.projectedCashDollars, 0);

  // Case B: All positive-score active stocks hit maxPositionPct (20%) -> leftover rolls into unallocatedCashDollars
  // Total = $100,000, targetCash = 10% ($10k), pool = 90% ($90k), 3 stocks each capped at 20% = 60% -> 30% ($30k) unallocated
  const planB = computePortfolioSizingPlan({
    holdings: holdingsA,
    stockPrices: stockPricesA,
    cashBalance: 0,
    valuations: {
      BIG: makeValuation('BIG', 160),
      MID: makeValuation('MID', 100),
      SML: makeValuation('SML', 100),
    },
    scorecards: [
      makeScorecard('BIG', 'A+'),
      makeScorecard('MID', 'B'),
      makeScorecard('SML', 'C'),
    ],
    config: makeConfig({ maxPositionPct: 20, targetCashPct: 10 }),
  });

  for (const row of planB.rows) {
    assert.equal(row.wasCapped, true);
    assertClose(row.targetWeightPct, 20);
    assertClose(row.targetDollars, 20_000);
  }
  assertClose(planB.summary.targetCashDollars, 10_000);
  assertClose(planB.summary.unallocatedCashDollars, 30_000);
  assertClose(planB.summary.projectedCashDollars, 40_000);
  assertClose(planB.summary.projectedCashPct, 40);

  // Case C: Zero-score stocks (D-/F grade or <= -20% overvalued) get $0 target and action='trim' regardless of driftThresholdPct
  const planC = computePortfolioSizingPlan({
    holdings: [
      { ticker: 'BROKEN', shares: 10, averagePrice: 100 }, // $1k (1%) - small weight < driftThresholdPct=5%
      { ticker: 'OVERVAL', shares: 10, averagePrice: 100 }, // $1k (1%)
    ],
    stockPrices: {
      BROKEN: makeStock('BROKEN', 100),
      OVERVAL: makeStock('OVERVAL', 100),
    },
    cashBalance: 98_000,
    valuations: {
      BROKEN: makeValuation('BROKEN', 140),
      OVERVAL: makeValuation('OVERVAL', 75), // -25% upside -> valuationMultiplier = 0
    },
    scorecards: [
      makeScorecard('BROKEN', 'D-'), // qualityMultiplier = 0
      makeScorecard('OVERVAL', 'A+'),
    ],
    config: makeConfig({ maxPositionPct: 25, targetCashPct: 5, driftThresholdPct: 5 }),
  });

  const rowsC = Object.fromEntries(planC.rows.map((r) => [r.ticker, r]));
  assertClose(rowsC.BROKEN.score, 0);
  assertClose(rowsC.BROKEN.targetDollars, 0);
  assert.equal(rowsC.BROKEN.action, 'trim');
  assertClose(rowsC.OVERVAL.score, 0);
  assertClose(rowsC.OVERVAL.targetDollars, 0);
  assert.equal(rowsC.OVERVAL.action, 'trim');
  assertClose(planC.summary.unallocatedCashDollars, 95_000);
  assertClose(planC.summary.projectedCashDollars, 100_000);
  assertClose(planC.summary.estimatedTrimSellDollars, 2_000);
});

test('over-constrained pool clamps allocatablePool to 0, sets poolConstrained=true, and empty portfolio is NaN-free', () => {
  // Anchored = $85k, Incomplete = $10k, Active = $5k, Cash = $0 -> Total = $100k
  // targetCashPct = 10% ($10k) -> locked ($95k) + targetCash ($10k) = $105k > $100k!
  const plan = computePortfolioSizingPlan({
    holdings: [
      { ticker: 'ANCH', shares: 850, averagePrice: 100 },
      { ticker: 'INC', shares: 100, averagePrice: 100 },
      { ticker: 'ACT', shares: 50, averagePrice: 100 },
    ],
    stockPrices: {
      ANCH: makeStock('ANCH', 100),
      INC: makeStock('INC', 100),
      ACT: makeStock('ACT', 100),
    },
    cashBalance: 0,
    valuations: {
      ANCH: makeValuation('ANCH', 110),
      ACT: makeValuation('ACT', 150),
    },
    scorecards: [makeScorecard('ACT', 'A+')],
    config: makeConfig({
      modes: { ANCH: 'anchor' },
      targetCashPct: 10,
      maxPositionPct: 25,
    }),
  });

  assert.equal(plan.summary.poolConstrained, true);
  assertClose(plan.summary.anchoredDollars, 85_000);
  assertClose(plan.summary.incompleteHeldDollars, 10_000);
  assertClose(plan.summary.projectedCashDollars, 5_000); // total (100k) - locked (95k)
  assertClose(plan.summary.unallocatedCashDollars, 0);

  const actRow = plan.rows.find((r) => r.ticker === 'ACT')!;
  assertClose(actRow.targetDollars, 0);
  assertClose(actRow.targetWeightPct, 0);
  assert.equal(actRow.action, 'trim');
  for (const row of plan.rows) {
    assert.ok(row.targetDollars >= 0, `${row.ticker} targetDollars must be >= 0`);
  }

  // Empty / zero portfolio safety
  const emptyPlan = computePortfolioSizingPlan({
    holdings: [],
    stockPrices: {},
    cashBalance: 0,
    valuations: {},
    scorecards: [],
    config: makeConfig(),
  });
  assert.equal(emptyPlan.rows.length, 0);
  assert.equal(emptyPlan.summary.totalPortfolioValue, 0);
  assert.equal(emptyPlan.summary.poolConstrained, false);
  assert.equal(emptyPlan.summary.weightedUpsidePct, null);
  for (const [key, val] of Object.entries(emptyPlan.summary)) {
    if (typeof val === 'number') {
      assert.ok(Number.isFinite(val), `summary.${key} should be finite`);
    }
  }
});

test('watchlist candidates, drift band holds, and bear/bull valuationBasis with base fallback', () => {
  // Held: HOLD1 = $49,500 (49.5%), Cash = $50,500 -> Total = $100,000
  // Candidate READY: unheld, has bear/bull fair values + scorecard -> gets target weight & 'buy'
  // Candidate FALLBACK: unheld, missing bearFairValue -> falls back to baseFairValue (usedBaseFallback: true)
  // Candidate INCOMPLETE: unheld, missing scorecard -> 'needs-inputs' with $0 target
  const plan = computePortfolioSizingPlan({
    holdings: [{ ticker: 'HOLD1', shares: 495, averagePrice: 100 }],
    stockPrices: {
      HOLD1: makeStock('HOLD1', 100),
      READY: makeStock('READY', 100),
      FALLBACK: makeStock('FALLBACK', 100),
      INCOMPLETE: makeStock('INCOMPLETE', 100),
    },
    cashBalance: 50_500,
    valuations: {
      // Under bear basis: HOLD1 uses bearFairValue=120 (+20%), READY uses bearFairValue=120 (+20%), FALLBACK falls back to base=120 (+20%)
      HOLD1: makeValuation('HOLD1', 150, { bearFairValue: 120, bullFairValue: 190 }),
      READY: makeValuation('READY', 150, { bearFairValue: 120, bullFairValue: 180 }),
      FALLBACK: makeValuation('FALLBACK', 120, { bearFairValue: null, bullFairValue: null }),
      INCOMPLETE: makeValuation('INCOMPLETE', 140),
    },
    scorecards: [
      makeScorecard('HOLD1', 'A'), // 0.92
      makeScorecard('READY', 'A'), // 0.92
      makeScorecard('FALLBACK', 'A'), // 0.92
    ],
    config: makeConfig({
      candidates: ['READY', 'FALLBACK', 'INCOMPLETE', 'HOLD1'], // HOLD1 duplicate should be ignored
      maxPositionPct: 50,
      targetCashPct: 10,
      driftThresholdPct: 2.0,
      valuationBasis: 'bear',
    }),
  });

  // Ensure HOLD1 was not duplicated
  assert.equal(plan.rows.filter((r) => r.ticker === 'HOLD1').length, 1);

  const byTicker = Object.fromEntries(plan.rows.map((r) => [r.ticker, r]));

  // Bear basis resolution & fallback flag
  assertClose(byTicker.HOLD1.fairValue, 120);
  assert.equal(byTicker.HOLD1.usedBaseFallback, false);
  assertClose(byTicker.READY.fairValue, 120);
  assert.equal(byTicker.READY.usedBaseFallback, false);
  assert.equal(byTicker.READY.isCandidate, true);
  assertClose(byTicker.READY.targetWeightPct, 30, 1e-5);
  assertClose(byTicker.READY.targetDollars, 30_000, 1e-4);
  assert.equal(byTicker.READY.action, 'buy');
  assertClose(byTicker.READY.deltaShares, 300, 1e-4);

  assertClose(byTicker.FALLBACK.fairValue, 120);
  assert.equal(byTicker.FALLBACK.usedBaseFallback, true);
  assert.equal(byTicker.FALLBACK.action, 'buy');

  // Incomplete candidate
  assert.equal(byTicker.INCOMPLETE.isCandidate, true);
  assert.equal(byTicker.INCOMPLETE.missingScorecard, true);
  assert.equal(byTicker.INCOMPLETE.action, 'needs-inputs');
  assertClose(byTicker.INCOMPLETE.targetDollars, 0);
  assertClose(byTicker.INCOMPLETE.deltaDollars, 0);

  // Bull basis check (READY uses 180, FALLBACK falls back to base 120)
  const bullPlan = computePortfolioSizingPlan({
    holdings: [{ ticker: 'HOLD1', shares: 495, averagePrice: 100 }],
    stockPrices: {
      HOLD1: makeStock('HOLD1', 100),
      READY: makeStock('READY', 100),
      FALLBACK: makeStock('FALLBACK', 100),
    },
    cashBalance: 50_500,
    valuations: {
      HOLD1: makeValuation('HOLD1', 150, { bearFairValue: 120, bullFairValue: 190 }),
      READY: makeValuation('READY', 150, { bearFairValue: 120, bullFairValue: 180 }),
      FALLBACK: makeValuation('FALLBACK', 120, { bearFairValue: null, bullFairValue: null }),
    },
    scorecards: [
      makeScorecard('HOLD1', 'A'),
      makeScorecard('READY', 'A'),
      makeScorecard('FALLBACK', 'A'),
    ],
    config: makeConfig({
      candidates: ['READY', 'FALLBACK'],
      maxPositionPct: 50,
      targetCashPct: 10,
      valuationBasis: 'bull',
    }),
  });
  const bullByTicker = Object.fromEntries(bullPlan.rows.map((r) => [r.ticker, r]));
  assertClose(bullByTicker.READY.fairValue, 180);
  assert.equal(bullByTicker.READY.usedBaseFallback, false);
  assertClose(bullByTicker.FALLBACK.fairValue, 120);
  assert.equal(bullByTicker.FALLBACK.usedBaseFallback, true);

  // Drift band 'hold' check: two identical stocks at 45.5% and 44.5% with 10% target cash -> targets are 45% each (|drift| = 0.5% < 1.5%)
  const driftPlan = computePortfolioSizingPlan({
    holdings: [
      { ticker: 'AAA', shares: 455, averagePrice: 100 },
      { ticker: 'BBB', shares: 445, averagePrice: 100 },
    ],
    stockPrices: {
      AAA: makeStock('AAA', 100),
      BBB: makeStock('BBB', 100),
    },
    cashBalance: 10_000,
    valuations: {
      AAA: makeValuation('AAA', 120),
      BBB: makeValuation('BBB', 120),
    },
    scorecards: [makeScorecard('AAA', 'A'), makeScorecard('BBB', 'A')],
    config: makeConfig({
      maxPositionPct: 50,
      targetCashPct: 10,
      driftThresholdPct: 1.5,
    }),
  });
  for (const row of driftPlan.rows) {
    assert.equal(row.action, 'hold');
    assertClose(row.targetWeightPct, 45);
  }
  assertClose(driftPlan.summary.estimatedBuyDollars, 0);
  assertClose(driftPlan.summary.estimatedTrimSellDollars, 0);
});

test('cash-only portfolio allocates eligible candidates and preserves targetCashReservePct without NaN', () => {
  const emptyCashPlan = computePortfolioSizingPlan({
    holdings: [],
    stockPrices: {},
    cashBalance: 100_000,
    valuations: {},
    scorecards: [],
    config: makeConfig({
      candidates: [],
      maxPositionPct: 50,
      targetCashPct: 15,
    }),
  });

  assert.equal(emptyCashPlan.rows.length, 0);
  assertClose(emptyCashPlan.summary.totalPortfolioValue, 100_000);
  assertClose(emptyCashPlan.summary.currentCashDollars, 100_000);
  assertClose(emptyCashPlan.summary.currentCashPct, 100);
  assertClose(emptyCashPlan.summary.projectedCashDollars, 100_000);
  assertClose(emptyCashPlan.summary.projectedCashPct, 100);
  assertClose(emptyCashPlan.summary.deployablePoolDollars, 100_000);
  assertClose(emptyCashPlan.summary.unallocatedCashDollars, 85_000);
  assert.equal(emptyCashPlan.summary.weightedUpsidePct, null);

  const plan = computePortfolioSizingPlan({
    holdings: [],
    stockPrices: {
      CAND1: makeStock('CAND1', 100, 1.0),
      CAND2: makeStock('CAND2', 50, 1.0),
    },
    cashBalance: 100_000,
    valuations: {
      CAND1: makeValuation('CAND1', 120), // +20%
      CAND2: makeValuation('CAND2', 60), // +20%
    },
    scorecards: [makeScorecard('CAND1', 'A'), makeScorecard('CAND2', 'A')],
    config: makeConfig({
      candidates: ['CAND1', 'CAND2'],
      maxPositionPct: 50,
      targetCashPct: 15,
      driftThresholdPct: 1.5,
    }),
  });

  assert.equal(plan.rows.length, 2);
  assertClose(plan.summary.totalPortfolioValue, 100_000);
  assertClose(plan.summary.currentCashDollars, 100_000);
  assertClose(plan.summary.currentCashPct, 100);
  assertClose(plan.summary.targetCashDollars, 15_000);
  assertClose(plan.summary.projectedCashDollars, 15_000);
  assertClose(plan.summary.projectedCashPct, 15);
  assertClose(plan.summary.unallocatedCashDollars, 0);
  assertClose(plan.summary.estimatedBuyDollars, 85_000);
  assertClose(plan.summary.estimatedTrimSellDollars, 0);
  assertClose(plan.summary.weightedUpsidePct, 20);

  const byTicker = Object.fromEntries(plan.rows.map((r) => [r.ticker, r]));
  assert.equal(byTicker.CAND1.isCandidate, true);
  assert.equal(byTicker.CAND1.action, 'buy');
  assertClose(byTicker.CAND1.targetWeightPct, 42.5);
  assertClose(byTicker.CAND1.targetDollars, 42_500);
  assertClose(byTicker.CAND1.deltaDollars, 42_500);
  assertClose(byTicker.CAND1.deltaShares, 425);

  assert.equal(byTicker.CAND2.isCandidate, true);
  assert.equal(byTicker.CAND2.action, 'buy');
  assertClose(byTicker.CAND2.targetWeightPct, 42.5);
  assertClose(byTicker.CAND2.targetDollars, 42_500);
  assertClose(byTicker.CAND2.deltaDollars, 42_500);
  assertClose(byTicker.CAND2.deltaShares, 850);

  for (const row of plan.rows) {
    assert.ok(Number.isFinite(row.currentWeightPct));
    assert.ok(Number.isFinite(row.targetWeightPct));
    assert.ok(Number.isFinite(row.driftPct));
    assert.ok(Number.isFinite(row.deltaDollars));
    assert.ok(Number.isFinite(row.deltaShares));
  }
});

test('multi-model selection via valuationsByTicker defaults to newest model and honors config.selectedModels', () => {
  const jpmDcf = makeValuation('JPM', 180, {
    id: 'JPM',
    modelType: 'dcf',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
  const jpmExitPb = makeValuation('JPM', 260, {
    id: 'JPM__exit-pb',
    modelType: 'exit-multiple',
    exitMultipleType: 'pb',
    updatedAt: '2026-12-04T00:00:00.000Z',
  });

  const baseInput: PortfolioSizingInput = {
    holdings: [{ ticker: 'JPM', shares: 100, averagePrice: 200 }],
    stockPrices: { JPM: makeStock('JPM', 200) },
    cashBalance: 10_000,
    valuations: {},
    // Intentionally pass older model first to verify newest-first sorting
    valuationsByTicker: { JPM: [jpmDcf, jpmExitPb] },
    scorecards: [makeScorecard('JPM', 'A')],
    config: makeConfig({ maxPositionPct: 50, targetCashPct: 10 }),
  };

  // Without selectedModels override -> picks newest ('JPM__exit-pb')
  const defaultPlan = computePortfolioSizingPlan(baseInput);
  const defaultRow = defaultPlan.rows[0];
  assert.equal(defaultRow.selectedModelId, 'JPM__exit-pb');
  assert.equal(defaultRow.selectedModelLabel, 'Exit P/B');
  assertClose(defaultRow.fairValue, 260);
  assert.equal(defaultRow.missingValuation, false);
  assert.deepEqual(defaultRow.availableModels, [
    {
      id: 'JPM__exit-pb',
      label: 'Exit P/B',
      fairValue: 260,
      modelType: 'exit-multiple',
      exitMultipleType: 'pb',
    },
    {
      id: 'JPM',
      label: 'DCF',
      fairValue: 180,
      modelType: 'dcf',
    },
  ]);

  // With selectedModels override -> picks 'JPM' (DCF)
  const overridePlan = computePortfolioSizingPlan({
    ...baseInput,
    config: makeConfig({
      maxPositionPct: 50,
      targetCashPct: 10,
      selectedModels: { JPM: 'JPM' },
    }),
  });
  const overrideRow = overridePlan.rows[0];
  assert.equal(overrideRow.selectedModelId, 'JPM');
  assert.equal(overrideRow.selectedModelLabel, 'DCF');
  assertClose(overrideRow.fairValue, 180);
  assert.equal(overrideRow.availableModels.length, 2);

  // Lowercase ticker key in config.selectedModels is normalized cleanly
  const lowercaseOverridePlan = computePortfolioSizingPlan({
    ...baseInput,
    config: makeConfig({
      maxPositionPct: 50,
      targetCashPct: 10,
      selectedModels: { jpm: 'JPM' },
    }),
  });
  assert.equal(lowercaseOverridePlan.rows[0].selectedModelId, 'JPM');
  assertClose(lowercaseOverridePlan.rows[0].fairValue, 180);
});

test('stale config.selectedModels falls back cleanly to next available saved model', () => {
  const jpmDcf = makeValuation('JPM', 180, {
    id: 'JPM',
    modelType: 'dcf',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });

  const plan = computePortfolioSizingPlan({
    holdings: [{ ticker: 'JPM', shares: 100, averagePrice: 150 }],
    stockPrices: { JPM: makeStock('JPM', 150) },
    cashBalance: 10_000,
    valuations: {},
    valuationsByTicker: { JPM: [jpmDcf] },
    scorecards: [makeScorecard('JPM', 'A')],
    config: makeConfig({
      maxPositionPct: 50,
      targetCashPct: 10,
      selectedModels: { JPM: 'JPM__exit-pb' },
    }),
  });

  const row = plan.rows[0];
  assert.equal(row.missingValuation, false);
  assert.equal(row.selectedModelId, 'JPM');
  assert.equal(row.selectedModelLabel, 'DCF');
  assertClose(row.fairValue, 180);
  assert.equal(row.availableModels.length, 1);

  // When ticker has no remaining saved models at all, stale selectedModels produces null selection
  const emptyModelsPlan = computePortfolioSizingPlan({
    holdings: [{ ticker: 'JPM', shares: 100, averagePrice: 150 }],
    stockPrices: { JPM: makeStock('JPM', 150) },
    cashBalance: 10_000,
    valuations: { JPM: jpmDcf }, // should NOT resurrect when valuationsByTicker explicitly lists []
    valuationsByTicker: { JPM: [] },
    scorecards: [makeScorecard('JPM', 'A')],
    config: makeConfig({
      selectedModels: { JPM: 'JPM__exit-pb' },
    }),
  });
  const emptyRow = emptyModelsPlan.rows[0];
  assert.equal(emptyRow.missingValuation, true);
  assert.equal(emptyRow.selectedModelId, null);
  assert.equal(emptyRow.selectedModelLabel, null);
  assert.deepEqual(emptyRow.availableModels, []);
});

test('exit-multiple model uses baseFairValue with usedBaseFallback=false under bear and bull valuationBasis while DCF preserves fallback behavior', () => {
  const jpmExitPb = makeValuation('JPM', 260, {
    id: 'JPM__exit-pb',
    modelType: 'exit-multiple',
    exitMultipleType: 'pb',
    updatedAt: '2026-12-04T00:00:00.000Z',
  });
  const jpmDcf = makeValuation('JPM', 200, {
    id: 'JPM',
    modelType: 'dcf',
    bearFairValue: 160,
    bullFairValue: 250,
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
  const dcfNoBearBull = makeValuation('LEGACY', 150, {
    id: 'LEGACY',
    modelType: 'dcf',
    bearFairValue: null,
    bullFairValue: null,
    updatedAt: '2026-12-01T00:00:00.000Z',
  });

  const sharedInput: Omit<PortfolioSizingInput, 'config'> = {
    holdings: [
      { ticker: 'JPM', shares: 50, averagePrice: 200 },
      { ticker: 'LEGACY', shares: 100, averagePrice: 100 },
    ],
    stockPrices: {
      JPM: makeStock('JPM', 200),
      LEGACY: makeStock('LEGACY', 100),
    },
    cashBalance: 10_000,
    valuations: {},
    valuationsByTicker: {
      JPM: [jpmExitPb, jpmDcf],
      LEGACY: [dcfNoBearBull],
    },
    scorecards: [makeScorecard('JPM', 'A'), makeScorecard('LEGACY', 'A')],
  };

  // Bear basis
  const bearPlan = computePortfolioSizingPlan({
    ...sharedInput,
    config: makeConfig({ valuationBasis: 'bear' }),
  });
  const bearByTicker = Object.fromEntries(bearPlan.rows.map((r) => [r.ticker, r]));
  assert.equal(bearByTicker.JPM.selectedModelId, 'JPM__exit-pb');
  assertClose(bearByTicker.JPM.fairValue, 260);
  assert.equal(bearByTicker.JPM.usedBaseFallback, false);
  // Available models previews reflect valuationBasis for DCF (160) and baseFairValue for Exit P/B (260)
  assert.deepEqual(
    bearByTicker.JPM.availableModels.map((m) => ({ id: m.id, fairValue: m.fairValue })),
    [
      { id: 'JPM__exit-pb', fairValue: 260 },
      { id: 'JPM', fairValue: 160 },
    ],
  );
  // DCF lacking bearFairValue still sets usedBaseFallback: true
  assertClose(bearByTicker.LEGACY.fairValue, 150);
  assert.equal(bearByTicker.LEGACY.usedBaseFallback, true);

  // Bull basis
  const bullPlan = computePortfolioSizingPlan({
    ...sharedInput,
    config: makeConfig({ valuationBasis: 'bull' }),
  });
  const bullByTicker = Object.fromEntries(bullPlan.rows.map((r) => [r.ticker, r]));
  assert.equal(bullByTicker.JPM.selectedModelId, 'JPM__exit-pb');
  assertClose(bullByTicker.JPM.fairValue, 260);
  assert.equal(bullByTicker.JPM.usedBaseFallback, false);
  assert.deepEqual(
    bullByTicker.JPM.availableModels.map((m) => ({ id: m.id, fairValue: m.fairValue })),
    [
      { id: 'JPM__exit-pb', fairValue: 260 },
      { id: 'JPM', fairValue: 250 },
    ],
  );
  assertClose(bullByTicker.LEGACY.fairValue, 150);
  assert.equal(bullByTicker.LEGACY.usedBaseFallback, true);
});

test('backwards compatibility when only legacy input.valuations is supplied without valuationsByTicker', () => {
  assert.deepEqual(DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG.selectedModels, {});

  const plan = computePortfolioSizingPlan({
    holdings: [
      { ticker: 'AAPL', shares: 100, averagePrice: 150 },
      { ticker: 'NONE', shares: 100, averagePrice: 100 },
    ],
    stockPrices: {
      AAPL: makeStock('AAPL', 150),
      NONE: makeStock('NONE', 100),
    },
    cashBalance: 5_000,
    valuations: {
      AAPL: makeValuation('AAPL', 210),
    },
    scorecards: [makeScorecard('AAPL', 'A'), makeScorecard('NONE', 'A')],
    config: makeConfig(),
  });

  const byTicker = Object.fromEntries(plan.rows.map((r) => [r.ticker, r]));
  assert.equal(byTicker.AAPL.selectedModelId, 'AAPL');
  assert.equal(byTicker.AAPL.selectedModelLabel, 'DCF');
  assertClose(byTicker.AAPL.fairValue, 210);
  assert.deepEqual(byTicker.AAPL.availableModels, [
    {
      id: 'AAPL',
      label: 'DCF',
      fairValue: 210,
      modelType: 'dcf',
    },
  ]);

  assert.equal(byTicker.NONE.selectedModelId, null);
  assert.equal(byTicker.NONE.selectedModelLabel, null);
  assert.deepEqual(byTicker.NONE.availableModels, []);
});

test('slash tickers, deterministic timestamp tie-breaking/invalid dates, and prototype-safe lookups work cleanly', () => {
  const brkDcf = makeValuation('BRK/B', 420, {
    id: 'BRK-B',
    modelType: 'dcf',
    updatedAt: '2026-12-03T00:00:00.000Z',
  });
  const brkExitPb = makeValuation('BRK/B', 500, {
    id: 'BRK-B__exit-pb',
    modelType: 'exit-multiple',
    exitMultipleType: 'pb',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });

  // Tied updatedAt -> deterministic ascending id tie-breaker ('TIE' before 'TIE__exit-pe')
  const tieExitPe = makeValuation('TIE', 180, {
    id: 'TIE__exit-pe',
    modelType: 'exit-multiple',
    exitMultipleType: 'pe',
    updatedAt: '2026-12-02T00:00:00.000Z',
  });
  const tieDcf = makeValuation('TIE', 150, {
    id: 'TIE',
    modelType: 'dcf',
    updatedAt: '2026-12-02T00:00:00.000Z',
  });

  // Missing / invalid updatedAt sorts behind valid timestamp, and two invalid timestamps tie-break by id
  const badDate1 = makeValuation('BAD', 110, {
    id: 'BAD__exit-ps',
    modelType: 'exit-multiple',
    exitMultipleType: 'ps',
    updatedAt: 'not-a-date',
  });
  const badDate2 = makeValuation('BAD', 120, {
    id: 'BAD',
    modelType: 'dcf',
    updatedAt: '',
  });
  const validDate = makeValuation('BAD', 130, {
    id: 'BAD__exit-pb',
    modelType: 'exit-multiple',
    exitMultipleType: 'pb',
    updatedAt: '2025-01-01T00:00:00.000Z',
  });

  const plan = computePortfolioSizingPlan({
    holdings: [
      { ticker: 'BRK/B', shares: 10, averagePrice: 400 },
      { ticker: 'TIE', shares: 10, averagePrice: 100 },
      { ticker: 'BAD', shares: 10, averagePrice: 100 },
      { ticker: 'toString', shares: 10, averagePrice: 50 },
    ],
    stockPrices: {
      'BRK/B': makeStock('BRK/B', 400),
      TIE: makeStock('TIE', 100),
      BAD: makeStock('BAD', 100),
      toString: makeStock('toString', 50),
    },
    cashBalance: 10_000,
    valuations: {},
    valuationsByTicker: {
      'BRK/B': [brkDcf, brkExitPb],
      TIE: [tieExitPe, tieDcf],
      BAD: [badDate1, badDate2, validDate],
    },
    scorecards: [
      makeScorecard('BRK/B', 'A'),
      makeScorecard('TIE', 'A'),
      makeScorecard('BAD', 'A'),
      makeScorecard('toString', 'A'),
    ],
    config: makeConfig({
      selectedModels: {
        'BRK/B': 'BRK-B__exit-pb',
      },
    }),
  });

  const byTicker = Object.fromEntries(plan.rows.map((r) => [r.ticker, r]));

  // Slash ticker honors selectedModels
  assert.equal(byTicker['BRK/B'].selectedModelId, 'BRK-B__exit-pb');
  assert.equal(byTicker['BRK/B'].selectedModelLabel, 'Exit P/B');
  assertClose(byTicker['BRK/B'].fairValue, 500);

  // Tied updatedAt -> 'TIE' sorts before 'TIE__exit-pe' deterministically
  assert.deepEqual(
    byTicker.TIE.availableModels.map((m) => m.id),
    ['TIE', 'TIE__exit-pe'],
  );
  assert.equal(byTicker.TIE.selectedModelId, 'TIE');

  // Valid updatedAt beats invalid/missing, and invalid/missing tie-break by id ascending
  assert.deepEqual(
    byTicker.BAD.availableModels.map((m) => m.id),
    ['BAD__exit-pb', 'BAD', 'BAD__exit-ps'],
  );
  assert.equal(byTicker.BAD.selectedModelId, 'BAD__exit-pb');

  // Prototype-keyed ticker doesn't crash or match Object.prototype
  assert.equal(byTicker.TOSTRING.selectedModelId, null);
  assert.equal(byTicker.TOSTRING.missingValuation, true);
  assert.deepEqual(byTicker.TOSTRING.availableModels, []);
});
