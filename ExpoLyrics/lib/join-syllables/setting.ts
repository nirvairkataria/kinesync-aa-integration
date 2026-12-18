import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

/**
 * "Join syllables less than" (lib/join-syllables/join.ts): the shortest
 * syllable, in milliseconds, a word keeps split. 0 is off (the default).
 */
const KEY = 'kinesync_join_syllables_ms_v1';
export const JOIN_SYLLABLES_MAX_MS = 2000;
let threshold = 0;
let loaded: Promise<void> | null = null;
const listeners = new Set<(value: number) => void>();

/** A typed value as a threshold: whole milliseconds from 0 to the maximum, 0 for anything else. */
export function clampJoinThreshold(value: unknown): number {
  const ms = Math.round(Number(value));
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, JOIN_SYLLABLES_MAX_MS) : 0;
}

function load() {
  loaded ??= AsyncStorage.getItem(KEY).then((stored) => {
    if (stored === null) return;
    const value = clampJoinThreshold(stored);
    if (value !== threshold) { threshold = value; listeners.forEach((listener) => listener(threshold)); }
  }).catch(() => {});
  return loaded;
}

export function setJoinSyllablesMs(next: number) {
  const value = clampJoinThreshold(next);
  void AsyncStorage.setItem(KEY, String(value)).catch(() => {});
  if (value === threshold) return;
  threshold = value;
  listeners.forEach((listener) => listener(threshold));
}

export function useJoinSyllablesMs(): number {
  const [value, setValue] = useState(threshold);
  useEffect(() => {
    listeners.add(setValue);
    void load().then(() => setValue(threshold));
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

/** Outside React (the Android Auto car screen): the setting now, loading it once. */
export function joinSyllablesMs(): number {
  void load();
  return threshold;
}

/** Outside React: told when the setting changes (also once it has loaded). Returns the unsubscribe. */
export function onJoinSyllablesMsChange(listener: (value: number) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
