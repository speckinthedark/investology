import { useState, useEffect, useCallback, useRef } from 'react';
import { User } from 'firebase/auth';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { toast } from 'sonner';
import { db } from '../firebase';
import {
  PortfolioManagementConfig,
  PositionMode,
  ValuationBasis,
} from '../types';
import { DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG } from '../lib/portfolioSizing';

export type GuardrailsPatch = Partial<
  Pick<
    PortfolioManagementConfig,
    'maxPositionPct' | 'targetCashPct' | 'driftThresholdPct' | 'useBetaDamping' | 'valuationBasis'
  >
>;

function isPositionMode(value: unknown): value is PositionMode {
  return value === 'anchor' || value === 'active' || value === 'sell';
}

function isValuationBasis(value: unknown): value is ValuationBasis {
  return value === 'base' || value === 'bear' || value === 'bull';
}

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function createDefaultConfig(): PortfolioManagementConfig {
  return {
    ...DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG,
    modes: {},
    candidates: [],
    selectedModels: {},
    updatedAt: '',
  };
}

/**
 * Normalizes and validates raw Firestore config data against DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG.
 */
export function sanitizePortfolioManagementConfig(raw: unknown): PortfolioManagementConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDefaultConfig();
  }

  const record = raw as Record<string, unknown>;

  const modes: Record<string, PositionMode> = {};
  if (record.modes && typeof record.modes === 'object' && !Array.isArray(record.modes)) {
    for (const [key, val] of Object.entries(record.modes as Record<string, unknown>)) {
      const ticker = key.trim().toUpperCase();
      if (ticker && isPositionMode(val)) {
        modes[ticker] = val;
      }
    }
  }

  const candidatesSet = new Set<string>();
  if (Array.isArray(record.candidates)) {
    for (const entry of record.candidates) {
      if (typeof entry !== 'string') continue;
      const ticker = entry.trim().toUpperCase();
      if (ticker) {
        candidatesSet.add(ticker);
      }
    }
  }

  const selectedModels: Record<string, string> = {};
  if (
    record.selectedModels &&
    typeof record.selectedModels === 'object' &&
    !Array.isArray(record.selectedModels)
  ) {
    for (const [key, val] of Object.entries(record.selectedModels as Record<string, unknown>)) {
      const ticker = key.trim().toUpperCase();
      if (ticker && typeof val === 'string') {
        const modelId = val.trim();
        if (modelId) {
          selectedModels[ticker] = modelId;
        }
      }
    }
  }

  return {
    modes,
    candidates: Array.from(candidatesSet),
    selectedModels,
    maxPositionPct: clampFinite(
      record.maxPositionPct,
      5,
      50,
      DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG.maxPositionPct,
    ),
    targetCashPct: clampFinite(
      record.targetCashPct,
      0,
      50,
      DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG.targetCashPct,
    ),
    driftThresholdPct: clampFinite(
      record.driftThresholdPct,
      0,
      10,
      DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG.driftThresholdPct,
    ),
    useBetaDamping:
      typeof record.useBetaDamping === 'boolean'
        ? record.useBetaDamping
        : DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG.useBetaDamping,
    valuationBasis: isValuationBasis(record.valuationBasis)
      ? record.valuationBasis
      : DEFAULT_PORTFOLIO_MANAGEMENT_CONFIG.valuationBasis,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
  };
}

/**
 * Subscribes to and persists the user's portfolio management configuration in Firestore.
 */
