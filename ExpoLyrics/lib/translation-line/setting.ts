import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

/**
 * "Translation lighting": the Rust renderer lights a translation word by word
 * (spread over the sung words), or, with this on, the whole translated line
 * at once with the line's own fill. Translated words rarely match the sung
 * ones one to one. Off (word by word, as upstream) by default.
 */
const KEY = 'kinesync_translation_whole_line_v1';
let enabled = false;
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

export function setTranslationWholeLine(next: boolean) {
  void AsyncStorage.setItem(KEY, next ? '1' : '0').catch(() => {});
  if (next === enabled) return;
  enabled = next;
  listeners.forEach((listener) => listener(enabled));
}

export function useTranslationWholeLine(): boolean {
  const [value, setValue] = useState(enabled);
  useEffect(() => {
    listeners.add(setValue);
    void load().then(() => setValue(enabled));
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

/** Outside React (the Android Auto car screen): the setting now, loading it once. */
export function translationWholeLineEnabled(): boolean {
  void load();
  return enabled;
}

/** Outside React: told when the setting changes (also once it has loaded). Returns the unsubscribe. */
export function onTranslationWholeLineChange(listener: (value: boolean) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
