/**
 * The script of Hindi and English words in lyrics, word by word. Shared by
 * Sync Studio's "Hindi / English script" (lib/sync-studio/script-convert.ts)
 * and the "Bilingual songs" display option (lib/script-display), which don't
 * depend on each other.
 *
 * Targets:
 * - 'english': English words written in Devanagari ("बेबी") back to English
 *   letters ("baby"). Hindi words stay in Devanagari.
 * - 'devanagari': Hindi words written in Latin letters ("dil") to Devanagari
 *   ("दिल"). English words stay as they are.
 * - 'roman': every word in Latin letters. Hindi in the usual Hinglish spelling
 *   ("दिल है" becomes "dil hai"), English words in English spelling.
 *
 * Mixed also writes Punjabi words in Gurmukhi and every target writes proper
 * nouns in Latin letters, capitalized.
 *
 * Telling an English loanword from a Hindi word needs a language model, so
 * Gemini (the translation key) picks the words. Its answer is only trusted
 * where it is safe (acceptLine): the same number of words, changed words now
 * in the target script, and very common words of the language that should
 * stay left alone.
 */
export type ScriptTarget = 'english' | 'devanagari' | 'roman';

export const DEVANAGARI = /[ऀ-ॿ]/;
/** Punjabi's own script. In Mixed, Punjabi words are written in it (ਤੈਨੂੰ, ਸੋਹਣੀ), Hindi ones in Devanagari. */
export const GURMUKHI = /[\u0A00-\u0A7F]/;
const LATIN = /[A-Za-z]/;
/** The script each target converts words from, and to. */
const FROM: Record<ScriptTarget, RegExp> = { english: DEVANAGARI, devanagari: LATIN, roman: DEVANAGARI };
const TO: Record<ScriptTarget, RegExp> = { english: LATIN, devanagari: DEVANAGARI, roman: LATIN };
/** Mixed (english and devanagari) also writes Punjabi words in Gurmukhi. */
const PUNJABI_TOO: Record<ScriptTarget, boolean> = { english: true, devanagari: true, roman: false };

/** Whether a word is in the script a target converts from. */
export const convertible = (word: string, target: ScriptTarget) => FROM[target].test(word);

/**
 * Words that are never the ones to convert: very common Hindi words (which
 * must stay in Devanagari) and very common English words (which must stay in
 * Latin letters). If the model changes one of them, it has misread the line.
 * Full romanization converts every Hindi word, so it has no such list.
 */
const KEEP: Record<ScriptTarget, Set<string>> = {
  english: new Set(('है हैं था थी थे हो हूँ हूं मैं मै तू तुम तुझे तुझको मुझे मुझको मेरा मेरी मेरे तेरा तेरी तेरे हम हमें हमारा '
    + 'वो वह ये यह का की के को से में पे पर ने ना न नहीं और भी तो ही जो क्या कैसे कहाँ कब यहाँ वहाँ दिल जान प्यार '
    + 'इश्क़ इश्क रात दिन बात साथ आज कल अब फिर सब कुछ कोई एक दो हाँ जब तक बस यार सोना').split(' ')),
  // Not here: English words that are also common Hinglish spellings, which a
  // Hinglish song means in Hindi (me = में, to = तो, the = थे, he = है,
  // is = इस, are = अरे, do = दो, so = सो, in = इन, a = आ).
  devanagari: new Set(('i my you your we our they she it am was were be an and or but of on at '
    + 'for with love baby oh yeah no yes don\'t can just like all this that what when where why how night '
    + 'heart girl boy one time').split(' ')),
  roman: new Set(),
};
const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{M}']/gu, '');
/** ॉ (vowel sign) and ऑ (letter): Devanagari's spelling of the English "aw" sound, as in कॉल (call) or ऑन (on). */
const ENGLISH_VOWEL = /[\u0949\u0911]/;

/**
 * Very common Hindi, Urdu and Punjabi words as they are usually romanized,
 * and only ones that are not also everyday English words ("main", "the",
 * "to", "so", "me", "do" and the like are left out on purpose).
 */
