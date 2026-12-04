import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultValuation,
  computeDCF,
  computeSensitivityMatrix,
  computeReverseDCF,
  computeExitMultiples,
} from '../src/lib/valuationMath.ts';
import type {
  DeepDiveFundamentals,
  DCFScenarioAssumptions,
  ExitMultiplesAssumptions,
  HistoricalAnchors,
} from '../src/types.ts';

type FundamentalsOverrides = Omit<
  Partial<DeepDiveFundamentals>,
  'latestBalanceSheet' | 'anchors'
> & {
  latestBalanceSheet?: Partial<DeepDiveFundamentals['latestBalanceSheet']>;
  anchors?: Partial<HistoricalAnchors>;
};

function makeFundamentals(
  overrides: FundamentalsOverrides = {},
): DeepDiveFundamentals {
  const defaultAnnuals = [
    {
      fiscalYear: 2025,
      date: '2025-12-31',
      revenue: 100_000_000_000,
      grossProfit: 60_000_000_000,
      operatingIncome: 25_000_000_000,
      netIncome: 20_000_000_000,
      eps: 2.0,
      operatingCashFlow: 25_000_000_000,
      investingCashFlow: -5_000_000_000,
      financingCashFlow: -10_000_000_000,
      capex: 5_000_000_000,
      freeCashFlow: 20_000_000_000,
      stockBasedCompensation: 3_000_000_000,
      cashAndEquivalents: 20_000_000_000,
      totalDebt: 10_000_000_000,
      totalAssets: 120_000_000_000,
      totalLiabilities: 50_000_000_000,
      dilutedShares: 10_000_000_000,
    },
  ];

  const base: DeepDiveFundamentals = {
    ticker: 'TEST',
    name: 'Test Corp',
    sector: 'Technology',
    industry: 'Software',
    currency: 'USD',
    reportedCurrency: 'USD',
    currencyConvertedFrom: null,
    currencyMismatch: false,
    source: 'edgar',
    yearsAvailable: 10,
    latestFilingDate: '2026-02-15',
    refreshedAt: '2026-12-04T00:00:00.000Z',
    price: 35,
    changePercent: 1.2,
    marketCap: 350_000_000_000,
    beta: 1.2,
    latestBalanceSheet: {
      cashAndEquivalents: 20_000_000_000,
      totalDebt: 10_000_000_000,
      netCash: 10_000_000_000,
      dilutedShares: 10_000_000_000,
    },
    annuals: defaultAnnuals,
    anchors: {
      revenueCagr3Y: 12,
      revenueCagr5Y: 14,
      revenueCagr10Y: 16,
      fcfCagr3Y: 15,
      fcfCagr5Y: 17,
      fcfCagr10Y: 18,
      avgOperatingMargin5Y: 24,
      avgFcfMargin5Y: 20,
      latestFcfMargin: 20,
      latestOperatingMargin: 25,
      latestNetMargin: 20,
      shareCountCagr5Y: -1.5,
      latestSbcPctRevenue: 3,
    },
  };

  return {
    ...base,
    ...overrides,
    latestBalanceSheet: {
      ...base.latestBalanceSheet,
      ...(overrides.latestBalanceSheet ?? {}),
    },
    anchors: {
      ...base.anchors,
      ...(overrides.anchors ?? {}),
    },
  };
}

function makeDcfAssumptions(
  overrides: Partial<DCFScenarioAssumptions> = {},
): DCFScenarioAssumptions {
  return {
    horizonYears: 5,
    revenueGrowthPct: 10,
    targetFcfMarginPct: 20,
    waccPct: 10,
    terminalMethod: 'perpetuity',
    terminalGrowthPct: 2.5,
    terminalMultiple: 18,
    shareChangePct: 0,
    sbcAdjust: false,
    ...overrides,
  };
}

