import { useMemo } from 'react';

import { joinShortSyllablesInLyrics } from '@/lib/join-syllables/join';
import { joinIgnoreKey, useJoinIgnoredSongs } from '@/lib/join-syllables/ignored';
import { useJoinSyllableMinMs, useJoinSyllablesMs } from '@/lib/join-syllables/setting';
import { holdLinesUntilNext } from '@/lib/line-hold/hold-lines';
import { useHoldLrcRedLines } from '@/lib/line-hold/setting';
import { useScriptDisplay } from '@/lib/script-display/use-script-display';
import type { LyricLine } from '@/types/bridge';

/**
 * The lyrics as this fork shows them, for every renderer: the "Bilingual
 * songs" setting's text (lib/script-display), then "Join syllables less
 * than" (lib/join-syllables), then "Hold lrc.red lines" (lib/line-hold). Display only: the store, the vault and exports keep the
 * lyrics as they came. The same array comes back when nothing applies.
 */
export function useDisplayLyrics(lyrics: LyricLine[], source: string, track?: { title?: string; artist?: string } | null): LyricLine[] {
  const scriptLyrics = useScriptDisplay(lyrics, track);
  const wordThreshold = useJoinSyllablesMs();
  const syllableThreshold = useJoinSyllableMinMs();
  // Songs set to "Ignore for this song" keep their syllables as they are.
  const ignoredSongs = useJoinIgnoredSongs();
  const songKey = joinIgnoreKey(track);
  const ignored = Boolean(songKey) && ignoredSongs.some((song) => song.key === songKey);
  const wordMs = ignored ? 0 : wordThreshold;
  const syllableMs = ignored ? 0 : syllableThreshold;
  const hold = useHoldLrcRedLines();
  return useMemo(() => {
    const joined = joinShortSyllablesInLyrics(scriptLyrics, { wordMs, syllableMs });
    return hold ? holdLinesUntilNext(joined, source) : joined;
  }, [hold, wordMs, syllableMs, scriptLyrics, source]);
}
