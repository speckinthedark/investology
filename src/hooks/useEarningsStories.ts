import { useState, useEffect } from 'react';
import { User } from 'firebase/auth';
import {
  collection, onSnapshot, doc, setDoc, deleteDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import { toast } from 'sonner';
import { EarningsStory, SaveStoryInput } from '../types';

export function useEarningsStories(user: User | null) {
  const [stories, setStories] = useState<EarningsStory[]>([]);

  useEffect(() => {
    if (!user) {
      setStories([]);
      return;
    }

    const unsub = onSnapshot(
      collection(db, 'users', user.uid, 'earningsStories'),
      (snap) => setStories(snap.docs.map((d) => ({ id: d.id, ...d.data() } as EarningsStory))),
      (err) => console.error('Firestore error (earningsStories):', err)
    );

    return () => unsub();
  }, [user]);

  const saveStory = async (story: SaveStoryInput) => {
    if (!user) return;
    const now = new Date().toISOString();
    const ref = story.id
      ? doc(db, 'users', user.uid, 'earningsStories', story.id)
      : doc(collection(db, 'users', user.uid, 'earningsStories'));
    const existing = stories.find((s) => s.id === story.id);
    const sanitizedMetrics = story.metrics.map((metric) =>
      Object.fromEntries(
        Object.entries(metric).filter(([, val]) => val !== undefined),
      ),
    );
    try {
      await setDoc(ref, {
        ticker: story.ticker,
        title: story.title,
        question: story.question,
        metrics: sanitizedMetrics,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
      toast.success('Story saved');
    } catch (err) {
      toast.error('Failed to save story');
      throw err;
    }
  };

  const deleteStory = async (id: string) => {
    if (!user) return;
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'earningsStories', id));
      toast.success('Story deleted');
    } catch (err) {
      toast.error('Failed to delete story');
      throw err;
    }
  };

  return { stories, saveStory, deleteStory };
}
