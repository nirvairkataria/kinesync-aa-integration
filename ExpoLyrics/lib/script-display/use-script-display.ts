import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useMemo, useState } from 'react';
import { acceptLine, convertible, convertWords, type ScriptTarget } from '@/lib/hindi-script';
import { getCachedMobileLyricsSettings } from '@/lib/mobile-lyrics-settings';
import { hasDevanagari, lineVoices, respellLine, syllableWords } from '@/lib/script-display/lyric-words';
import { useBilingualMode, type BilingualMode } from '@/lib/script-display/setting';
import type { LyricLine } from '@/types/bridge';

/**
 * The lyrics as the "Bilingual songs" setting shows them. Only the displayed
 * text changes: the store, the vault, exports and Sync Studio keep the
 * original. Songs without Devanagari, and "Original", come back unchanged.
 *
 * Each voice (a run of words) is converted once per mode and remembered on
 * the device, so a song asks Gemini only the first time. Until the answer
 * comes, and where it is not safe (lib/hindi-script.ts), the original shows.
 */
const TARGET: Record<Exclude<BilingualMode, 'original'>, ScriptTarget> = { mixed: 'english', roman: 'roman' };
const CACHE_KEY = 'kinesync_script_display_v1';
const CACHE_LIMIT = 4000;

/** words joined by spaces, per target -> the words to show (the same words when the line stays). */
const cache = new Map<string, string[]>();
/** Voices being asked about right now (lyrics update several times as translations arrive). */
const pending = new Set<string>();
let cacheLoaded: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const keyOf = (target: ScriptTarget, words: string[]) => `${target}\u0000${words.join(' ')}`;

function loadCache() {
  cacheLoaded ??= AsyncStorage.getItem(CACHE_KEY).then((stored) => {
    if (!stored) return;
    for (const [key, words] of JSON.parse(stored) as [string, string[]][]) if (!cache.has(key)) cache.set(key, words);
  }).catch(() => {});
  return cacheLoaded;
}

function saveCache() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    // Keep the newest entries.
    const entries = Array.from(cache.entries()).slice(-CACHE_LIMIT);
    void AsyncStorage.setItem(CACHE_KEY, JSON.stringify(entries)).catch(() => {});
  }, 1000);
}

/** The voices of the lyrics that have words to convert and no answer yet. */
function missing(lyrics: LyricLine[], target: ScriptTarget) {
  const out = new Map<string, string[]>();
  for (const line of lyrics) for (const voice of lineVoices(line)) {
    const words = syllableWords(voice).map((token) => token.text);
    const key = keyOf(target, words);
    if (words.some((word) => convertible(word, target)) && !cache.has(key) && !pending.has(key)) out.set(key, words);
  }
  return out;
}

/** Shown lyrics for a mode, from what is known so far. */
export function displayLyrics(lyrics: LyricLine[], target: ScriptTarget): LyricLine[] {
  let changed = false;
  const out = lyrics.map((line) => {
    const next = respellLine(line, (words) => cache.get(keyOf(target, words)) ?? null);
    if (next !== line) changed = true;
    return next;
  });
  return changed ? out : lyrics;
}

export function useScriptDisplay(lyrics: LyricLine[], track?: { title?: string; artist?: string } | null): LyricLine[] {
  const mode = useBilingualMode();
  const target = mode === 'original' ? null : TARGET[mode];
  const relevant = target != null && hasDevanagari(lyrics);
  // Bumped when answers arrive, to redraw with them.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!relevant || !target) return;
    let cancelled = false;
    void (async () => {
      await loadCache();
      if (cancelled) return;
      setVersion((value) => value + 1);
      const wanted = missing(lyrics, target);
      if (!wanted.size) return;
      const keys = Array.from(wanted.keys());
      const lines = Array.from(wanted.values());
      keys.forEach((key) => pending.add(key));
      try {
        const answers = await convertWords(lines, target, getCachedMobileLyricsSettings().geminiApiKey, { title: track?.title, artist: track?.artist });
        // Unsafe answers are remembered as "keep", so the line is not asked again.
        keys.forEach((key, i) => cache.set(key, acceptLine(lines[i], answers[i], target) ?? lines[i]));
        saveCache();
        if (!cancelled) setVersion((value) => value + 1);
      } catch {
        // No key or no answer: the original stays, and it is tried again next time.
      } finally {
        keys.forEach((key) => pending.delete(key));
      }
    })();
    return () => { cancelled = true; };
  }, [lyrics, relevant, target, track?.title, track?.artist]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (relevant && target ? displayLyrics(lyrics, target) : lyrics), [lyrics, relevant, target, version]);
}