export function usePortfolioManagement(user: User | null): {
  config: PortfolioManagementConfig;
  isLoading: boolean;
  setPositionMode: (ticker: string, mode: PositionMode) => Promise<void>;
  setSelectedModel: (ticker: string, modelId: string) => Promise<void>;
  addCandidate: (ticker: string) => Promise<void>;
  removeCandidate: (ticker: string) => Promise<void>;
  updateGuardrails: (patch: GuardrailsPatch) => Promise<void>;
  resetConfig: () => Promise<void>;
} {
  const [config, setConfig] = useState<PortfolioManagementConfig>(createDefaultConfig);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const configRef = useRef<PortfolioManagementConfig>(config);

  const uid = user?.uid ?? null;

  useEffect(() => {
    if (!uid) {
      const defaults = createDefaultConfig();
      configRef.current = defaults;
      setConfig(defaults);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const settingsRef = doc(db, 'users', uid, 'settings', 'portfolioManagement');
    const unsub = onSnapshot(
      settingsRef,
      (snap) => {
        const next = snap.exists()
          ? sanitizePortfolioManagementConfig(snap.data())
          : createDefaultConfig();
        configRef.current = next;
        setConfig(next);
        setIsLoading(false);
      },
      (err) => {
        console.error('Firestore error (portfolioManagement):', err);
        toast.error('Failed to load portfolio management settings');
        setIsLoading(false);
      },
    );

    return () => unsub();
  }, [uid]);

  const persistUpdate = useCallback(
    async (
      buildNext: (prev: PortfolioManagementConfig) => PortfolioManagementConfig | null,
      errorMessage: string,
    ) => {
      if (!uid) return;
      const prev = configRef.current;
      const candidateNext = buildNext(prev);
      if (!candidateNext) return;

      const next = sanitizePortfolioManagementConfig({
        ...candidateNext,
        updatedAt: new Date().toISOString(),
      });

      configRef.current = next;
      setConfig(next);

      try {
        await setDoc(doc(db, 'users', uid, 'settings', 'portfolioManagement'), next, {
          merge: false,
        });
      } catch (err) {
        console.error(errorMessage, err);
        toast.error(errorMessage);
        if (configRef.current === next) {
          configRef.current = prev;
          setConfig(prev);
        }
      }
    },
    [uid],
  );

  const setPositionMode = useCallback(
    async (ticker: string, mode: PositionMode) => {
      const normalized = ticker.trim().toUpperCase();
      if (!normalized || !isPositionMode(mode)) return;

      await persistUpdate((prev) => {
        if (
          Object.prototype.hasOwnProperty.call(prev.modes, normalized) &&
          prev.modes[normalized] === mode
        ) {
          return null;
        }
        return {
          ...prev,
          modes: {
            ...prev.modes,
            [normalized]: mode,
          },
        };
      }, `Failed to update ${normalized} position mode`);
    },
    [persistUpdate],
  );

  const setSelectedModel = useCallback(
    async (ticker: string, modelId: string) => {
      const normalizedTicker = ticker.trim().toUpperCase();
      const normalizedModelId = modelId.trim();
      if (!normalizedTicker || !normalizedModelId) return;

      await persistUpdate((prev) => {
        const currentSelected = prev.selectedModels ?? {};
        if (
          Object.prototype.hasOwnProperty.call(currentSelected, normalizedTicker) &&
          currentSelected[normalizedTicker] === normalizedModelId
        ) {
          return null;
        }
        return {
          ...prev,
          selectedModels: {
            ...currentSelected,
            [normalizedTicker]: normalizedModelId,
          },
        };
      }, `Failed to update ${normalizedTicker} valuation model`);
    },
    [persistUpdate],
  );

  const addCandidate = useCallback(
    async (ticker: string) => {
      const normalized = ticker.trim().toUpperCase();
      if (!normalized) return;

      await persistUpdate((prev) => {
        if (prev.candidates.includes(normalized)) return null;
        return {
          ...prev,
          candidates: [...prev.candidates, normalized],
        };
      }, `Failed to add ${normalized} candidate`);
    },
    [persistUpdate],
  );

  const removeCandidate = useCallback(
    async (ticker: string) => {
      const normalized = ticker.trim().toUpperCase();
      if (!normalized) return;

      await persistUpdate((prev) => {
        if (!prev.candidates.includes(normalized)) return null;
        return {
          ...prev,
          candidates: prev.candidates.filter((c) => c !== normalized),
        };
      }, `Failed to remove ${normalized} candidate`);
    },
    [persistUpdate],
  );

  const updateGuardrails = useCallback(
    async (patch: GuardrailsPatch) => {
      await persistUpdate(
        (prev) => ({
          ...prev,
          ...patch,
        }),
        'Failed to update portfolio sizing guardrails',
      );
    },
    [persistUpdate],
  );

  const resetConfig = useCallback(async () => {
    await persistUpdate(
      () => createDefaultConfig(),
      'Failed to reset portfolio management settings',
    );
  }, [persistUpdate]);

  return {
    config,
    isLoading,
    setPositionMode,
    setSelectedModel,
    addCandidate,
    removeCandidate,
    updateGuardrails,
    resetConfig,
  };
}
