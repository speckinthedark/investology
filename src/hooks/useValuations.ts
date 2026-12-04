import { useState, useEffect, useCallback } from 'react';
import { User } from 'firebase/auth';
import { collection, onSnapshot, doc, setDoc, deleteDoc } from 'firebase/firestore';
import { toast } from 'sonner';
import { db } from '../firebase';
import { SavedValuation } from '../types';

function toValuationDocId(ticker: string): string {
  return ticker.trim().toUpperCase().replace(/\//g, '-');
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
  isLoading: boolean;
  saveValuation: (valuation: Omit<SavedValuation, 'updatedAt'>) => Promise<void>;
  deleteValuation: (ticker: string) => Promise<void>;
} {
  const [valuations, setValuations] = useState<Record<string, SavedValuation>>({});
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!user) {
      setValuations({});
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const unsub = onSnapshot(
      collection(db, 'users', user.uid, 'valuations'),
      (snap) => {
        const next: Record<string, SavedValuation> = {};
        for (const d of snap.docs) {
          const data = d.data() as SavedValuation;
          const key = (typeof data.ticker === 'string' && data.ticker.trim()
            ? data.ticker
            : d.id
          )
            .trim()
            .toUpperCase();
          next[key] = { ...data, ticker: key };
        }
        setValuations(next);
        setIsLoading(false);
      },
      (err) => {
        console.error('Firestore error (valuations):', err);
        setIsLoading(false);
      },
    );

    return () => unsub();
  }, [user]);

  const saveValuation = useCallback(
    async (valuation: Omit<SavedValuation, 'updatedAt'>) => {
      if (!user) return;
      const normalizedTicker = valuation.ticker.trim().toUpperCase();
      if (!normalizedTicker) return;

      const docId = toValuationDocId(normalizedTicker);
      const payload = stripUndefinedDeep<SavedValuation>({
        ...valuation,
        ticker: normalizedTicker,
        baseFairValue: valuation.baseFairValue ?? null,
        priceAtSave: valuation.priceAtSave ?? null,
        updatedAt: new Date().toISOString(),
      });

      try {
        await setDoc(doc(db, 'users', user.uid, 'valuations', docId), payload);
        toast.success(`Saved ${normalizedTicker} valuation model`);
      } catch (err) {
        console.error('Failed to save valuation:', err);
        toast.error(`Failed to save ${normalizedTicker} valuation`);
        throw err;
      }
    },
    [user],
  );

  const deleteValuation = useCallback(
    async (ticker: string) => {
      if (!user) return;
      const normalizedTicker = ticker.trim().toUpperCase();
      if (!normalizedTicker) return;

      const docId = toValuationDocId(normalizedTicker);
      try {
        await deleteDoc(doc(db, 'users', user.uid, 'valuations', docId));
        toast.success(`Deleted ${normalizedTicker} valuation model`);
      } catch (err) {
        console.error('Failed to delete valuation:', err);
        toast.error(`Failed to delete ${normalizedTicker} valuation`);
        throw err;
      }
    },
    [user],
  );

  return { valuations, isLoading, saveValuation, deleteValuation };
}
