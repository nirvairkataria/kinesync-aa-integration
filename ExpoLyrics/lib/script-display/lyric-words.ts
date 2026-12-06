/**
 * Words of a lyric line, read across its syllables, and the line rebuilt with
 * some words respelled. Timing is untouched: a respelled word that spans
 * several syllables is shared between them by length, and a syllable holding
 * several words (line-synced lyrics) keeps them all.
 */
import { DEVANAGARI, looksAlreadyMixed, looksLikeRomanHindi, type ScriptTarget } from '@/lib/hindi-script';
import type { BilingualMode } from '@/lib/script-display/setting';
import type { LyricLine, LyricSyllable } from '@/types/bridge';

type Token = { text: string; start: number; end: number };

/**
 * The words of a run of syllables, with their place in the joined text.
 * Words end at spaces and, as in the player (active-lyric-line.ts), after a
 * syllable marked `isPartOfWord: false`: Spicy's syllables carry no spaces,
 * only that flag. Unflagged Latin syllables that meet letter to letter are
 * separate words too.
 */
export function syllableWords(syllables: LyricSyllable[]): Token[] {
  const tokens: Token[] = [];
  let open: Token | null = null;
  let position = 0;
  syllables.forEach((syllable, index) => {
    const text = String(syllable.text ?? '');
    const previous = syllables[index - 1];
    const boundary = previous && (previous.isPartOfWord === false
      || (typeof previous.isPartOfWord !== 'boolean' && /[A-Za-z0-9]$/.test(String(previous.text ?? '')) && /^[A-Za-z0-9]/.test(text)));
    if (boundary) open = null;
    for (const match of text.matchAll(/\S+|\s+/g)) {
      const start = position + (match.index ?? 0);
      if (/^\s/.test(match[0])) { open = null; continue; }
      if (open && open.end === start) { open.text += match[0]; open.end += match[0].length; continue; }
      open = { text: match[0], start, end: start + match[0].length };
      tokens.push(open);
    }
    position += text.length;
  });
  return tokens;
}

const graphemes = (text: string): string[] => {
  const Segmenter = (Intl as { Segmenter?: new (locale?: string, options?: { granularity: string }) => { segment: (value: string) => Iterable<{ segment: string }> } }).Segmenter;
  return Segmenter ? Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment) : Array.from(text);
};

/** Split `text` into parts sized like `counts`, each at least one grapheme while there are enough. */
function share(text: string, counts: number[]) {
  const parts = graphemes(text);
  const total = counts.reduce((sum, count) => sum + count, 0) || 1;
  const out: string[] = [];
  let sum = 0;
  let previous = 0;
  counts.forEach((count, i) => {
    sum += count;
    let end = i === counts.length - 1 ? parts.length : Math.round((parts.length * sum) / total);
    // Leave at least one grapheme for each part still to come.
    end = parts.length >= counts.length
      ? Math.max(previous + 1, Math.min(end, parts.length - (counts.length - 1 - i)))
      : Math.max(previous, Math.min(end, parts.length));
    out.push(parts.slice(previous, end).join(''));
    previous = end;
  });
  return out;
}

