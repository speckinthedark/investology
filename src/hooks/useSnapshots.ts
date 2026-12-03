import { useCallback, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import { toast } from 'sonner';
import { db } from '../firebase';
import { PortfolioSnapshot } from '../types';

interface CaptureSnapshotResponse {
  status: 'captured' | 'already_recorded' | 'skipped';
  reason?: string;
  snapshot?: PortfolioSnapshot;
}

export function useSnapshots(user: User | null): {
  snapshots: PortfolioSnapshot[];
  isLoading: boolean;
  isCapturing: boolean;
  captureSnapshot: () => Promise<void>;
} {
  const [snapshots, setSnapshots] = useState<PortfolioSnapshot[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(user));
  const [isCapturing, setIsCapturing] = useState(false);
  const capturingRef = useRef(false);

  useEffect(() => {
    if (!user) {
      setSnapshots([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const snapshotsQuery = query(
      collection(db, 'users', user.uid, 'snapshots'),
      orderBy('date', 'asc'),
    );

    const unsub = onSnapshot(
      snapshotsQuery,
      (snap) => {
        setSnapshots(
          snap.docs.map((d) => ({
            ...(d.data() as PortfolioSnapshot),
            date: (d.data() as Partial<PortfolioSnapshot>).date ?? d.id,
          })),
        );
        setIsLoading(false);
      },
      (err) => {
        console.error('Firestore error (snapshots):', err);
        setIsLoading(false);
      },
    );

    return () => unsub();
  }, [user]);

  const captureSnapshot = useCallback(async () => {
    if (!user || capturingRef.current) return;

    capturingRef.current = true;
    setIsCapturing(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/snapshots/capture', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!res.ok) {
        let message = 'Failed to capture snapshot';
        try {
          const errBody = (await res.json()) as { error?: string };
          if (errBody?.error) message = errBody.error;
        } catch {
          // keep default message when error body is not JSON
        }
        toast.error(message);
        return;
      }

      const data = (await res.json()) as CaptureSnapshotResponse;
      if (data.status === 'captured') {
        const dateLabel = data.snapshot?.date ?? 'latest close';
        toast.success(`Snapshot saved for ${dateLabel}`);
      } else if (data.status === 'already_recorded') {
        const dateLabel = data.snapshot?.date ?? 'latest close';
        toast.info(`Official market close (${dateLabel}) already recorded`);
      } else if (data.status === 'skipped') {
        toast.info(
          data.reason === 'empty_portfolio'
            ? 'Snapshot skipped: portfolio is empty'
            : 'Snapshot skipped',
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to capture snapshot');
    } finally {
      capturingRef.current = false;
      setIsCapturing(false);
    }
  }, [user]);

  return {
    snapshots,
    isLoading,
    isCapturing,
    captureSnapshot,
  };
}
