import { useMemo } from 'react';

import { holdLinesUntilNext } from '@/lib/line-hold/hold-lines';
import { useHoldLrcRedLines } from '@/lib/line-hold/setting';
import { useScriptDisplay } from '@/lib/script-display/use-script-display';
import type { LyricLine } from '@/types/bridge';

/**
 * The lyrics as this fork shows them, for every renderer: the "Bilingual
 * songs" setting's text (lib/script-display), then "Hold lrc.red lines"
 * (lib/line-hold). Display only: the store, the vault and exports keep the
 * lyrics as they came. The same array comes back when nothing applies.
 */
export function useDisplayLyrics(lyrics: LyricLine[], source: string, track?: { title?: string; artist?: string } | null): LyricLine[] {
  const scriptLyrics = useScriptDisplay(lyrics, track);
  const hold = useHoldLrcRedLines();
  return useMemo(() => (hold ? holdLinesUntilNext(scriptLyrics, source) : scriptLyrics), [hold, scriptLyrics, source]);
}
