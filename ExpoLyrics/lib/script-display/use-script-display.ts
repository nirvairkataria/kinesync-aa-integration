import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useMemo, useState } from 'react';
import { acceptLine, convertible, convertWords, needsRetry, type ScriptTarget } from '@/lib/hindi-script';
import { getMobileLyricsSettings } from '@/lib/mobile-lyrics-settings';
import { alreadyMixed, lineVoices, respellLine, songTarget, syllableWords } from '@/lib/script-display/lyric-words';
import { setScriptDisplayStatus, useBilingualMode, type BilingualMode } from '@/lib/script-display/setting';
import type { LyricLine } from '@/types/bridge';

/**
 * The lyrics as the "Bilingual songs" setting shows them. Only the displayed
 * text changes: the store, the vault, exports and Sync Studio keep the
 * original. "Original", and songs with no Hindi, come back unchanged.
 *
 * Mixed shows Hindi in Devanagari and English in English letters, whichever
 * script the song is written in: a Devanagari song gets its English words in
 * English letters, a romanized (Hinglish) song gets its Hindi words in
 * Devanagari. Romanized shows everything in Latin letters.
 *
 * Each voice (a run of words) is converted once per mode and remembered on
 * the device, so a song asks Gemini only the first time. Until the answer
 * comes, and where it is not safe (lib/hindi-script.ts), the original shows.
 */
// v3: lines saved as done while unconverted under earlier checks are asked again.
// v4: answers made with the whole song as context (older ones could read एंड as "end" in "and then").
const CACHE_KEY = 'kinesync_script_display_v4';
const CACHE_LIMIT = 4000;

/** words joined by spaces, per target -> the words to show (the same words when the line stays). */
const cache = new Map<string, string[]>();
/** Voices being asked about right now (lyrics update several times as translations arrive). */
const pending = new Set<string>();
/** Answers that still looked unconverted: used for now, not saved, so the next app start asks again. */
const unsaved = new Set<string>();
let cacheLoaded: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * Bumped when a target's instructions change, so its saved answers are asked again
 * (devanagari 2: chandrabindu. 3, english 2, roman 2: whole-sentence reading, proper nouns, Punjabi in Gurmukhi).
 */
const TARGET_VERSION: Record<ScriptTarget, string> = { english: 'english2', roman: 'roman2', devanagari: 'devanagari3' };
const keyOf = (target: ScriptTarget, words: string[]) => `${TARGET_VERSION[target]}\u0000${words.join(' ')}`;

function loadCache() {
  // Earlier answers may include lines saved as done while unconverted: start over.
  if (!cacheLoaded) void AsyncStorage.multiRemove(['kinesync_script_display_v1', 'kinesync_script_display_v2', 'kinesync_script_display_v3']).catch(() => {});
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
    const entries = Array.from(cache.entries()).filter(([key]) => !unsaved.has(key)).slice(-CACHE_LIMIT);
    void AsyncStorage.setItem(CACHE_KEY, JSON.stringify(entries)).catch(() => {});
  }, 1000);
}

