/**
 * "Translate automatically": once a song's lyrics have settled, translate them
 * when the setting covers the song's language (lib/auto-translate/detect.ts).
 * A request can be lost without failing: a lyrics refresh that starts after it
 * (the Spotify ID arriving, say) drops its answer. So a song is asked again,
 * once its lyrics settle, while it still has no translation, up to
 * AUTO_TRANSLATE_ATTEMPTS times per launch, so one that cannot be translated
 * (no Gemini key, say) is not asked forever.
 */
import { usePlaybackStore } from '@/store/playback-store';

import { shouldAutoTranslate } from './detect';
import { autoTranslateMode, onAutoTranslateModeChange } from './setting';

/** Lyrics can arrive in steps (a better source a moment later): wait for them to settle. */
export const AUTO_TRANSLATE_SETTLE_MS = 2000;
/** How many times one song is asked before giving up for this launch. */
export const AUTO_TRANSLATE_ATTEMPTS = 3;

type Timers = { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout };

export function startAutoTranslate({ translate, blocked = () => false, timers = globalThis }: {
  /** The player's own translate button. */
  translate: () => void;
  /** Not now (the player tour, say). */
  blocked?: () => boolean;
  timers?: Timers;
}) {
  /** Requests made per song. */
  const tried = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const check = () => {
    timer = null;
    const state = usePlaybackStore.getState();
    const trackId = state.currentTrack?.id;
    const attempts = trackId ? tried.get(trackId) ?? 0 : 0;
    if (!trackId || attempts >= AUTO_TRANSLATE_ATTEMPTS || blocked()) return;
    if (state.lyricsMetadata?.translation?.isLoading) return;
    // False once the translation is in: the song is done.
    if (!shouldAutoTranslate(state.lyrics, autoTranslateMode(), state.translationLanguage)) return;
    tried.set(trackId, attempts + 1);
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