test('buildDefaultValuation clamps extreme historical CAGRs/margins/beta/buybacks and yields ordered Bear < Base < Bull fair values', () => {
  const hyperGrowth = makeFundamentals({
    beta: 3.5,
    anchors: {
      revenueCagr3Y: 95,
      revenueCagr5Y: 120,
      revenueCagr10Y: 85,
      fcfCagr3Y: 110,
      fcfCagr5Y: 90,
      fcfCagr10Y: 75,
      avgOperatingMargin5Y: 70,
      avgFcfMargin5Y: 82,
      latestFcfMargin: 80,
      latestOperatingMargin: 72,
      latestNetMargin: 75,
      shareCountCagr5Y: 18,
      latestSbcPctRevenue: 4,
    },
  });

  const seeded = buildDefaultValuation(hyperGrowth);

  assert.equal(seeded.scenarios.base.revenueGrowthPct, 35);
  assert.equal(seeded.scenarios.base.targetFcfMarginPct, 55);
  assert.equal(seeded.scenarios.base.waccPct, 14);
  assert.equal(seeded.scenarios.base.terminalGrowthPct, 2.5);
  assert.equal(seeded.scenarios.base.terminalMultiple, 18);
  assert.equal(seeded.scenarios.base.shareChangePct, 6);
  assert.equal(seeded.scenarios.base.sbcAdjust, false);

  assert.equal(seeded.exitMultiples.revenueGrowthPct, 35);
  assert.equal(seeded.exitMultiples.targetFcfMarginPct, 55);
  assert.equal(seeded.exitMultiples.targetEvFcfMultiple, 20);
  assert.equal(seeded.exitMultiples.targetPeMultiple, 22);
  assert.ok(seeded.exitMultiples.targetNetMarginPct <= 55);

  // Negative extreme company
  const distressed = makeFundamentals({
    beta: 0.2,
    anchors: {
      revenueCagr5Y: -40,
      avgFcfMargin5Y: -15,
      latestFcfMargin: -10,
      shareCountCagr5Y: -20,
    },
  });
  const seededLow = buildDefaultValuation(distressed);
  assert.equal(seededLow.scenarios.base.revenueGrowthPct, -5);
  assert.equal(seededLow.scenarios.base.targetFcfMarginPct, 2);
  assert.equal(seededLow.scenarios.base.waccPct, 7);
  assert.equal(seededLow.scenarios.base.shareChangePct, -6);

  // Ordered Bear < Base < Bull fair values on a normal company
  const normal = makeFundamentals();
  const normalSeed = buildDefaultValuation(normal);
  const bearRes = computeDCF(normal, normalSeed.scenarios.bear);
  const baseRes = computeDCF(normal, normalSeed.scenarios.base);
  const bullRes = computeDCF(normal, normalSeed.scenarios.bull);

  assert.equal(bearRes.valid, true);
  assert.equal(baseRes.valid, true);
  assert.equal(bullRes.valid, true);
  assert.ok(bearRes.impliedSharePrice < baseRes.impliedSharePrice);
  assert.ok(baseRes.impliedSharePrice < bullRes.impliedSharePrice);
});

