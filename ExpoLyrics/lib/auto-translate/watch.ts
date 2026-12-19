/**
 * "Translate automatically": once a song's lyrics have settled, translate them
 * when the setting covers the song's language (lib/auto-translate/detect.ts).
 * Each song is tried once per launch, so a failed or missing translation
 * (no Gemini key, say) never repeats.
 */
import { usePlaybackStore } from '@/store/playback-store';

import { shouldAutoTranslate } from './detect';
import { autoTranslateMode, onAutoTranslateModeChange } from './setting';

/** Lyrics can arrive in steps (a better source a moment later): wait for them to settle. */
export const AUTO_TRANSLATE_SETTLE_MS = 2000;

type Timers = { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout };

export function startAutoTranslate({ translate, blocked = () => false, timers = globalThis }: {
  /** The player's own translate button. */
  translate: () => void;
  /** Not now (the player tour, say). */
  blocked?: () => boolean;
  timers?: Timers;
}) {
  const tried = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const check = () => {
    timer = null;
    const state = usePlaybackStore.getState();
    const trackId = state.currentTrack?.id;
    if (!trackId || tried.has(trackId) || blocked()) return;
    if (state.lyricsMetadata?.translation?.isLoading) return;
    if (!shouldAutoTranslate(state.lyrics, autoTranslateMode(), state.translationLanguage)) return;
    tried.add(trackId);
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
