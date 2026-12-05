import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { User } from 'firebase/auth';
import { collection, onSnapshot, doc, setDoc, deleteDoc } from 'firebase/firestore';
import { toast } from 'sonner';
import { db } from '../firebase';
import type { ExitMultipleType, SavedValuation, ValuationModelType } from '../types';
import {
  getValuationModelLabel,
  isExitMultipleType,
  normalizeSavedValuation,
  toValuationDocId,
} from '../lib/valuationMath';

function sanitizeValuationDocId(raw: string): string {
  const trimmed = raw.trim().replace(/\//g, '-');
  if (!trimmed) return '';
  const exitIdx = trimmed.toLowerCase().indexOf('__exit-');
  if (exitIdx !== -1) {
    const prefix = trimmed.slice(0, exitIdx).toUpperCase();
    const suffix = trimmed.slice(exitIdx).toLowerCase();
    return `${prefix}${suffix}`;
  }
  return trimmed.toUpperCase();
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

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        out[key] = stripUndefinedDeep(val);
      }
    }
    return out as T;
  }
  return value;
}

export function useValuations(user: User | null): {
  valuations: Record<string, SavedValuation>;
  valuationsList: SavedValuation[];
  valuationsById: Record<string, SavedValuation>;
  valuationsByTicker: Record<string, SavedValuation[]>;
  isLoading: boolean;
  saveValuation: (valuation: Omit<SavedValuation, 'updatedAt'>) => Promise<string>;
  deleteValuation: (docIdOrTicker: string) => Promise<void>;
} {
  const [valuationsList, setValuationsList] = useState<SavedValuation[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!user) {
      setValuationsList([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const unsub = onSnapshot(
      collection(db, 'users', user.uid, 'valuations'),
      (snap) => {
        const list: SavedValuation[] = snap.docs
          .map((d) => normalizeSavedValuation(d.id, d.data() as SavedValuation))
          .sort(compareSavedValuationsNewestFirst);
        setValuationsList(list);
        setIsLoading(false);
      },
      (err) => {
        console.error('Firestore error (valuations):', err);
        setIsLoading(false);
      },
    );

    return () => unsub();
  }, [user]);

  const { valuations, valuationsById, valuationsByTicker } = useMemo(() => {
    const primary: Record<string, SavedValuation> = {};
    const byId: Record<string, SavedValuation> = {};
    const byTicker: Record<string, SavedValuation[]> = {};

    for (const saved of valuationsList) {
      if (saved.id) {
        byId[saved.id] = saved;
      }
      const ticker = saved.ticker;
      if (ticker) {
        if (!Object.prototype.hasOwnProperty.call(byTicker, ticker)) {
          byTicker[ticker] = [];
        }
        byTicker[ticker].push(saved);
        if (!Object.prototype.hasOwnProperty.call(primary, ticker)) {
          primary[ticker] = saved;
        }
      }
    }

    return {
      valuations: primary,
      valuationsById: byId,
      valuationsByTicker: byTicker,
    };
  }, [valuationsList]);

  const valuationsByIdRef = useRef<Record<string, SavedValuation>>(valuationsById);
  valuationsByIdRef.current = valuationsById;

  const saveValuation = useCallback(
    async (valuation: Omit<SavedValuation, 'updatedAt'>): Promise<string> => {
      if (!user) return '';
      const normalizedTicker =
        typeof valuation.ticker === 'string' ? valuation.ticker.trim().toUpperCase() : '';
      if (!normalizedTicker) return '';

      const rawId = typeof valuation.id === 'string' ? sanitizeValuationDocId(valuation.id) : '';
      const initialModelType: ValuationModelType =
        valuation.modelType === 'exit-multiple' ? 'exit-multiple' : 'dcf';
      const initialExitMultipleType: ExitMultipleType | undefined =
        initialModelType === 'exit-multiple'
          ? isExitMultipleType(valuation.exitMultipleType)
            ? valuation.exitMultipleType
            : isExitMultipleType(valuation.exitMultiples?.multipleType)
              ? valuation.exitMultiples.multipleType
              : 'ev-fcf'
          : undefined;
      const docId =
        rawId || toValuationDocId(normalizedTicker, initialModelType, initialExitMultipleType);

      const normalizedMeta = normalizeSavedValuation(docId, {
        ...valuation,
        ticker: normalizedTicker,
        updatedAt: '',
      });
      const modelType: ValuationModelType = normalizedMeta.modelType ?? 'dcf';
      const exitMultipleType: ExitMultipleType | undefined = normalizedMeta.exitMultipleType;

      const safeScenarios =
        valuation.scenarios &&
        typeof valuation.scenarios === 'object' &&
        !Array.isArray(valuation.scenarios)
          ? valuation.scenarios
          : ({} as SavedValuation['scenarios']);
      const safeExitMultiples =
        valuation.exitMultiples &&
        typeof valuation.exitMultiples === 'object' &&
        !Array.isArray(valuation.exitMultiples)
          ? valuation.exitMultiples
          : ({} as SavedValuation['exitMultiples']);

      const baseFairValue =
        typeof valuation.baseFairValue === 'number' && Number.isFinite(valuation.baseFairValue)
          ? valuation.baseFairValue
          : null;
      const priceAtSave =
        typeof valuation.priceAtSave === 'number' && Number.isFinite(valuation.priceAtSave)
          ? valuation.priceAtSave
          : null;

      const payload = stripUndefinedDeep<SavedValuation>({
        ...valuation,
        id: docId,
        ticker: normalizedTicker,
        modelType,
        exitMultipleType,
        scenarios: safeScenarios,
        exitMultiples: safeExitMultiples,
        baseFairValue,
        priceAtSave,
        updatedAt: new Date().toISOString(),
      });

      const modelLabel = getValuationModelLabel({ modelType, exitMultipleType });

      try {
        await setDoc(doc(db, 'users', user.uid, 'valuations', docId), payload);
        toast.success(`Saved ${normalizedTicker} ${modelLabel} model`);
        return docId;
      } catch (err) {
        console.error('Failed to save valuation:', err);
        toast.error(`Failed to save ${normalizedTicker} ${modelLabel} model`);
        throw err;
      }
    },
    [user],
  );

  const deleteValuation = useCallback(
    async (docIdOrTicker: string): Promise<void> => {
      if (!user) return;
      if (typeof docIdOrTicker !== 'string') return;
      const docId = sanitizeValuationDocId(docIdOrTicker);
      if (!docId) return;

      const existing = Object.prototype.hasOwnProperty.call(valuationsByIdRef.current, docId)
        ? valuationsByIdRef.current[docId]
        : null;
      const parsed = existing ?? normalizeSavedValuation(docId, { ticker: '' } as SavedValuation);
      const displayTicker = parsed.ticker || docId;
      const modelLabel = getValuationModelLabel(parsed);

      try {
        await deleteDoc(doc(db, 'users', user.uid, 'valuations', docId));
        toast.success(`Deleted ${displayTicker} ${modelLabel} model`);
      } catch (err) {
        console.error('Failed to delete valuation:', err);
        toast.error(`Failed to delete ${displayTicker} ${modelLabel} model`);
        throw err;
      }
    },
    [user],
  );

  return {
    valuations,
    valuationsList,
    valuationsById,
    valuationsByTicker,
    isLoading,
    saveValuation,
    deleteValuation,
  };
}
