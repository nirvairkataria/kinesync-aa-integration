/**
 * lrc.red syncs often end a line when its last word "ends" in the sync, even
 * while the singer still holds it, so the player dimmed the line and scrolled
 * on before the next line started. This keeps such a line lit and in place
 * until the next line starts, when the gap is shorter than an instrumental
 * break (LONG_PAUSE_THRESHOLD_MS: longer gaps still show the "…" break as
 * before). Only the line's end moves: every word keeps its own timing.
 *
 * Display only: the lyrics in the store, the vault and exports keep their timing.
 */
import { getBackgroundEndTime, LONG_PAUSE_THRESHOLD_MS } from '@/lib/lyrics-layout';
import type { LyricLine } from '@/types/bridge';

/** Sources this applies to: lrc.red, word or line synced. */
export const holdsLines = (source: string | null | undefined) => String(source || '').toLowerCase().includes('lrc-red');

export function holdLinesUntilNext(lyrics: LyricLine[], source: string | null | undefined): LyricLine[] {
  if (!holdsLines(source) || lyrics.length < 2) return lyrics;
  let changed = false;
  const out = lyrics.map((line, index) => {
    const next = lyrics[index + 1];
    if (!next) return line;
    const end = getBackgroundEndTime(line);
    const gap = next.lineStartTime - end;
    if (!(gap > 0 && gap < LONG_PAUSE_THRESHOLD_MS)) return line;
    changed = true;
    return { ...line, lineEndTime: next.lineStartTime };
  });
  return changed ? out : lyrics;
}
