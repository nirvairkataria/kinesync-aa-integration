/**
 * "Translate automatically": once a song's lyrics have settled, translate them
 * when the setting covers the song's language (lib/auto-translate/detect.ts).
 * A request can be lost without failing: a lyrics refresh that starts after it
 * (the Spotify ID arriving, say) drops its answer. So a song is asked again,
 * once its lyrics settle, while it still has no translation, up to
 * AUTO_TRANSLATE_ATTEMPTS times per launch, so one that cannot be translated
 * (no Gemini key, say) is not asked forever.
 *
 * A translation still loading is waited for, but only so long: a packet can
 * keep its "loading" mark after the work behind it was cancelled (a newer
 * source, a song change), which would otherwise hold the song back for good.
 *
 * What it last did shows under the setting (useAutoTranslateStatus).
 */
import { useEffect, useState } from 'react';

import { usePlaybackStore } from '@/store/playback-store';

import { shouldAutoTranslate } from './detect';
import { autoTranslateMode, onAutoTranslateModeChange } from './setting';

/** Lyrics can arrive in steps (a better source a moment later): wait for them to settle. */
export const AUTO_TRANSLATE_SETTLE_MS = 2000;
/** How many times one song is asked before giving up for this launch. */
export const AUTO_TRANSLATE_ATTEMPTS = 3;
/** A translation marked loading for longer than this is taken to be stale. */
export const AUTO_TRANSLATE_LOADING_STALE_MS = 90_000;

type Timers = { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout };

let status = '';
const statusListeners = new Set<(value: string) => void>();
function setStatus(next: string) {
  if (next === status) return;
  status = next;
  statusListeners.forEach((listener) => listener(status));
}
/** Outside React (tests): what the watcher last did. */
export const autoTranslateStatus = () => status;
/** What "Translate automatically" last did with the playing song, for a line under the setting. */
export function useAutoTranslateStatus(): string {
  const [value, setValue] = useState(status);
  useEffect(() => {
    statusListeners.add(setValue);
    setValue(status);
    return () => { statusListeners.delete(setValue); };
  }, []);
  return value;
}

export function startAutoTranslate({ translate, blocked = () => false, timers = globalThis, now = Date.now }: {
  /** The player's own translate button. */
  translate: () => void;
  /** Not now (the player tour, say). */
  blocked?: () => boolean;
  timers?: Timers;
  now?: () => number;
}) {
  /** Requests made per song. */
  const tried = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** When a loading mark was first seen without its own requestedAt. */
  let loadingSeen: { track: string; at: number } | null = null;

  const check = () => {
    timer = null;
    const state = usePlaybackStore.getState();
    const trackId = state.currentTrack?.id;
    const mode = autoTranslateMode();
    if (mode === 'off') { setStatus(''); return; }
    if (!trackId || !state.lyrics.length) { setStatus('Waiting for lyrics.'); return; }
    if (state.lyrics.some((line) => String(line.translatedText || '').trim())) { setStatus('This song is translated.'); return; }
    // False for a song the setting does not cover (or already in the translation language).
    if (!shouldAutoTranslate(state.lyrics, mode, state.translationLanguage)) {
      setStatus('This song is not in a language the setting covers, so it is left as it is.');
      return;
    }
    const attempts = tried.get(trackId) ?? 0;
    if (attempts >= AUTO_TRANSLATE_ATTEMPTS) {
      setStatus(`Tried ${attempts} times without a translation coming back. Tap translate, or check the Gemini key.`);
      return;
    }
    if (blocked()) return;
    const translation = state.lyricsMetadata?.translation;
    if (translation?.isLoading) {
      // Since when: its own time, or when it was first seen here.
      const requestedAt = Number(translation.requestedAt) || 0;
      if (!requestedAt && loadingSeen?.track !== trackId) loadingSeen = { track: trackId, at: now() };
      const since = requestedAt || loadingSeen!.at;
      const left = since + AUTO_TRANSLATE_LOADING_STALE_MS - now();
      if (left > 0) {
        setStatus('Waiting for a translation that is loading.');
        if (timer !== null) timers.clearTimeout(timer);
        timer = timers.setTimeout(check, left);
        return;
      }
    }
    loadingSeen = null;
    tried.set(trackId, attempts + 1);
    setStatus(attempts ? `Translating (try ${attempts + 1} of ${AUTO_TRANSLATE_ATTEMPTS})…` : 'Translating…');
    translate();
  };
  const schedule = () => {
    if (timer !== null) timers.clearTimeout(timer);
    timer = timers.setTimeout(check, AUTO_TRANSLATE_SETTLE_MS);
  };

  const unsubscribeStore = usePlaybackStore.subscribe((next, previous) => {
    if (next.lyrics !== previous.lyrics || next.currentTrack?.id !== previous.currentTrack?.id) schedule();
    // A translation that was loading has finished (or failed) without new lyrics: look again.
    else if (previous.lyricsMetadata?.translation?.isLoading && !next.lyricsMetadata?.translation?.isLoading) schedule();
  });
  const unsubscribeMode = onAutoTranslateModeChange(schedule);
  autoTranslateMode(); // start loading the saved setting now, not at the first song
  schedule();
  return () => {
    unsubscribeStore();
    unsubscribeMode();
    if (timer !== null) timers.clearTimeout(timer);
  };
}
