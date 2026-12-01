import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

/**
 * "Bilingual songs" display setting, for songs with Hindi in Devanagari:
 * - 'original': lyrics as the source gives them.
 * - 'mixed': Hindi in Devanagari, English words in English letters.
 * - 'roman': everything in Latin letters (Hindi in Hinglish spelling).
 */
export type BilingualMode = 'original' | 'mixed' | 'roman';

const KEY = 'kinesync_bilingual_mode_v1';
let mode: BilingualMode = 'original';
let loaded: Promise<void> | null = null;
const listeners = new Set<(value: BilingualMode) => void>();
const valid = (value: unknown): value is BilingualMode => value === 'original' || value === 'mixed' || value === 'roman';

function load() {
  loaded ??= AsyncStorage.getItem(KEY).then((stored) => {
    if (valid(stored) && stored !== mode) { mode = stored; listeners.forEach((listener) => listener(mode)); }
  }).catch(() => {});
  return loaded;
}

export function setBilingualMode(next: BilingualMode) {
  void AsyncStorage.setItem(KEY, next).catch(() => {});
  if (next === mode) return;
  mode = next;
  listeners.forEach((listener) => listener(mode));
}

/** The chosen mode right now, for code outside React (the car screen). Call loadBilingualMode first. */
export const getBilingualMode = () => mode;
/** Reads the saved mode; resolves once it is known. */
export const loadBilingualMode = () => load();
/** Called whenever the mode changes; returns the way to stop. */
export function onBilingualModeChange(listener: (value: BilingualMode) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The chosen mode, saved across launches. */
export function useBilingualMode(): BilingualMode {
  const [value, setValue] = useState(mode);
  useEffect(() => {
    listeners.add(setValue);
    void load().then(() => setValue(mode));
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

/** What the display is doing, for a line under the setting (empty when there is nothing to say). */
let status = '';
const statusListeners = new Set<(value: string) => void>();

export function setScriptDisplayStatus(next: string) {
  if (next === status) return;
  status = next;
  statusListeners.forEach((listener) => listener(status));
}

export function useScriptDisplayStatus(): string {
  const [value, setValue] = useState(status);
  useEffect(() => {
    statusListeners.add(setValue);
    setValue(status);
    return () => { statusListeners.delete(setValue); };
  }, []);
  return value;
}
