/**
 * Guessed syllable splits, offline and free: English and Hindi (Devanagari).
 * The result is a first draft; every split can be fixed in the Syllables menu.
 *
 * English: the US English TeX hyphenation patterns (the `hyphen` package)
 * give dependable breaks; where they leave a chunk with more syllables than
 * breaks (they were made for typesetting, so "singing" or "tonight" stay
 * whole), spelling rules add the rest, up to the syllable count from the
 * `syllable` package.
 *
 * Hindi: Devanagari writes syllables as letter units (aksharas), so the
 * splits fall between them, except where the inherent "a" is not sung
 * (schwa deletion): दिल stays whole, समझना is स·मझ·ना.
 */
import { hyphenateSync } from 'hyphen/en-us';
import { syllable } from 'syllable';
import { splitUnit, type StudioProject, wordGroups } from '@/lib/sync-studio/engine';
import { characters } from '@/lib/sync-studio/swipe';

// ---- English -------------------------------------------------------------------

const isVowelAt = (w: string, i: number) => 'aeiou'.includes(w[i]) || (w[i] === 'y' && i > 0);
/** Consonant pairs said together at the start of a syllable (to·geth·er) or kept at the end (sing·er). */
const ONSET_PAIRS = ['th', 'sh', 'ch', 'ph', 'wh', 'gh', 'qu', 'wr', 'kn'];
const CODA_PAIRS = ['ck', 'ng', 'nk'];

function vowelGroups(w: string) {
  const groups: { start: number; end: number }[] = [];
  for (let i = 0; i < w.length; i++) {
    if (!isVowelAt(w, i)) continue;
    const last = groups.at(-1);
    if (last && last.end === i) last.end = i + 1; else groups.push({ start: i, end: i + 1 });
  }
  // A final silent "e" (love, some), but not consonant + "le" (lit·tle).
  const last = groups.at(-1);
  if (groups.length > 1 && last && last.start === w.length - 1 && w.endsWith('e') && !(w.at(-2) === 'l' && !isVowelAt(w, w.length - 3))) groups.pop();
  return groups;
}

/** Spelling-rule break candidates in one chunk, best first. */
function ruleBreaks(w: string, wordEnd: boolean) {
  const groups = vowelGroups(w);
  const out: number[] = [];
  // -ing is its own syllable (sing·ing, cry·ing), unless that would split a consonant pair (thing).
  const stem = w.slice(0, -3);
  if (wordEnd && groups.length > 1 && w.endsWith('ing') && stem.length >= 2
    && !(/[^aeiouy]{2}$/.test(stem) && stem.at(-1) !== stem.at(-2))) out.push(w.length - 3);
  for (let i = 0; i + 1 < groups.length; i++) {
    const a = groups[i].end;
    const b = groups[i + 1].start;
    const between = w.slice(a, b);
    let at: number;
    if (i + 1 === groups.length - 1 && /^[^aeiouy]le$/.test(w.slice(b - 1))) at = Math.max(a, b - 2); // ta·ble, lit·tle
    else if (between.length === 1) at = between === 'x' ? b : a;                                         // to·night, a·bout
    else if (between.length === 2) at = ONSET_PAIRS.includes(between) ? a : CODA_PAIRS.includes(between) ? b : a + 1; // hap·py
    else at = ONSET_PAIRS.includes(between.slice(0, 2)) || CODA_PAIRS.includes(between.slice(0, 2)) ? a + 2 : a + 1;
    if (at > 0 && at < w.length && !out.includes(at)) out.push(at);
  }
  return out;
}

/** Break offsets (letters from the start) for a lowercase a–z word. */
export function englishBreaks(word: string): number[] {
  const w = word.toLowerCase();
  if (!/^[a-z]+$/.test(w) || w.length < 3) return [];
  const chunks = hyphenateSync(w, { hyphenChar: '­', minWordLength: 4 }).split('­');
  const breaks: number[] = [];
  let offset = 0;
  chunks.forEach((chunk, k) => {
    // Each chunk gets as many syllables as it is said with: some·body → body has two.
    const wanted = Math.max(1, syllable(chunk)) - 1;
    for (const at of ruleBreaks(chunk, k === chunks.length - 1).slice(0, wanted).sort((x, y) => x - y)) breaks.push(offset + at);
    offset += chunk.length;
    if (k < chunks.length - 1) breaks.push(offset);
  });
  return breaks.sort((x, y) => x - y);
}

