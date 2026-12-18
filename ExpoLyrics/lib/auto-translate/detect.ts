/**
 * Which songs "Translate automatically" translates (lib/auto-translate/watch.ts).
 * Pure: the song's lines in, a yes or no out.
 */
import { lyricTextWithRanges } from '@/lib/active-lyric-line';
import { DEVANAGARI, looksLikeRomanHindi } from '@/lib/hindi-script';
import type { LyricLine } from '@/types/bridge';

/** Off, only Hindi and Urdu songs, or every song not in English. */
export type AutoTranslateMode = 'off' | 'hindi-urdu' | 'not-english';

const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LETTER = /\p{L}/u;
const LATIN_LETTER = /[A-Za-z\u00C0-\u024F]/;

/**
 * Common English words. A song in Latin letters with few of them is in
 * another language (Spanish, Hinglish, Tagalog...). Sung sounds like "oh" and
 * "yeah" are left out: every language has them.
 */
const ENGLISH = new Set(('i you me my your we us our he she it its they them their the a an and or but if '
  + 'to of in on at for with from by up down out off so not no is am are was were be been do does did '
  + "don't can't won't i'm you're it's that's what when where why how who this that these those "
  + 'all just like know love want need feel say said go got get make take come time now never ever '
  + "baby night day heart way one back can will would could should gonna wanna there here 'cause cause").split(' '));

/** At least this many words before a song in Latin letters is judged by its words. */
const MIN_WORDS = 20;
/** A song in Latin letters with fewer English words than this share is not in English. */
const ENGLISH_SHARE = 0.15;
/** A song whose letters are at least this share of another script is not in English. */
const OTHER_SCRIPT_SHARE = 0.3;

export function songLines(lyrics: LyricLine[]): string[][] {
  return lyrics.map((line) => lyricTextWithRanges(line.syllables).text.split(/\s+/).filter(Boolean));
}

function letterShares(lines: string[][]) {
  let letters = 0, devanagari = 0, arabic = 0, latin = 0;
  for (const words of lines) for (const word of words) for (const char of word) {
    if (!LETTER.test(char)) continue;
    letters++;
    if (DEVANAGARI.test(char)) devanagari++;
    else if (ARABIC_SCRIPT.test(char)) arabic++;
    else if (LATIN_LETTER.test(char)) latin++;
  }
  const share = (count: number) => (letters ? count / letters : 0);
  return { letters, devanagari: share(devanagari), arabic: share(arabic), latin: share(latin) };
}

/** Hindi or Urdu: in Devanagari, in Urdu's Arabic script, or Hindi in English letters (Hinglish). */
export function looksHindiOrUrdu(lines: string[][]) {
  const shares = letterShares(lines);
  return shares.devanagari >= OTHER_SCRIPT_SHARE || shares.arabic >= OTHER_SCRIPT_SHARE || looksLikeRomanHindi(lines);
}

/** Not in English: mostly another script, or Latin letters with few English words. */
export function looksNotEnglish(lines: string[][]) {
  const shares = letterShares(lines);
  if (!shares.letters) return false;
  if (shares.latin < 1 - OTHER_SCRIPT_SHARE) return true;
  if (looksLikeRomanHindi(lines)) return true;
  const words = lines.flat().map((word) => word.toLowerCase().replace(/[^\p{L}']/gu, '')).filter(Boolean);
  if (words.length < MIN_WORDS) return false;
  return words.filter((word) => ENGLISH.has(word)).length / words.length < ENGLISH_SHARE;
}

/**
 * Whether to translate this song now: the mode is on, the song has lyrics and
 * no translation yet, and it is in a language the mode covers. A song already
 * in the language it would be translated into is left alone.
 */
export function shouldAutoTranslate(lyrics: LyricLine[], mode: AutoTranslateMode, targetLanguage: string) {
  if (mode === 'off' || !lyrics.length) return false;
  if (lyrics.some((line) => String(line.translatedText || '').trim())) return false;
  const lines = songLines(lyrics);
  if ((targetLanguage === 'Hindi' || targetLanguage === 'Urdu') && looksHindiOrUrdu(lines)) return false;
  if (mode === 'hindi-urdu') return looksHindiOrUrdu(lines);
  return looksNotEnglish(lines);
}