test('computeDCF matches hand-computed perpetuity DCF, exit-multiple terminal value, sbcAdjust, buybacks, equity floor, and WACC <= TGR validation', () => {
  const fundamentals = makeFundamentals({
    price: 30,
  });

  // Hand-computed perpetuity DCF:
  // Rev0=100B, g=10%, flat 20% margin, WACC=10%, TGR=2.5%, 5Y, netCash=10B, shares=10B
  // Each year PV(FCF) = 20B => sum PV(FCFs) = 100B
  // Terminal FCF5 = 100B * 1.1^5 * 0.20 = 32.2102B
  // TV = 32.2102B * 1.025 / (0.10 - 0.025) = 440.20606667B
  // PV(TV) = TV / 1.1^5 = 20B * 1.025 / 0.075 = 273.33333333B
  // EV = 373.33333333B, Equity = 383.33333333B, Fair Value = $38.33333333
  const perpRes = computeDCF(fundamentals, makeDcfAssumptions());
  assert.equal(perpRes.valid, true);
  assert.equal(perpRes.projections.length, 5);
  assert.ok(Math.abs(perpRes.pvOfFcfs - 100_000_000_000) < 1e-2);
  assert.ok(Math.abs(perpRes.terminalValuePV - 273_333_333_333.3333) < 1);
  assert.ok(Math.abs(perpRes.enterpriseValue - 373_333_333_333.3333) < 1);
  assert.ok(Math.abs(perpRes.equityValue - 383_333_333_333.3333) < 1);
  assert.ok(Math.abs(perpRes.impliedSharePrice - 38.3333333333) < 1e-6);
  assert.ok(Math.abs((perpRes.upsidePct ?? 0) - ((38.3333333333 - 30) / 30) * 100) < 1e-4);
  assert.ok(
    Math.abs((perpRes.marginOfSafetyPct ?? 0) - ((38.3333333333 - 30) / 38.3333333333) * 100) < 1e-4,
  );

  // Exit-multiple terminal value:
  // TV = FCF5 * 18 = 32.2102B * 18 = 579.7836B
  // PV(TV) = 579.7836B / 1.1^5 = 20B * 18 = 360B
  // EV = 100B + 360B = 460B, Equity = 470B, Fair Value = $47.00
  const multRes = computeDCF(
    fundamentals,
    makeDcfAssumptions({ terminalMethod: 'multiple', terminalMultiple: 18 }),
  );
  assert.equal(multRes.valid, true);
  assert.ok(Math.abs(multRes.terminalValuePV - 360_000_000_000) < 1e-2);
  assert.ok(Math.abs(multRes.impliedSharePrice - 47) < 1e-6);

  // sbcAdjust subtracts latestSbcPctRevenue (3%) from each projected year margin (20% -> 17%)
  const sbcRes = computeDCF(fundamentals, makeDcfAssumptions({ sbcAdjust: true }));
  assert.equal(sbcRes.valid, true);
  assert.equal(sbcRes.projections[0].fcfMarginPct, 17);
  assert.equal(sbcRes.projections[4].fcfMarginPct, 17);
  assert.ok(sbcRes.impliedSharePrice < perpRes.impliedSharePrice);
  // With 17% margin, EV scales by 17/20: 373.3333B * 0.85 + 10B = 327.3333B => $32.733333
  assert.ok(Math.abs(sbcRes.impliedSharePrice - 32.7333333333) < 1e-6);

  // Share buybacks (-2% annual) reduce terminal shares and increase per-share fair value
  const buybackRes = computeDCF(fundamentals, makeDcfAssumptions({ shareChangePct: -2 }));
  assert.equal(buybackRes.valid, true);
  const expectedShares = 10_000_000_000 * Math.pow(0.98, 5);
  assert.ok(Math.abs(buybackRes.terminalShares - expectedShares) < 1);
  assert.ok(buybackRes.impliedSharePrice > perpRes.impliedSharePrice);

  // Negative equity floored at $0.00
  const debtHeavy = makeFundamentals({
    latestBalanceSheet: {
      cashAndEquivalents: 5_000_000_000,
      totalDebt: 500_000_000_000,
      netCash: -495_000_000_000,
      dilutedShares: 10_000_000_000,
    },
  });
  const flooredRes = computeDCF(debtHeavy, makeDcfAssumptions());
  assert.equal(flooredRes.valid, true);
  assert.equal(flooredRes.equityValue, 0);
  assert.equal(flooredRes.impliedSharePrice, 0);
  assert.equal(flooredRes.marginOfSafetyPct, null);

  // Smooth linear FCF margin ramp when start !== target
  const rampFundamentals = makeFundamentals({
    anchors: { latestFcfMargin: 10, avgFcfMargin5Y: 10, latestSbcPctRevenue: 0 },
  });
  const rampRes = computeDCF(
    rampFundamentals,
    makeDcfAssumptions({ targetFcfMarginPct: 20 }),
  );
  assert.deepEqual(
    rampRes.projections.map((p) => p.fcfMarginPct),
    [12, 14, 16, 18, 20],
  );

  // Validation error when waccPct <= terminalGrowthPct in perpetuity mode
  const invalidWacc = computeDCF(
    fundamentals,
    makeDcfAssumptions({ waccPct: 2.5, terminalGrowthPct: 2.5 }),
  );
  assert.equal(invalidWacc.valid, false);
  assert.match(invalidWacc.error ?? '', /WACC must be greater than terminal growth rate/i);
  assert.equal(Number.isFinite(invalidWacc.impliedSharePrice), true);
  assert.equal(invalidWacc.impliedSharePrice, 0);

  // Validation error when diluted shares <= 0 or revenue <= 0
  const zeroShares = computeDCF(
    makeFundamentals({
      latestBalanceSheet: {
        cashAndEquivalents: 0,
        totalDebt: 0,
        netCash: 0,
        dilutedShares: 0,
      },
    }),
    makeDcfAssumptions(),
  );
  assert.equal(zeroShares.valid, false);
});