/** The Gemini key used for translations on this phone (settings, then the build's environment). */
async function geminiKey() {
  const settings = await getMobileLyricsSettings().catch(() => null);
  return String(settings?.geminiApiKey || process.env.EXPO_PUBLIC_GEMINI_API_KEY || '').trim();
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

/** Called whenever answers are loaded or arrive, so whatever shows the lyrics (phone, car) redraws. */
const answerListeners = new Set<() => void>();
export function onScriptAnswers(listener: () => void) {
  answerListeners.add(listener);
  return () => { answerListeners.delete(listener); };
}
const announce = () => answerListeners.forEach((listener) => listener());

/**
 * Ask Gemini for the lines of `lyrics` not converted yet for `mode`, and say
 * how it goes under the setting. Shared by the phone's lyrics and the car
 * screen; a voice already being asked about is not asked twice.
 */
export async function convertScript(lyrics: LyricLine[], mode: BilingualMode, track: { title?: string; artist?: string } | null | undefined,
  isCancelled: () => boolean = () => false) {
  const target = songTarget(lyrics, mode);
  if (mode === 'original') { setScriptDisplayStatus(''); return; }
  if (!target) {
    setScriptDisplayStatus(!lyrics.length ? '' : mode === 'mixed' && alreadyMixed(lyrics)
      ? 'This song is already Mixed (Hindi in Devanagari, English in English letters), so it shows as it is.'
      : mode === 'mixed'
      ? 'This song has no Hindi (in Devanagari or Hinglish), so it shows as it is.'
      : 'This song has no Hindi in Devanagari, so it shows as it is.');
    return;
  }
  await loadCache();
  if (isCancelled()) return;
  announce();
  const wanted = missing(lyrics, target);
  if (!wanted.size) { if (!pending.size) setScriptDisplayStatus('This song is converted.'); return; }
  const key = await geminiKey();
  if (isCancelled()) return;
  if (!key) { setScriptDisplayStatus('Needs a Gemini API key on this phone: Settings > Gemini API Key (the one used for translations).'); return; }
  const keys = Array.from(wanted.keys());
  const lines = Array.from(wanted.values());
  keys.forEach((entry) => pending.add(entry));
  setScriptDisplayStatus(`Converting ${lines.length} ${lines.length === 1 ? 'line' : 'lines'} with Gemini…`);
  try {
    // The whole song, in order, as context for every line asked about.
    const songLines = lyrics.flatMap((line) => lineVoices(line).map((voice) => syllableWords(voice).map((token) => token.text).join(' ')))
      .filter((text) => text.trim());
    const context = { title: track?.title, artist: track?.artist, lyrics: songLines };
    const answers = await convertWords(lines, target, key, context);
    const accepted = lines.map((words, i) => acceptLine(words, answers[i], target));
    // Lines that came back missing or still unconverted are asked once more,
    // a few at a time and with the stronger model first.
    const retry = accepted.flatMap((words, i) => (needsRetry(words, target) ? [i] : []));
    if (retry.length && !isCancelled()) {
      setScriptDisplayStatus(`Checking ${retry.length} ${retry.length === 1 ? 'line' : 'lines'} again…`);
      const second = await convertWords(retry.map((i) => lines[i]), target, key, context, { careful: true }).catch(() => []);
      retry.forEach((i, n) => {
        const again = acceptLine(lines[i], second[n], target);
        if (again && (!accepted[i] || !needsRetry(again, target))) accepted[i] = again;
      });
    }
    let left = 0;
    keys.forEach((entry, i) => {
      const still = needsRetry(accepted[i], target);
      if (still) { left++; unsaved.add(entry); } else unsaved.delete(entry);
      cache.set(entry, accepted[i] ?? lines[i]);
    });
    saveCache();
    setScriptDisplayStatus(left ? `Converted. ${left} ${left === 1 ? 'line' : 'lines'} could not be converted yet and will be tried again next time.` : 'This song is converted.');
    // Saved answers are shared: every view redraws with them, even if this one was left.
    announce();
  } catch (error) {
    // The original stays, and it is tried again next time.
    setScriptDisplayStatus(`Could not convert: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    keys.forEach((entry) => pending.delete(entry));
  }
}

/** The lyrics as the setting shows them right now, from the answers known so far (no request). */
export function scriptDisplayNow(lyrics: LyricLine[], mode: BilingualMode): LyricLine[] {
  const target = songTarget(lyrics, mode);
  return target ? displayLyrics(lyrics, target) : lyrics;
}

export function useScriptDisplay(lyrics: LyricLine[], track?: { title?: string; artist?: string } | null): LyricLine[] {
  const mode = useBilingualMode();
  const target = useMemo(() => songTarget(lyrics, mode), [lyrics, mode]);
  const relevant = target != null;
  // Bumped when answers arrive, to redraw with them.
  const [version, setVersion] = useState(0);
  useEffect(() => onScriptAnswers(() => setVersion((value) => value + 1)), []);

  useEffect(() => {
    let cancelled = false;
    void convertScript(lyrics, mode, track, () => cancelled);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyrics, mode, target, track?.title, track?.artist]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (relevant && target ? displayLyrics(lyrics, target) : lyrics), [lyrics, relevant, target, version]);
}
