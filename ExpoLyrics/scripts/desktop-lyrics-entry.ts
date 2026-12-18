// The app's own lyric timing and line conversion, for the Desktop Bridge's
// lyrics view (bundled by scripts/build-desktop-lyrics-view.mjs). This fork
// adds "Join syllables less than", "Translate automatically" and the
// translation languages, so the view applies them as the phone does.
import { toAmllWebLine, toSpicyWebLine } from '@/components/lyrics/web-lyrics-lines';
import { shouldAutoTranslate } from '@/lib/auto-translate/detect';
import { joinShortSyllablesInLyrics } from '@/lib/join-syllables/join';
import { detectLyricsTimingMode } from '@/lib/lyrics-timing';
import { TRANSLATION_LANGUAGES } from '@/lib/translation-settings';

(globalThis as unknown as { KineSyncLyricsShared: unknown }).KineSyncLyricsShared = {
  detectLyricsTimingMode, toSpicyWebLine, toAmllWebLine, joinShortSyllablesInLyrics, shouldAutoTranslate, TRANSLATION_LANGUAGES,
};