test('computeSensitivityMatrix produces 5x5 matrix whose center cell [2][2] matches computeDCF and marks invalid wacc <= tgr cells cleanly', () => {
  const fundamentals = makeFundamentals();
  const baseAssumptions = makeDcfAssumptions({
    waccPct: 4.0,
    terminalGrowthPct: 2.5,
  });

  const centerDcf = computeDCF(fundamentals, baseAssumptions);
  const matrix = computeSensitivityMatrix(fundamentals, baseAssumptions);

  assert.equal(matrix.rowWaccPcts.length, 5);
  assert.equal(matrix.colValues.length, 5);
  assert.equal(matrix.cells.length, 5);
  for (const row of matrix.cells) {
    assert.equal(row.length, 5);
  }

  // WACC + [-2, -1, 0, +1, +2] floored at 3% -> [3, 3, 4, 5, 6]
  assert.deepEqual(matrix.rowWaccPcts, [3, 3, 4, 5, 6]);
  // TGR + [-1, -0.5, 0, +0.5, +1] clamped [0, 6] -> [1.5, 2, 2.5, 3, 3.5]
  assert.deepEqual(matrix.colValues, [1.5, 2, 2.5, 3, 3.5]);

  // Center cell [2][2] matches computeDCF exactly
  const centerCell = matrix.cells[2][2];
  assert.equal(centerCell.valid, true);
  assert.equal(centerCell.impliedSharePrice, centerDcf.impliedSharePrice);

  // Row 0 has WACC = 3%, Col 3 has TGR = 3.0% (wacc <= tgr => invalid), Col 4 has TGR = 3.5% (invalid)
  assert.equal(matrix.cells[0][3].valid, false);
  assert.equal(matrix.cells[0][3].impliedSharePrice, null);
  assert.equal(matrix.cells[0][3].upsidePct, null);
  assert.equal(matrix.cells[0][4].valid, false);

  // Multiple mode uses [-4, -2, 0, +2, +4]x floored at 4x
  const multAssumptions = makeDcfAssumptions({
    terminalMethod: 'multiple',
    waccPct: 10,
    terminalMultiple: 6,
  });
  const multCenterDcf = computeDCF(fundamentals, multAssumptions);
  const multMatrix = computeSensitivityMatrix(fundamentals, multAssumptions);
  assert.deepEqual(multMatrix.colValues, [4, 4, 6, 8, 10]);
  assert.equal(multMatrix.cells[2][2].impliedSharePrice, multCenterDcf.impliedSharePrice);
});

test('computeReverseDCF recovers exact known revenue growth rate within 0.05% and handles out-of-range prices', () => {
  const targetGrowth = 14.37;
  const baseAssumptions = makeDcfAssumptions({ revenueGrowthPct: targetGrowth });
  const baseFundamentals = makeFundamentals();
  const dcf = computeDCF(baseFundamentals, baseAssumptions);

  const pricedAtFairValue = makeFundamentals({ price: dcf.impliedSharePrice });
  const reverse = computeReverseDCF(pricedAtFairValue, makeDcfAssumptions({ revenueGrowthPct: 5 }));

  assert.equal(reverse.status, 'solved');
  assert.ok(reverse.impliedRevenueGrowthPct !== null);
  assert.ok(Math.abs((reverse.impliedRevenueGrowthPct ?? 0) - targetGrowth) < 0.05);
  assert.equal(reverse.historicalCagr3Y, 12);
  assert.equal(reverse.historicalCagr5Y, 14);
  assert.equal(reverse.historicalCagr10Y, 16);
  assert.ok(
    Math.abs((reverse.spreadVs5YCagrPct ?? 0) - ((reverse.impliedRevenueGrowthPct ?? 0) - 14)) < 1e-6,
  );

  // Extremely low price -> below_min
  const tinyPrice = makeFundamentals({ price: 0.5 });
  const belowMin = computeReverseDCF(tinyPrice, baseAssumptions);
  assert.equal(belowMin.status, 'below_min');
  assert.equal(belowMin.impliedRevenueGrowthPct, null);

  // Extremely high price -> above_max
  const hugePrice = makeFundamentals({ price: 5000 });
  const aboveMax = computeReverseDCF(hugePrice, baseAssumptions);
  assert.equal(aboveMax.status, 'above_max');
  assert.equal(aboveMax.impliedRevenueGrowthPct, null);

  // Non-positive price -> invalid
  const zeroPrice = makeFundamentals({ price: 0 });
  const invalidPrice = computeReverseDCF(zeroPrice, baseAssumptions);
  assert.equal(invalidPrice.status, 'invalid');

  // Invalid WACC <= TGR -> invalid
  const invalidConfig = computeReverseDCF(
    pricedAtFairValue,
    makeDcfAssumptions({ waccPct: 2, terminalGrowthPct: 2.5 }),
  );
  assert.equal(invalidConfig.status, 'invalid');

  // Negative effective FCF margin (netCash <= 0) -> invalid (not falsely above_max)
  const negativeMarginDebt = makeFundamentals({
    price: 15,
    latestBalanceSheet: {
      cashAndEquivalents: 0,
      totalDebt: 5_000_000_000,
      netCash: -5_000_000_000,
      dilutedShares: 10_000_000_000,
    },
    anchors: { latestFcfMargin: -5, avgFcfMargin5Y: -5, latestSbcPctRevenue: 0 },
  });
  const negMarginRes = computeReverseDCF(
    negativeMarginDebt,
    makeDcfAssumptions({ targetFcfMarginPct: -5 }),
  );
  assert.equal(negMarginRes.status, 'invalid');
  assert.equal(negMarginRes.impliedRevenueGrowthPct, null);
  assert.match(negMarginRes.error ?? '', /enterprise value/i);

  // SBC-adjusted zero/negative margin (netCash > 0) -> invalid (not below_min / above_max / arbitrary -30%)
  const sbcWipedFundamentals = makeFundamentals({
    price: 1,
    anchors: { latestFcfMargin: 10, avgFcfMargin5Y: 10, latestSbcPctRevenue: 15 },
  });
  const sbcZeroRes = computeReverseDCF(
    sbcWipedFundamentals,
    makeDcfAssumptions({ targetFcfMarginPct: 10, sbcAdjust: true }),
  );
  assert.equal(sbcZeroRes.status, 'invalid');
  assert.equal(sbcZeroRes.impliedRevenueGrowthPct, null);

  // Positive-margin, heavily indebted company floored at $0 equity at both bounds -> still above_max
  const positiveMarginDebtHeavy = makeFundamentals({
    price: 10,
    latestBalanceSheet: {
      cashAndEquivalents: 0,
      totalDebt: 5_000_000_000_000,
      netCash: -5_000_000_000_000,
      dilutedShares: 10_000_000_000,
    },
  });
  const debtFlooredRes = computeReverseDCF(positiveMarginDebtHeavy, baseAssumptions);
  assert.equal(debtFlooredRes.status, 'above_max');
});

