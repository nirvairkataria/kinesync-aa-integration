// The app's Sync Studio, without its phone screens, for the Desktop Bridge's
// Sync Studio window (bundled by scripts/build-desktop-sync-studio.mjs): the
// engine, the undo history, the session controller (taps, holds, slide
// passes), the settings, syllable guessing and LRC export.
import * as engine from '@/lib/sync-studio/engine';
import { createStudioHistory, MAX_HISTORY } from '@/lib/sync-studio/history';
import { createStudioController, HOLD_END_MS, NEXT_LINE_LEAD_IN_MS, RETRY_LEAD_IN_MS, songMatches } from '@/lib/sync-studio/session';
import { DEFAULT_SYNC_STUDIO_SETTINGS, normalizeSyncStudioSettings } from '@/lib/sync-studio/settings';
import { guessLineSyllables, guessSongSyllables, SYLLABLE_LANGUAGES } from '@/lib/sync-studio/syllables';
import { buildDefaultLrcFilename, lyricsToLrc } from '@/lib/lyrics-lrc-export';

(globalThis as unknown as { KineSyncStudio: unknown }).KineSyncStudio = {
  ...engine,
  createStudioHistory, MAX_HISTORY,
  createStudioController, HOLD_END_MS, NEXT_LINE_LEAD_IN_MS, RETRY_LEAD_IN_MS, songMatches,
  DEFAULT_SYNC_STUDIO_SETTINGS, normalizeSyncStudioSettings,
  guessLineSyllables, guessSongSyllables, SYLLABLE_LANGUAGES,
  lyricsToLrc, buildDefaultLrcFilename,
};
