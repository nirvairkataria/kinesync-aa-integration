import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import type { AutoTranslateMode } from './detect';

/** "Translate automatically" in the lyrics menu: off by default, saved across launches. */
const KEY = 'kinesync_auto_translate_v1';
let mode: AutoTranslateMode = 'off';
let loaded: Promise<void> | null = null;
const listeners = new Set<(value: AutoTranslateMode) => void>();
const MODES: AutoTranslateMode[] = ['off', 'hindi-urdu', 'not-english'];

function load() {
  loaded ??= AsyncStorage.getItem(KEY).then((stored) => {
    if (!stored || !MODES.includes(stored as AutoTranslateMode) || stored === mode) return;
    mode = stored as AutoTranslateMode;
    listeners.forEach((listener) => listener(mode));
  }).catch(() => {});
  return loaded;
}

export function setAutoTranslateMode(next: AutoTranslateMode) {
  void AsyncStorage.setItem(KEY, next).catch(() => {});
  if (next === mode) return;
  mode = next;
  listeners.forEach((listener) => listener(mode));
}

export function useAutoTranslateMode(): AutoTranslateMode {
  const [value, setValue] = useState(mode);
  useEffect(() => {
    listeners.add(setValue);
    void load().then(() => setValue(mode));
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

/** Outside React: the setting now, loading it once. */
export function autoTranslateMode(): AutoTranslateMode {
  void load();
  return mode;
}

/** Outside React: told when the setting changes (also once it has loaded). Returns the unsubscribe. */
export function onAutoTranslateModeChange(listener: (value: AutoTranslateMode) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
