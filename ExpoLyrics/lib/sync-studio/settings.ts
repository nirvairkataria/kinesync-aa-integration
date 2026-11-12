import { SYLLABLE_LANGUAGES, type SyllableLanguage } from '@/lib/sync-studio/syllables';

/**
 * Sync Studio's settings, without where they are kept: the phone keeps them in
 * AsyncStorage (storage.ts), the Desktop Bridge in its window's storage. Both
 * read them back through normalizeSyncStudioSettings.
 */
export type SyncStudioSettings = {
  /** Subtracted from every tap: your reaction time plus the player's delay. */
  tapOffsetMs: number;
  /** How far before a line playback starts when you tap that line (0–2 s). */
  leadInMs: number;
  wordMethod: 'tap' | 'swipe';
  /** Rewind and play the next line automatically after finishing one. */
  autoRewind: boolean;
  /** The language "Guess syllables" uses, remembered between songs. */
  syllableLanguage: SyllableLanguage;
  /** Tap mode: Commit (G) on a line's last word ends the line, like End, instead of carrying into the next one. */
  lastCommitEnds: boolean;
  /**
   * Tap mode: holding Start (F) or Commit (G) past a moment (HOLD_END_MS) ends
   * the word that press started when you let go, as End would. Taps are unchanged.
   */
  holdEnds: boolean;
};
export const DEFAULT_SYNC_STUDIO_SETTINGS: SyncStudioSettings = { tapOffsetMs: 0, leadInMs: 1000, wordMethod: 'tap', autoRewind: true, syllableLanguage: 'en', lastCommitEnds: false, holdEnds: false };

/** Saved settings (possibly from an older version, or hand-edited) made safe to use. */
export function normalizeSyncStudioSettings(saved: Partial<SyncStudioSettings> | null | undefined): SyncStudioSettings {
  const settings = { ...DEFAULT_SYNC_STUDIO_SETTINGS, ...(saved && typeof saved === 'object' ? saved : {}) };
  // The lead-in slider runs 0–2 s in 0.25 s steps.
  settings.leadInMs = Math.min(2000, Math.max(0, Math.round(Number(settings.leadInMs) / 250) * 250 || 0));
  settings.tapOffsetMs = Number.isFinite(Number(settings.tapOffsetMs)) ? Number(settings.tapOffsetMs) : 0;
  if (settings.wordMethod !== 'swipe') settings.wordMethod = 'tap';
  settings.autoRewind = settings.autoRewind !== false;
  if (!SYLLABLE_LANGUAGES.some((entry) => entry.id === settings.syllableLanguage)) settings.syllableLanguage = 'en';
  settings.lastCommitEnds = settings.lastCommitEnds === true;
  settings.holdEnds = settings.holdEnds === true;
  return settings;
}
