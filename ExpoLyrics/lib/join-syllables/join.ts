/**
 * "Join syllables less than": auto-syllabled syncs (often lrc.red) split words
 * into pieces too short to light up cleanly. Inside each word, pieces next to
 * each other that are each shorter than the threshold join into one, and a
 * piece still too short joins its shorter neighbour, until every piece is long
 * enough or the word is whole again. A joined piece runs from the
 * first part's start to the last part's end. Words never join each other.
 *
 * Display only: the lyrics in the store, the vault and exports keep their timing.
 */
import type { LyricLine, LyricSyllable } from '@/types/bridge';

const length = (syllable: LyricSyllable) => syllable.endTime - syllable.startTime;

/**
 * Whether `next` carries on the word `syllable` started, the way the player
 * reads words (lib/active-lyric-line.ts): spaces and `isPartOfWord: false` end
 * a word, `isPartOfWord: true` continues it, and unflagged Latin letters that
 * meet letter to letter are separate words.
 */
export function continuesWord(syllable: LyricSyllable, next: LyricSyllable): boolean {
  const text = String(syllable.text ?? '');
  const nextText = String(next.text ?? '');
  if (/\s$/.test(text) || /^\s/.test(nextText) || !text || !nextText) return false;
  if (syllable.isPartOfWord === false) return false;
  if (syllable.isPartOfWord === true) return true;
  return !(/[A-Za-z0-9]$/.test(text) && /^[A-Za-z0-9]/.test(nextText));
}

function merge(first: LyricSyllable, second: LyricSyllable): LyricSyllable {
  const joined: LyricSyllable = {
    ...first,
    text: `${first.text}${second.text}`,
    startTime: Math.min(first.startTime, second.startTime),
    endTime: Math.max(first.endTime, second.endTime),
  };
  // The joined piece ends where the second one did.
  if (typeof second.isPartOfWord === 'boolean') joined.isPartOfWord = second.isPartOfWord;
  else delete joined.isPartOfWord;
  if (first.graphemes && second.graphemes) joined.graphemes = [...first.graphemes, ...second.graphemes];
  else delete joined.graphemes;
  return joined;
}

/**
 * One word's pieces with the short ones joined (shared with Sync Studio's
 * "Join short syllables", lib/sync-studio/advanced.ts). First every run of
 * pieces that are each under `thresholdMs` becomes one piece, so three 140 ms
 * syllables at 150 all join. Then a piece still under it (a lone short one,
 * or a short run that adds up to less) joins its shorter neighbour (the later
 * one on a tie), until none is under it or one piece is left.
 */
export function joinShortPieces<T>(pieces: T[], thresholdMs: number, length: (piece: T) => number, merge: (first: T, second: T) => T): T[] {
  const short = (piece: T) => length(piece) < thresholdMs;
  const out: T[] = [];
  let runShort = false;
  for (const piece of pieces) {
    if (out.length && runShort && short(piece)) out[out.length - 1] = merge(out[out.length - 1], piece);
    else { out.push(piece); runShort = short(piece); }
  }
  while (out.length > 1) {
    let shortest = -1;
    out.forEach((piece, index) => {
      if (short(piece) && (shortest < 0 || length(piece) < length(out[shortest]))) shortest = index;
    });
    if (shortest < 0) break;
    const before = shortest - 1;
    const after = shortest + 1;
    const partner = before < 0 ? after
      : after >= out.length ? before
      : length(out[before]) < length(out[after]) ? before : after;
    const [a, b] = partner < shortest ? [partner, shortest] : [shortest, partner];
    out.splice(a, 2, merge(out[a], out[b]));
  }
  return out;
}

const joinWord = (pieces: LyricSyllable[], thresholdMs: number) => joinShortPieces(pieces, thresholdMs, length, merge);

/** The syllables with short pieces joined, or the same array when nothing changes. */
export function joinShortSyllables(syllables: LyricSyllable[], thresholdMs: number): LyricSyllable[] {
  if (!(thresholdMs > 0) || !syllables || syllables.length < 2) return syllables;
  const out: LyricSyllable[] = [];
  let word: LyricSyllable[] = [];
  let changed = false;
  const flush = () => {
    if (!word.length) return;
    const joined = word.length > 1 ? joinWord(word, thresholdMs) : word;
    if (joined.length !== word.length) changed = true;
    out.push(...joined);
    word = [];
  };
  syllables.forEach((syllable, index) => {
    word.push(syllable);
    const next = syllables[index + 1];
    if (!next || !continuesWord(syllable, next)) flush();
  });
  return changed ? out : syllables;
}

/** Every line's lead and background syllables joined, or the same array when nothing changes. */
export function joinShortSyllablesInLyrics(lyrics: LyricLine[], thresholdMs: number): LyricLine[] {
  if (!(thresholdMs > 0) || !lyrics.length) return lyrics;
  let changed = false;
  const out = lyrics.map((line) => {
    const syllables = joinShortSyllables(line.syllables, thresholdMs);
    const background = line.backgroundSyllables && joinShortSyllables(line.backgroundSyllables, thresholdMs);
    let blocksChanged = false;
    const blocks = line.spicyBackgrounds?.map((block) => {
      const joined = joinShortSyllables(block.syllables, thresholdMs);
      if (joined === block.syllables) return block;
      blocksChanged = true;
      return { ...block, syllables: joined };
    });
    if (syllables === line.syllables && background === line.backgroundSyllables && !blocksChanged) return line;
    changed = true;
    return {
      ...line,
      syllables,
      ...(line.backgroundSyllables ? { backgroundSyllables: background } : {}),
      ...(blocksChanged ? { spicyBackgrounds: blocks } : {}),
    };
  });
  return changed ? out : lyrics;
}