const ROMAN_HINDI = new Set(('hai hain mera meri mere tera teri tere tu tum tujhe tujhko mujhe mujhko hum humein hamara '
  + 'dil pyaar pyar ishq nahi nahin nai kya kyun kyon kaise kahan kahaan jab tab sab kuch kuchh koi aur bhi toh '
  + 'ke ki ka ko se mein mai ne raat baat saath aaj phir yaar jaana jaan zindagi mohabbat sanam chal karo '
  + 'hoga hogi tha thi kabhi tujhse mujhse humko tumko apna apni apne yahan wahan sapna sapne ankhein aankhein '
  + 'hoon hun rahi raha rahe gaya gayi diya liya kar ke liye bina jaise waise mujhpe tujhpe '
  // More Hindi, and Punjabi (none of them everyday English words).
  + 'maine usse uske uska uski kabhi tabhi jitna utna thoda ghar subah duniya khabar kare karna kardiya varna '
  + 'mainu tainu tenu vich kehndi kehnda sakda sakdi jiwein saade sadde tuhade tusi tussi assi kudi kudiyan '
  + 'munda naal utte sohni sohna kinni painde aape hunda hundi chhaiye laga lagda lagdi').split(' '));
/** Short romanized words also common in other languages (tu, se and ne in French or Spanish). */
const ROMAN_HINDI_SHORT = new Set('tu se ne ki ka ko ke mai kar'.split(' '));

/**
 * Whether a song in Latin letters is Hindi or Punjabi (Hinglish) rather than
 * English: at least 3 lines each hold two common romanized Hindi words, and
 * either a quarter of the lines do, or 40% of the lines hold at least one that
 * is not a short word other languages share (tu, se, ne). The second rule
 * catches songs of short lines (Kare woh travel). Lines are given as words;
 * Devanagari lines are not counted.
 */
export function looksLikeRomanHindi(lines: string[][]) {
  let latinLines = 0;
  let hindiLines = 0;
  let someHindi = 0;
  for (const words of lines) {
    if (!words.some((word) => LATIN.test(word)) || words.some((word) => DEVANAGARI.test(word))) continue;
    latinLines++;
    const found = new Set(words.map(bare).filter((word) => ROMAN_HINDI.has(word)));
    if (found.size >= 2) hindiLines++;
    if ([...found].some((word) => !ROMAN_HINDI_SHORT.has(word))) someHindi++;
  }
  return hindiLines >= 3 && (hindiLines >= latinLines * 0.25 || someHindi >= latinLines * 0.4);
}

/** Sounds sung in any language, which say nothing about how English is written. */
const VOCABLES = new Set('oh ohh ooh oo woah whoa ah aah aa ha hey ho yeah yeh ya yo uh huh mm mmm hmm na la da'.split(' '));

/** How many English words in Latin letters the Devanagari lines of a song need for it to count as already Mixed. */
export const ALREADY_MIXED = { minWords: 4, minLines: 2, minShare: 0.05 };

/**
 * Whether a song in Devanagari is already written the Mixed way: English words
 * in English letters inside its Hindi lines (तू मेरी baby है). Only lines that
 * are mostly Devanagari count: whole English lines say nothing about how the
 * English inside the Hindi lines is written, so a song whose Hindi lines spell
 * their English in Devanagari (बेबी, आई लव यू) next to full English lines is
 * still converted. Those Hindi lines need at least ALREADY_MIXED.minWords
 * English words in Latin letters (not sung sounds like "oh" or "yeah", and not
 * romanized Hindi), in at least ALREADY_MIXED.minLines lines, making up
 * ALREADY_MIXED.minShare of their words, and fewer English-sounding Devanagari
 * words (with ॉ or ऑ, like कॉल) than those, since many of them mean the
 * English was mostly written in Devanagari.
 */