test('computeExitMultiples computes exact 5Y EV/FCF and P/E future share prices, total return %, and annualized IRR', () => {
  const fundamentals = makeFundamentals({ price: 40 });
  const assumptions: ExitMultiplesAssumptions = {
    horizonYears: 5,
    revenueGrowthPct: 10,
    targetFcfMarginPct: 20,
    targetNetMarginPct: 15,
    targetEvFcfMultiple: 20,
    targetPeMultiple: 25,
    shareChangePct: 0,
  };

  const res = computeExitMultiples(fundamentals, assumptions);
  assert.equal(res.valid, true);

  // Rev5 = 100B * 1.1^5 = 161.051B
  // FCF5 = 32.2102B, EV = 644.204B, Equity = 654.204B, Price = 65.4204
  // Total return = (65.4204 - 40)/40 * 100 = 63.551%, IRR = (65.4204/40)^(1/5) - 1 = 10.339711%
  assert.ok(Math.abs(res.projectedRevenue - 161_051_000_000) < 1);
  assert.ok(Math.abs(res.evFcf.futureSharePrice - 65.4204) < 1e-4);
  assert.ok(Math.abs((res.evFcf.totalReturnPct ?? 0) - 63.551) < 1e-3);
  const expectedEvFcfIrr = (Math.pow(65.4204 / 40, 1 / 5) - 1) * 100;
  assert.ok(Math.abs((res.evFcf.annualizedIrrPct ?? 0) - expectedEvFcfIrr) < 1e-4);

  // NetIncome5 = 24.15765B, EPS5 = 2.415765, Price = 60.394125
  assert.ok(Math.abs(res.pe.futureSharePrice - 60.394125) < 1e-4);
  const expectedPeReturn = ((60.394125 - 40) / 40) * 100;
  const expectedPeIrr = (Math.pow(60.394125 / 40, 1 / 5) - 1) * 100;
  assert.ok(Math.abs((res.pe.totalReturnPct ?? 0) - expectedPeReturn) < 1e-4);
  assert.ok(Math.abs((res.pe.annualizedIrrPct ?? 0) - expectedPeIrr) < 1e-4);

  // Negative margins floor futureSharePrice at 0 without NaN IRR
  const negativeRes = computeExitMultiples(fundamentals, {
    ...assumptions,
    targetFcfMarginPct: -10,
    targetNetMarginPct: -5,
  });
  assert.equal(negativeRes.valid, true);
  assert.equal(negativeRes.evFcf.futureSharePrice, 0);
  assert.equal(negativeRes.evFcf.annualizedIrrPct, -100);
  assert.equal(negativeRes.pe.futureSharePrice, 0);
  assert.equal(negativeRes.pe.annualizedIrrPct, -100);
});
