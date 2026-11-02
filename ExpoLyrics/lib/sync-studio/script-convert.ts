/**
 * Fixing the script of mixed Hindi and English lyrics, word by word:
 *
 * - 'english': English words written in Devanagari ("बेबी", "लव") go back to
 *   English spelling ("baby", "love"). Hindi words stay in Devanagari.
 * - 'devanagari': Hindi words written in Latin letters ("dil", "hai") go to
 *   Devanagari ("दिल", "है"). English words stay as they are.
 *
 * Telling an English loanword from a Hindi word needs a language model, so
 * Gemini (the key used for translations) picks the words. Its answer is only
 * trusted where it is safe: a line must come back with the same number of
 * words, the words it should leave alone must be unchanged, and a changed word
 * must now be in the other script. Anything else leaves that line as it was.
 * Each word keeps its timing; a word split into syllables is left alone.
 */
import { setWordText, wordGroups, type StudioProject } from '@/lib/sync-studio/engine';

export type ScriptTarget = 'english' | 'devanagari';

const DEVANAGARI = /[ऀ-ॿ]/;
const LATIN = /[A-Za-z]/;
/** The script a target converts words from, and to. */
const FROM = { english: DEVANAGARI, devanagari: LATIN } as const;
const TO = { english: LATIN, devanagari: DEVANAGARI } as const;

/**
 * Words that are never the ones to convert: very common Hindi words (which
 * must stay in Devanagari) and very common English words (which must stay in
 * Latin letters). If the model changes one of them, it has misread the line,
 * and the line is left alone.
 */
const KEEP: Record<ScriptTarget, Set<string>> = {
  english: new Set(('है हैं था थी थे हो हूँ हूं मैं मै तू तुम तुझे तुझको मुझे मुझको मेरा मेरी मेरे तेरा तेरी तेरे हम हमें हमारा '
    + 'वो वह ये यह का की के को से में पे पर ने ना न नहीं और भी तो ही जो क्या कैसे कहाँ कब यहाँ वहाँ दिल जान प्यार '
    + 'इश्क़ इश्क रात दिन बात साथ आज कल अब फिर सब कुछ कोई एक दो हाँ जब तक बस यार सोना').split(' ')),
  devanagari: new Set(('i me my you your we our they he she it is am are was were be the a an and or but to of in on at '
    + 'for with my love baby oh yeah no yes so do don\'t can just like all this that what when where why how night '
    + 'heart girl boy one time ').trim().split(' ')),
};
const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{M}']/gu, '');

/** One line as words: whole words only (syllable-split words are passed but never changed). */
export type ScriptLine = { index: number; words: string[]; units: number[] };

/** The lines to send: lyric lines in `indices` with at least one word in the script to convert from. */
export function scriptLines(project: StudioProject, indices: number[], target: ScriptTarget): ScriptLine[] {
  const out: ScriptLine[] = [];
  for (const index of indices) {
    const line = project.lines[index];
    if (!line || line.instrumental || !line.words.length) continue;
    const groups = wordGroups(line);
    const words = groups.map((group) => line.words.slice(group.from, group.to + 1).map((word) => word.text).join('').trim());
    if (!words.some((word) => FROM[target].test(word))) continue;
    // A whole-word unit can change; a word split into syllables (several units) stays.
    out.push({ index, words, units: groups.map((group) => (group.from === group.to ? group.from : -1)) });
  }
  return out;
}

export type ScriptSummary = { project: StudioProject; changedWords: number; changedLines: number; keptLines: number };

/**
 * Apply converted words (one array per sent line, in order) where they are
 * safe, as described above. Returns the new project and what changed.
 */