export function looksAlreadyMixed(lines: string[][]) {
  let total = 0;
  let english = 0;
  let mixedLines = 0;
  let englishInDevanagari = 0;
  for (const words of lines) {
    const plain = words.filter((word) => bare(word));
    const devanagari = plain.filter((word) => DEVANAGARI.test(word));
    // Mostly Devanagari: a Hindi line, perhaps with some English in it.
    if (devanagari.length * 2 <= plain.length) continue;
    const inLatin = plain.filter((word) => !DEVANAGARI.test(word) && LATIN.test(word) && !VOCABLES.has(bare(word)) && !ROMAN_HINDI.has(bare(word))).length;
    total += plain.length;
    english += inLatin;
    if (inLatin) mixedLines++;
    englishInDevanagari += devanagari.filter((word) => ENGLISH_VOWEL.test(word)).length;
  }
  return english >= ALREADY_MIXED.minWords && mixedLines >= ALREADY_MIXED.minLines
    && english >= total * ALREADY_MIXED.minShare && englishInDevanagari < english;
}

/**
 * English words that are also Hinglish spellings (he = है, me = में, to = तो)
 * or that only English lines are made of. A line in Latin letters that is
 * mostly these, with no common romanized Hindi word, is an English sentence
 * ("I went to his house and he showed me"): its words stay English.
 */
const ENGLISH_LINE_WORDS = new Set([...KEEP.devanagari, ...('he she me to the is are do so in a his her him them us '
  + 'went go goes going gone got get said say says tell told show showed shown see saw seen there here know knew want '
  + 'need feel felt make made take took come came never ever will would could should gonna wanna been have has had '
  + 'not from up down out into over about than then now way day home house life world back right away still only '
  + 'really every some more again too me myself yourself let let\'s gotta keep give gave call called think thought').split(' ')]);

/** Whether a line in Latin letters is an English sentence (see ENGLISH_LINE_WORDS). */
export function looksEnglishLine(words: string[]) {
  const plain = words.map(bare).filter(Boolean);
  if (plain.length < 3 || plain.some((word) => ROMAN_HINDI.has(word)) || words.some((word) => DEVANAGARI.test(word))) return false;
  return plain.filter((word) => ENGLISH_LINE_WORDS.has(word)).length * 2 >= plain.length;
}

/** Only the letter case changed (a proper noun capitalized): allowed for any word. */
const recased = (old: string, next: string) => next !== old && next.toLowerCase() === old.toLowerCase();

/**
 * Check one line's answer. Returns the words to use (same length as
 * `before`), or null when the answer does not line up with the line (missing,
 * or a different number of words). A word whose change is not safe keeps its
 * original spelling; the rest of the line is still used.
 */
export function acceptLine(before: string[], after: string[] | undefined, target: ScriptTarget): string[] | null {
  if (!after || after.length !== before.length) return null;
  // An English sentence in a Hinglish song: its English words stay English ("he" is not है here).
  const englishLine = target === 'devanagari' && looksEnglishLine(before);
  const out: string[] = [];
  for (let i = 0; i < before.length; i++) {
    const old = before[i];
    const next = String(after[i] ?? '').replace(/\s+/g, ' ').trim();
    const inScript = (script: RegExp) => script.test(next) && !FROM[target].test(next);
    const punjabi = PUNJABI_TOO[target] && inScript(GURMUKHI) && !LATIN.test(next);
    // Only words in the script being converted may change, only into the other
    // script (or Gurmukhi, for Punjabi), and never one of the common words that
    // must stay. In Mixed for a Devanagari song those are Hindi words, which a
    // Punjabi line may still write in Gurmukhi (तेरा, ਤੇਰਾ); common English words
    // never move. Capitalizing a proper noun is always fine.
    const keep = KEEP[target].has(bare(old)) && !(punjabi && target === 'english');
    const ok = next !== old && Boolean(next) && (recased(old, next) || (FROM[target].test(old) && !keep
      && !(englishLine && ENGLISH_LINE_WORDS.has(bare(old)))
      && (punjabi || (inScript(TO[target]) && !GURMUKHI.test(next)))));
    out.push(ok ? next : old);
  }
  return out;
}

/**
 * Whether a line still looks unconverted after its answer (null: no usable
 * answer), so it is worth asking again: Devanagari left when romanizing,
 * common romanized Hindi words left when writing Hindi in Devanagari, or a
 * Devanagari word with ॉ or ऑ (almost always English) left in Mixed.
 */
