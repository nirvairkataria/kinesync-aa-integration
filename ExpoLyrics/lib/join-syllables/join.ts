/**
 * "Join syllables less than": auto-syllabled syncs (often lrc.red) split words
 * into pieces too short to light up cleanly. A word sung in less than the
 * threshold (its first start to its last end) is whole again, one piece
 * running from the first part's start to the last part's end. "Also join if a
 * syllable is under" does the same for a longer word with a piece shorter than
 * its own threshold (dis·gus·ting with "dis" and "gus" flashing by), so an
 * uneven split goes whole too. Other words keep their syllables as they are.
 * Words never join each other.
 *
 * Display only: the lyrics in the store, the vault and exports keep their timing.
 */
import type { LyricLine, LyricSyllable } from '@/types/bridge';

const length = (syllable: LyricSyllable) => syllable.endTime - syllable.startTime;

/**
 * When a word goes whole: `wordMs`, the word sung in less than this; `syllableMs`,
 * any of its syllables shorter than this. 0 (or missing) leaves that rule off.
 * A plain number is `wordMs` alone.
 */
export type JoinRule = number | { wordMs?: number; syllableMs?: number };

const ruleParts = (rule: JoinRule) => typeof rule === 'number' ? { wordMs: rule, syllableMs: 0 } : { wordMs: rule.wordMs ?? 0, syllableMs: rule.syllableMs ?? 0 };

/** Whether the rule joins anything at all. */
export function joinRuleOn(rule: JoinRule): boolean {
  const { wordMs, syllableMs } = ruleParts(rule);
  return wordMs > 0 || syllableMs > 0;
}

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
 * One word's pieces, judged as a whole (shared with Sync Studio's "Join short
 * syllables", lib/sync-studio/advanced.ts): a word sung in less than the
 * rule's `wordMs`, first start to last end, or with a piece shorter than its
 * `syllableMs`, becomes one piece. Any other word keeps the syllables it was
 * split into. Judging the word rather than each piece never leaves a cut in an
 * odd place.
 */
export function joinShortPieces<T>(pieces: T[], rule: JoinRule, length: (piece: T) => number, merge: (first: T, second: T) => T): T[] {
  if (pieces.length < 2) return pieces;
  const { wordMs, syllableMs } = ruleParts(rule);
  const whole = pieces.reduce((joined, piece) => merge(joined, piece));
  if (wordMs > 0 && length(whole) < wordMs) return [whole];
  if (syllableMs > 0 && pieces.some((piece) => length(piece) < syllableMs)) return [whole];
  return pieces;
}

const joinWord = (pieces: LyricSyllable[], rule: JoinRule) => joinShortPieces(pieces, rule, length, merge);

/** The syllables with short pieces joined, or the same array when nothing changes. */
export function joinShortSyllables(syllables: LyricSyllable[], rule: JoinRule): LyricSyllable[] {
  if (!joinRuleOn(rule) || !syllables || syllables.length < 2) return syllables;
  const out: LyricSyllable[] = [];
  let word: LyricSyllable[] = [];
  let changed = false;
  const flush = () => {
    if (!word.length) return;
    const joined = word.length > 1 ? joinWord(word, rule) : word;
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
export function joinShortSyllablesInLyrics(lyrics: LyricLine[], rule: JoinRule): LyricLine[] {
  if (!joinRuleOn(rule) || !lyrics.length) return lyrics;
  let changed = false;
  const out = lyrics.map((line) => {
    const syllables = joinShortSyllables(line.syllables, rule);
    const background = line.backgroundSyllables && joinShortSyllables(line.backgroundSyllables, rule);
    let blocksChanged = false;
    const blocks = line.spicyBackgrounds?.map((block) => {
      const joined = joinShortSyllables(block.syllables, rule);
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
