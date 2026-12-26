import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import type { JoinRule } from '@/lib/join-syllables/join';

/**
 * The two "Join syllables" settings (lib/join-syllables/join.ts), in
 * milliseconds, 0 for off (the default): "Join syllables less than", a word
 * sung in less than this goes whole, and "Also join if a syllable is under",
 * a word with a syllable shorter than this goes whole.
 */
export const JOIN_SYLLABLES_MAX_MS = 2000;

/** A typed value as a threshold: whole milliseconds from 0 to the maximum, 0 for anything else. */
export function clampJoinThreshold(value: unknown): number {
  const ms = Math.round(Number(value));
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, JOIN_SYLLABLES_MAX_MS) : 0;
}

function msSetting(key: string) {
  let threshold = 0;
  let loaded: Promise<void> | null = null;
  const listeners = new Set<(value: number) => void>();
  const notify = () => listeners.forEach((listener) => listener(threshold));
  const load = () => {
    loaded ??= AsyncStorage.getItem(key).then((stored) => {
      if (stored === null) return;
      const value = clampJoinThreshold(stored);
      if (value !== threshold) { threshold = value; notify(); }
    }).catch(() => {});
    return loaded;
  };
  return {
    set(next: number) {
      const value = clampJoinThreshold(next);
      void AsyncStorage.setItem(key, String(value)).catch(() => {});
      if (value === threshold) return;
      threshold = value;
      notify();
    },
    use(): number {
      const [value, setValue] = useState(threshold);
      useEffect(() => {
        listeners.add(setValue);
        void load().then(() => setValue(threshold));
        return () => { listeners.delete(setValue); };
      }, []);
      return value;
    },
    now(): number {
      void load();
      return threshold;
    },
    onChange(listener: (value: number) => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

const wordSetting = msSetting('kinesync_join_syllables_ms_v1');
const syllableSetting = msSetting('kinesync_join_syllable_min_ms_v1');

/** "Join syllables less than": the word's whole length. */
export const setJoinSyllablesMs = wordSetting.set;
export const useJoinSyllablesMs = wordSetting.use;
/** Outside React (the Android Auto car screen): the setting now, loading it once. */
export const joinSyllablesMs = wordSetting.now;
/** Outside React: told when the setting changes (also once it has loaded). Returns the unsubscribe. */
export const onJoinSyllablesMsChange = wordSetting.onChange;

/** "Also join if a syllable is under": the word's shortest syllable. */
export const setJoinSyllableMinMs = syllableSetting.set;
export const useJoinSyllableMinMs = syllableSetting.use;
export const joinSyllableMinMs = syllableSetting.now;
export const onJoinSyllableMinMsChange = syllableSetting.onChange;

/** Both settings as one rule, in React. */
export function useJoinRule(): Exclude<JoinRule, number> {
  const wordMs = useJoinSyllablesMs();
  const syllableMs = useJoinSyllableMinMs();
  return { wordMs, syllableMs };
}

/** Both settings as one rule, outside React. */
export function joinRuleNow(): Exclude<JoinRule, number> {
  return { wordMs: joinSyllablesMs(), syllableMs: joinSyllableMinMs() };
}