export function needsRetry(words: string[] | null, target: ScriptTarget) {
  if (!words) return true;
  // ॉ and ऑ write the English "aw" sound: a word with them is almost always English.
  if (target === 'english') return words.some((word) => ENGLISH_VOWEL.test(word));
  if (target === 'roman') return words.some((word) => DEVANAGARI.test(word));
  if (target === 'devanagari') return words.some((word) => ROMAN_HINDI.has(bare(word)) && !DEVANAGARI.test(word));
  return false;
}

/** What every target is told about reading a line (the whole line decides each word). */
const CONTEXT = [
  'song.lyrics is the whole song, every line in order, for context only (convert only the items in lines). Read it first, then each item: its text is the line as a sentence and its words are what you rewrite.',
  'Read each whole line, and the lines around it in song.lyrics, before deciding any word: the meaning of the sentence decides which language a word is in and how it is spelled.',
  'A romanized spelling can stand for different words (gande can be गंदे "dirty" or गांडे, he can be the English "he" or the Hindi है, me can be "me" or में, to can be "to" or तो): pick the one the sentence means.',
  'Take your time and be accurate: a wrong word is worse than a slow answer.',
].join(' ');
/** English words that sound alike, which Devanagari writes the same way. */
const SOUND_ALIKE = [
  'English words that sound alike are written the same way in Devanagari, so pick the one the English sentence means, reading the words before and after:',
  'एंड is "and" far more often than "end" ("and then", "you and me", "and I", "and we"), and is "end" only when it means an ending ("the end", "in the end", "till the end");',
  'दैन or देन is "then" or "than" ("and then", "more than"); यू is "you"; योर is "your" or "you\'re"; टू is "to", "too" or "two"; नो is "no" or "know"; देयर is "there" or "their";',
  'राइट is "right" or "write"; बाय is "by", "bye" or "buy"; आई is "I" or "eye"; फॉर is "for" or "four"; विल is "will"; वन is "one" or "won".',
  'Check the finished line reads as natural English where it is English (never "end then" for "and then").',
].join(' ');
const PROPER_NOUNS = 'Proper nouns (names of people, places, brands, songs and the like, such as Ranjha, Heer, Mumbai, Punjab, Gucci) are always written in Latin letters and start with a capital letter, in any script the line is in.';
const PUNJABI = [
  'Tell Punjabi from Hindi: a song can mix both, even line by line.',
  'Write Punjabi words in Gurmukhi (ਤੈਨੂੰ, ਮੈਨੂੰ, ਸੋਹਣੀ, ਕੁੜੀ, ਨਾਲ, ਵੇ, ਮੁੰਡਾ, ਤੇਰੇ in a Punjabi line), and Hindi words in Devanagari.',
  'A word Hindi and Punjabi share follows the language of its line. When a line is clearly Hindi, or you are not sure, use Devanagari.',
].join(' ');

