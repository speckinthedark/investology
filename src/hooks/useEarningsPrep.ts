import { useState, useEffect, useCallback, useRef } from 'react';
import { User } from 'firebase/auth';
import { collection, onSnapshot, doc, setDoc, deleteDoc } from 'firebase/firestore';
import { toast } from 'sonner';
import { db } from '../firebase';
import { compareQuarterKeys } from '../lib/earningsGrade';
import { EarningsThesis, EarningsScorecard, SaveScorecardInput } from '../types';

function toDocId(ticker: string): string {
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

export function useEarningsPrep(user: User | null): {
  theses: Record<string, EarningsThesis>;
  scorecards: EarningsScorecard[];
  isLoading: boolean;
  saveThesis: (ticker: string, thesis: string) => Promise<void>;
  saveScorecard: (input: SaveScorecardInput) => Promise<void>;
  deleteScorecard: (id: string) => Promise<void>;
} {
  const [theses, setTheses] = useState<Record<string, EarningsThesis>>({});
  const [scorecards, setScorecards] = useState<EarningsScorecard[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const scorecardsRef = useRef<EarningsScorecard[]>([]);

  const uid = user?.uid ?? null;

  useEffect(() => {
    if (!uid) {
      setTheses({});
      setScorecards([]);
      scorecardsRef.current = [];
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    let thesesReady = false;
    let scorecardsReady = false;
    const markReady = () => {
      if (thesesReady && scorecardsReady) {
        setIsLoading(false);
      }
    };

    const unsubTheses = onSnapshot(
      collection(db, 'users', uid, 'earningsTheses'),
      (snap) => {
        const next: Record<string, EarningsThesis> = {};
        for (const d of snap.docs) {
          const data = d.data() as EarningsThesis;
          const key = (
            typeof data.ticker === 'string' && data.ticker.trim()
              ? data.ticker
              : d.id
          )
            .trim()
            .toUpperCase();
          next[key] = { ...data, ticker: key };
        }
        setTheses(next);
        thesesReady = true;
        markReady();
      },
      (err) => {
        console.error('Firestore error (earningsTheses):', err);
        thesesReady = true;
        markReady();
      },
    );

    const unsubScorecards = onSnapshot(
      collection(db, 'users', uid, 'earningsScorecards'),
      (snap) => {
        const next = snap.docs
          .map((d) => {
            const data = d.data() as Omit<EarningsScorecard, 'id'>;
            const normalizedTicker =
              typeof data.ticker === 'string' && data.ticker.trim()
                ? data.ticker.trim().toUpperCase()
                : data.ticker;
            return {
              ...data,
              ticker: normalizedTicker,
              id: d.id,
            } as EarningsScorecard;
          })
          .sort((a, b) => {
            const quarterDiff = compareQuarterKeys(a.quarter ?? '', b.quarter ?? '');
            if (quarterDiff !== 0) return quarterDiff;
            return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
          });
        scorecardsRef.current = next;
        setScorecards(next);
        scorecardsReady = true;
        markReady();
      },
      (err) => {
        console.error('Firestore error (earningsScorecards):', err);
        scorecardsReady = true;
        markReady();
      },
    );

    return () => {
      unsubTheses();
      unsubScorecards();
    };
  }, [uid]);

  const saveThesis = useCallback(
    async (ticker: string, thesis: string) => {
      if (!uid) return;
      const normalized = ticker.trim().toUpperCase();
      if (!normalized) return;

      const payload: EarningsThesis = {
        ticker: normalized,
        thesis: thesis.trim(),
        updatedAt: new Date().toISOString(),
      };

      try {
        await setDoc(doc(db, 'users', uid, 'earningsTheses', toDocId(normalized)), payload);
        toast.success(`Saved ${normalized} thesis`);
      } catch (err) {
        console.error('Failed to save earnings thesis:', err);
        toast.error(`Failed to save ${normalized} thesis`);
        throw err;
      }
    },
    [uid],
  );

  const saveScorecard = useCallback(
    async (input: SaveScorecardInput) => {
      if (!uid) return;
      const normalized = input.ticker.trim().toUpperCase();
      const quarter = input.quarter.trim();
      if (!normalized || !quarter) return;

      const docId = `${toDocId(normalized)}_${quarter}`;
      const existing = scorecardsRef.current.find((s) => s.id === docId);
      const now = new Date().toISOString();

      const payload = stripUndefinedDeep<Omit<EarningsScorecard, 'id'>>({
        ...input,
        ticker: normalized,
        quarter,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });

      try {
        await setDoc(doc(db, 'users', uid, 'earningsScorecards', docId), payload);
        toast.success(`Saved ${normalized} ${quarter} scorecard`);
      } catch (err) {
        console.error('Failed to save earnings scorecard:', err);
        toast.error(`Failed to save ${normalized} ${quarter} scorecard`);
        throw err;
      }
    },
    [uid],
  );

  const deleteScorecard = useCallback(
    async (id: string) => {
      if (!uid || !id.trim()) return;
      try {
        await deleteDoc(doc(db, 'users', uid, 'earningsScorecards', id));
        toast.success('Scorecard deleted');
      } catch (err) {
        console.error('Failed to delete earnings scorecard:', err);
        toast.error('Failed to delete scorecard');
        throw err;
      }
    },
    [uid],
  );

  return {
    theses,
    scorecards,
    isLoading,
    saveThesis,
    saveScorecard,
    deleteScorecard,
  };
}