/** The syllables with the given words respelled (`words` lines up with syllableWords). */
export function respellSyllables(syllables: LyricSyllable[], words: string[]): LyricSyllable[] {
  const tokens = syllableWords(syllables);
  if (words.length !== tokens.length || words.every((word, i) => word === tokens[i].text)) return syllables;
  // Where each syllable starts in the joined text.
  const starts: number[] = [];
  let at = 0;
  for (const syllable of syllables) { starts.push(at); at += String(syllable.text ?? '').length; }
  const texts = syllables.map(() => '');
  const changed = new Set<number>();
  let cursor = 0;
  const emit = (from: number, to: number) => {
    for (let i = 0; i < syllables.length; i++) {
      const a = Math.max(from, starts[i]);
      const b = Math.min(to, starts[i] + String(syllables[i].text ?? '').length);
      if (a < b) texts[i] += String(syllables[i].text).slice(a - starts[i], b - starts[i]);
    }
  };
  tokens.forEach((token, t) => {
    emit(cursor, token.start);
    cursor = token.end;
    if (words[t] === token.text) { emit(token.start, token.end); return; }
    // The syllables this word covers, and how much of it each holds.
    const parts: { index: number; count: number }[] = [];
    for (let i = 0; i < syllables.length; i++) {
      const count = Math.min(token.end, starts[i] + String(syllables[i].text ?? '').length) - Math.max(token.start, starts[i]);
      if (count > 0) parts.push({ index: i, count });
    }
    share(words[t], parts.map((part) => part.count)).forEach((piece, n) => { texts[parts[n].index] += piece; changed.add(parts[n].index); });
  });
  emit(cursor, Number.MAX_SAFE_INTEGER);
  return syllables.map((syllable, i) => {
    if (!changed.has(i)) return syllable;
    const { graphemes: _cached, ...rest } = syllable;
    return { ...rest, text: texts[i] };
  });
}

/** Lines worth converting: any word in Devanagari. */
export const hasDevanagari = (lyrics: LyricLine[]) => lyrics.some((line) => (line.syllables || []).some((syllable) => DEVANAGARI.test(syllable.text ?? '')));

/** Every run of syllables in a line that is shown as text: the lead, its ad-lib, and Spicy's exact ad-lib blocks. */
export function lineVoices(line: LyricLine): LyricSyllable[][] {
  return [line.syllables || [], line.backgroundSyllables || [], ...(line.spicyBackgrounds || []).map((block) => block.syllables || [])]
    .filter((voice) => voice.length);
}

/** The line with every voice respelled by `respell` (words in, words out, or null to keep). */
export function respellLine(line: LyricLine, respell: (words: string[]) => string[] | null): LyricLine {
  const voice = (syllables: LyricSyllable[] | undefined) => {
    if (!syllables?.length) return syllables;
    const words = respell(syllableWords(syllables).map((token) => token.text));
    return words ? respellSyllables(syllables, words) : syllables;
  };
  const syllables = voice(line.syllables) ?? line.syllables;
  const backgroundSyllables = voice(line.backgroundSyllables);
  const spicyBackgrounds = line.spicyBackgrounds?.map((block) => {
    const next = voice(block.syllables);
    return next === block.syllables ? block : { ...block, syllables: next ?? block.syllables };
  });
  const same = syllables === line.syllables && backgroundSyllables === line.backgroundSyllables
    && (spicyBackgrounds ?? []).every((block, i) => block === line.spicyBackgrounds?.[i]);
  return same ? line : { ...line, syllables, ...(line.backgroundSyllables ? { backgroundSyllables } : {}), ...(line.spicyBackgrounds ? { spicyBackgrounds } : {}) };
}

/**
 * What a "Bilingual songs" mode converts in this song, or null when it stays:
 * Mixed turns English words in a Devanagari song into English letters, and
 * Hindi words in a romanized (Hinglish) song into Devanagari. Romanized turns
 * a Devanagari song into Latin letters (a Hinglish song already is).
 */
export function songTarget(lyrics: LyricLine[], mode: BilingualMode): ScriptTarget | null {
  if (mode === 'original' || !lyrics.length) return null;
  if (hasDevanagari(lyrics)) return mode === 'roman' ? 'roman' : alreadyMixed(lyrics) ? null : 'english';
  if (mode !== 'mixed') return null;
  return looksLikeRomanHindi(songWords(lyrics)) ? 'devanagari' : null;
}

/** Every voice of the song as its words. */
const songWords = (lyrics: LyricLine[]) => lyrics.flatMap((line) => lineVoices(line).map((voice) => syllableWords(voice).map((token) => token.text)));

/** A Devanagari song whose English words are already in English letters: Mixed leaves it as it is (lib/hindi-script.ts). */
export const alreadyMixed = (lyrics: LyricLine[]) => hasDevanagari(lyrics) && looksAlreadyMixed(songWords(lyrics));
