import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

/**
 * "Hold lrc.red lines" (lib/line-hold/hold-lines.ts), on by default, saved
 * across launches. A toggle so the difference can be compared on real songs.
 */
const KEY = 'kinesync_hold_lrc_red_lines_v1';
let enabled = true;
let loaded: Promise<void> | null = null;
const listeners = new Set<(value: boolean) => void>();

function load() {
  loaded ??= AsyncStorage.getItem(KEY).then((stored) => {
    if (stored === null) return;
    const value = stored === '1';
    if (value !== enabled) { enabled = value; listeners.forEach((listener) => listener(enabled)); }
  }).catch(() => {});
  return loaded;
}

export function setHoldLrcRedLines(next: boolean) {
  void AsyncStorage.setItem(KEY, next ? '1' : '0').catch(() => {});
  if (next === enabled) return;
  enabled = next;
  listeners.forEach((listener) => listener(enabled));
}

export function useHoldLrcRedLines(): boolean {
  const [value, setValue] = useState(enabled);
  useEffect(() => {
    listeners.add(setValue);
    void load().then(() => setValue(enabled));
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

/** Outside React (the Android Auto car screen): the setting now, loading it once. */
export function holdLrcRedLinesEnabled(): boolean {
  void load();
  return enabled;
}

/** Outside React: told when the setting changes (also once it has loaded). Returns the unsubscribe. */
export function onHoldLrcRedLinesChange(listener: (value: boolean) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