// ---- Hindi (Devanagari) ----------------------------------------------------------

const DEVANAGARI = /^[ऀ-ॿ‌‍]+$/u;
const INDEPENDENT_VOWEL = /^[ऄ-औॠॡॲ-ॷ]/u;
const VOWEL_SIGN = /[ऺऻा-ौॎॏॕ-ॗॢॣ]/u;
const VIRAMA = '्';
const NASAL_OR_VISARGA = /[ँ-ः]/u;

/**
 * Break offsets (letter units, as the slide bar counts them) for a Devanagari
 * word. Every akshara is a syllable unless its inherent "a" is dropped: at the
 * end of a word (दिल), or between two sung vowels as VC_CV (समझना: स·मझ·ना).
 */
export function hindiBreaks(word: string): number[] {
  if (!DEVANAGARI.test(word)) return [];
  const units = characters(word);
  if (units.length < 2) return [];
  // 'full': a vowel sign or independent vowel; 'a': the inherent vowel; 'none': ends in virama or dropped.
  const vowel = units.map((unit) => INDEPENDENT_VOWEL.test(unit) || VOWEL_SIGN.test(unit) ? 'full'
    : unit.endsWith(VIRAMA) ? 'none' : 'a');
  const conjunct = (unit: string) => unit.slice(0, -1).includes(VIRAMA);
  const last = units.length - 1;
  // Word-final "a" is not said in Hindi (दिल, प्यार, इश्क़).
  if (vowel[last] === 'a') vowel[last] = 'none';
  // Medial schwa deletion, right to left: V C(a) C V → V C C V.
  for (let k = last - 1; k >= 1; k--) {
    if (vowel[k] !== 'a' || conjunct(units[k]) || NASAL_OR_VISARGA.test(units[k])) continue;
    const next = units[k + 1];
    const nextSung = vowel[k + 1] !== 'none' && !INDEPENDENT_VOWEL.test(next) && !conjunct(next);
    if (vowel[k - 1] !== 'none' && nextSung) vowel[k] = 'none';
  }
  const breaks: number[] = [];
  // A unit that is sung starts a new syllable; one that is not joins the syllable before it.
  for (let k = 1; k < units.length; k++) if (vowel[k] !== 'none' && vowel.slice(0, k).some((v) => v !== 'none')) breaks.push(k);
  return breaks;
}

// ---- Applying ----------------------------------------------------------------------

/**
 * Break offsets for one unit's text, in its letters (characters()): the word
 * core is guessed and the offsets moved past any leading punctuation.
 */
export function guessBreaks(text: string): number[] {
  const letters = characters(text);
  const joined = letters.join('');
  // Hindi: the Devanagari letters, without punctuation or a danda (।) around them.
  const hindi = letters.map((unit) => /[\u0900-\u0963\u0966-\u097F]/u.test(unit));
  const lead = hindi.indexOf(true);
  if (lead >= 0) {
    const end = hindi.lastIndexOf(true) + 1;
    return hindiBreaks(letters.slice(lead, end).join('')).map((at) => at + lead);
  }
  // English: letters a–z with optional punctuation around; a contraction is guessed before its apostrophe (baby's → ba·by's).
  const match = /^([^a-z]*)([a-z]+)(?:['’][a-z]*)?([^a-z]*)$/i.exec(joined);
  if (!match || letters.length !== joined.length) return [];
  return englishBreaks(match[2]).map((at) => at + match[1].length);
}

/**
 * "Guess syllables": split every word of the line that is not split yet.
 * Words you already split are left as they are. Returns how many words changed.
 */
export function guessLineSyllables(project: StudioProject, index: number) {
  const row = project.lines[index];
  if (!row || row.instrumental) return { project, words: 0 };
  let next = project;
  let words = 0;
  // Right to left, so splitting one word never moves the units of the words before it.
  for (const group of wordGroups(row).reverse()) {
    if (group.to !== group.from) continue;
    const breaks = guessBreaks(row.words[group.from].text);
    if (!breaks.length) continue;
    for (const at of [...breaks].reverse()) next = splitUnit(next, index, group.from, at);
    words += 1;
  }
  return { project: next, words };
}

/** "Guess syllables for the whole song": every line, leaving split words alone. */
export function guessSongSyllables(project: StudioProject) {
  let next = project;
  let words = 0;
  project.lines.forEach((_row, index) => {
    const out = guessLineSyllables(next, index);
    next = out.project;
    words += out.words;
  });
  return { project: next, words };
}