export function applyScript(project: StudioProject, lines: ScriptLine[], converted: (string[] | undefined)[], target: ScriptTarget): ScriptSummary {
  let next = project;
  let changedWords = 0;
  let changedLines = 0;
  let keptLines = 0;
  lines.forEach((line, n) => {
    const words = converted[n];
    if (!words || words.length !== line.words.length) { keptLines++; return; }
    const edits: { unit: number; text: string }[] = [];
    let safe = true;
    line.words.forEach((before, i) => {
      const after = String(words[i] ?? '').replace(/\s+/g, ' ').trim();
      if (after === before) return;
      // Only words in the script being converted may change, only into the other
      // script, and only whole words (not syllables).
      const fromOk = FROM[target].test(before);
      const toOk = after && TO[target].test(after) && !FROM[target].test(after);
      if (!fromOk || !toOk || line.units[i] < 0 || KEEP[target].has(bare(before))) { safe = false; return; }
      edits.push({ unit: line.units[i], text: after });
    });
    if (!safe) { keptLines++; return; }
    if (!edits.length) return;
    for (const edit of edits) next = setWordText(next, line.index, edit.unit, edit.text);
    changedWords += edits.length;
    changedLines++;
  });
  return { project: next, changedWords, changedLines, keptLines };
}

const PROMPTS: Record<ScriptTarget, string> = {
  english: [
    'Each item is one line of a Hindi or Hinglish song, given as a list of words.',
    'Some words are English words written in Devanagari script (for example बेबी = baby, लव = love, आई = I, फ़ोन = phone, पार्टी = party).',
    'Rewrite only those English words in normal English spelling with Latin letters.',
    'Leave every Hindi, Urdu or Punjabi word exactly as it is, in Devanagari, even if it sounds like an English word.',
    'Keep any punctuation that is attached to a word.',
  ].join(' '),
  devanagari: [
    'Each item is one line of a Hindi or Hinglish song, given as a list of words.',
    'Some words are Hindi, Urdu or Punjabi words written in Latin letters (for example dil = दिल, hai = है, pyaar = प्यार, tujhe = तुझे).',
    'Rewrite only those words in standard Hindi Devanagari spelling.',
    'Leave every English word exactly as it is, in Latin letters, and leave words already in Devanagari unchanged.',
    'Keep any punctuation that is attached to a word.',
  ].join(' '),
};
const RULES = 'Return the same number of words for every line, in the same order. Never translate, merge, split, add or remove words. Return JSON only: {"lines":[{"i":0,"words":["..."]}]}.';

const SCHEMA = {
  type: 'OBJECT',
  properties: { lines: { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: { type: 'INTEGER' }, words: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['i', 'words'] } } },
  required: ['lines'],
};
/** The same Gemini models the translations use, in order. */
const MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash'];
const BATCH = 40;

/** Ask Gemini for converted words, one array per line (undefined where it gave none). */
export async function convertScript(lines: ScriptLine[], target: ScriptTarget, apiKey: string,
  context: { title?: string; artist?: string } = {}): Promise<(string[] | undefined)[]> {
  if (!apiKey) throw new Error('Add a Gemini API key in Settings first (the one used for translations).');
  const out: (string[] | undefined)[] = [];
  for (let start = 0; start < lines.length; start += BATCH) {
    const batch = lines.slice(start, start + BATCH);
    const payload = { song: { title: context.title || null, artist: context.artist || null },
      lines: batch.map((line, i) => ({ i, words: line.words })) };
    const result = await requestGemini(apiKey, payload);
    const byIndex = new Map(result.map((line) => [line.i, line.words]));
    batch.forEach((_, i) => out.push(byIndex.get(i)));
  }
  return out;

  async function requestGemini(key: string, payload: unknown) {
    let lastError: unknown = null;
    for (const model of MODELS) {
      try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: `${PROMPTS[target]} ${RULES}` }] },
            contents: [{ role: 'user', parts: [{ text: JSON.stringify(payload) }] }],
            generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA, thinkingConfig: { thinkingBudget: 0 } },
          }),
        });
        if (!response.ok) throw new Error(`Gemini answered ${response.status}.`);
        const body = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
        const text = body.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('') ?? '';
        const parsed = JSON.parse(text) as { lines?: { i: number; words: string[] }[] };
        return Array.isArray(parsed.lines) ? parsed.lines.filter((line) => Number.isInteger(line.i) && Array.isArray(line.words)) : [];
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Gemini did not answer.');
  }
}