const PROMPTS: Record<ScriptTarget, string> = {
  english: [
    'Each item is one line of a Hindi, Punjabi or Hinglish song, given as a list of words.',
    'Some words are English words written in Devanagari script (for example बेबी = baby, लव = love, आई = I, फ़ोन = phone, पार्टी = party).',
    'Words with the vowel sign ॉ or the letter ऑ are almost always English words (कॉल = call, बॉडी = body, शॉट = shot, ऑन = on, डॉक्टर = doctor): convert every one of them.',
    'Rewrite only those English words in normal English spelling with Latin letters.',
    SOUND_ALIKE,
    PROPER_NOUNS,
    'Leave every Hindi or Urdu word exactly as it is, in Devanagari, even if it sounds like an English word.',
    PUNJABI,
    CONTEXT,
    'Keep any punctuation that is attached to a word.',
  ].join(' '),
  devanagari: [
    'Each item is one line of a Hindi, Punjabi or Hinglish song, given as a list of words.',
    'Some words are Hindi, Urdu or Punjabi words written in Latin letters (for example dil = दिल, hai = है, pyaar = प्यार, tujhe = तुझे).',
    'Rewrite only those words: Hindi and Urdu in standard Hindi Devanagari spelling.',
    PUNJABI,
    'Use chandrabindu (ँ) for a nasalized vowel, not bindu (ं): हूँ, माँ, यहाँ, वहाँ, कहाँ, जहाँ, आँखें, आँसू, चाँद, गाँव, पाँच, साँस, हँसी, जाँ (not हूं, मां, यहां, कहां, आंखें).',
    'Use bindu (ं) only where standard spelling does: when the vowel sign goes above the letter (मैं, में, हैं, नहीं, तुम्हें, क्यों) and for a nasal consonant before another consonant (रंग, अंदर, संग, ज़िंदगी).',
    'Leave every English word exactly as it is, in Latin letters, and leave words already in Devanagari or Gurmukhi unchanged.',
    'A line that is an English sentence stays entirely in English: in "I went to his house and he showed me", every word is English and nothing changes.',
    PROPER_NOUNS,
    CONTEXT,
    'Keep any punctuation that is attached to a word.',
  ].join(' '),
  roman: [
    'Each item is one line of a Hindi, Punjabi or Hinglish song, given as a list of words.',
    'Write every word in Latin letters.',
    'English words written in Devanagari get their normal English spelling (बेबी = baby, लव = love).',
    SOUND_ALIKE,
    'Hindi, Urdu or Punjabi words get the romanization Indian listeners commonly use, without diacritics (दिल = dil, है = hai, प्यार = pyaar, मैं = main, क्या = kya).',
    PROPER_NOUNS,
    CONTEXT,
    'Words already in Latin letters stay as they are, apart from capitalizing proper nouns. Keep any punctuation that is attached to a word.',
  ].join(' '),
};
const RULES = 'Return the same number of words for every line, in the same order. Never translate, merge, split, add or remove words. Return JSON only: {"lines":[{"i":0,"words":["..."]}]}.';

const SCHEMA = {
  type: 'OBJECT',
  properties: { lines: { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: { type: 'INTEGER' }, words: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['i', 'words'] } } },
  required: ['lines'],
};
/** The same Gemini models the translations use, the stronger one first: accuracy matters more than speed here. */
const MODELS = ['gemini-3.5-flash', 'gemini-3.1-flash-lite'];
/** Thinking time for each request: reading whole sentences and the song around them (gande, he, एंड) needs some. */
const THINKING_BUDGET = 4096;
/** The most song lines sent as context with each request. */
const SONG_CONTEXT_LINES = 240;
const BATCH = 40;
/** Lines asked again, a few at a time, so none gets skipped. */
const CAREFUL_BATCH = 8;

/** Ask Gemini for converted words, one array per line (undefined where it gave none). Check each with acceptLine. */
/**
 * Ask Gemini for the converted words of each line. `careful` is for lines that
 * came back unconverted: smaller batches.
 */
export async function convertWords(lines: string[][], target: ScriptTarget, apiKey: string,
  context: { title?: string; artist?: string; lyrics?: string[] } = {}, { careful = false }: { careful?: boolean } = {}): Promise<(string[] | undefined)[]> {
  if (!apiKey) throw new Error('Add a Gemini API key in Settings first (the one used for translations).');
  const out: (string[] | undefined)[] = [];
  const size = careful ? CAREFUL_BATCH : BATCH;
  for (let start = 0; start < lines.length; start += size) {
    const batch = lines.slice(start, start + size);
    // The whole song goes with every batch: a line's meaning (and so "and" or "end")
    // can depend on the lines around it, which may be in no batch at all.
    const payload = { song: { title: context.title || null, artist: context.artist || null,
      lyrics: (context.lyrics ?? []).slice(0, SONG_CONTEXT_LINES) },
      lines: batch.map((words, i) => ({ i, text: words.join(' '), words })) };
    const result = await requestGemini(apiKey, payload, target, MODELS);
    const byIndex = new Map(result.map((line) => [line.i, line.words]));
    batch.forEach((_, i) => out.push(byIndex.get(i)));
  }
  return out;
}

async function requestGemini(key: string, payload: unknown, target: ScriptTarget, models: string[]) {
  let lastError: unknown = null;
  for (const model of models) {
    try {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: `${PROMPTS[target]} ${RULES}` }] },
          contents: [{ role: 'user', parts: [{ text: JSON.stringify(payload) }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA, thinkingConfig: { thinkingBudget: THINKING_BUDGET } },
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
