// "Bilingual songs" display and the shared Hindi / English script checks:
// words read across syllables, respelled with every syllable's timing kept.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = async (file) => {
  const out = await build({ entryPoints: [path.join(root, file)], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent', alias: { '@': root } });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
};
const W = await load('lib/script-display/lyric-words.ts');
const H = await load('lib/hindi-script.ts');
const syl = (text, startTime, endTime, extra = {}) => ({ text, startTime, endTime, ...extra });
const text = (syllables) => syllables.map((s) => s.text).join('');

// Word-synced: one syllable per word, trailing spaces kept.
const words = [syl('बेबी ', 0, 400), syl('तू ', 400, 600), syl('मेरी ', 600, 900), syl('जान', 900, 1300)];
assert.deepEqual(W.syllableWords(words).map((w) => w.text), ['बेबी', 'तू', 'मेरी', 'जान']);
const mixed = W.respellSyllables(words, ['baby', 'तू', 'मेरी', 'जान']);
assert.equal(text(mixed), 'baby तू मेरी जान');
assert.deepEqual(mixed.map((s) => [s.startTime, s.endTime]), words.map((s) => [s.startTime, s.endTime]), 'timing is kept');
assert.equal(mixed[1], words[1], 'unchanged syllables are the same objects');

// Spicy's syllables: no spaces, words ended by isPartOfWord: false (one word over two syllables here).
const spicy = [syl('बे', 0, 200, { isPartOfWord: true }), syl('बी', 200, 400, { isPartOfWord: false }), syl('तू', 400, 600, { isPartOfWord: false }), syl('जान', 600, 900, { isPartOfWord: false })];
assert.deepEqual(W.syllableWords(spicy).map((w) => w.text), ['बेबी', 'तू', 'जान'], 'Spicy word flags end words without spaces');
const spicyMixed = W.respellSyllables(spicy, ['baby', 'तू', 'जान']);
assert.deepEqual(spicyMixed.map((s) => s.text), ['ba', 'by', 'तू', 'जान']);
assert.deepEqual(spicyMixed.map((s) => s.isPartOfWord), [true, false, false, false], 'word flags are kept');
// Unflagged Latin syllables meeting letter to letter are separate words, as in the player.
assert.deepEqual(W.syllableWords([syl('hello', 0, 1), syl('world', 1, 2)]).map((w) => w.text), ['hello', 'world']);

// One word over several syllables (karaoke): shared by length, each part non-empty.
const split = [syl('पा', 0, 200, { isPartOfWord: true, graphemes: ['पा'] }), syl('र्टी ', 200, 500), syl('करो', 500, 900)];
const party = W.respellSyllables(split, ['party', 'करो']);
assert.equal(text(party), 'party करो');
assert.ok(party[0].text && party[1].text.trim(), 'both syllables of the word get part of it');
assert.equal(party[0].isPartOfWord, true);
assert.equal(party[0].graphemes, undefined, 'cached graphemes of a respelled syllable are dropped');

// Line-synced: several words in one syllable.
const line = [syl('दिल है बेबी', 0, 3000)];
assert.equal(text(W.respellSyllables(line, ['dil', 'hai', 'baby'])), 'dil hai baby');
assert.equal(W.respellSyllables(line, ['dil', 'hai']), line, 'a different number of words changes nothing');

// Whole lines: the lead, its ad-lib and Spicy's ad-lib blocks.
const lyricLine = { lineStartTime: 0, lineEndTime: 3000, syllables: line, backgroundSyllables: [syl('(बेबी)', 2000, 2500)],
  spicyBackgrounds: [{ lineStartTime: 2000, lineEndTime: 2500, syllables: [syl('(बेबी)', 2000, 2500)] }] };
const roman = W.respellLine(lyricLine, (ws) => ws.map((w) => ({ 'दिल': 'dil', 'है': 'hai', 'बेबी': 'baby', '(बेबी)': '(baby)' })[w] ?? w));
assert.equal(text(roman.syllables), 'dil hai baby');
assert.equal(text(roman.backgroundSyllables), '(baby)');
assert.equal(text(roman.spicyBackgrounds[0].syllables), '(baby)');
assert.equal(W.respellLine(lyricLine, () => null), lyricLine, 'nothing to change: the same line');
assert.equal(W.hasDevanagari([lyricLine]), true);
assert.equal(W.hasDevanagari([{ lineStartTime: 0, lineEndTime: 1, syllables: [syl('hello', 0, 1)] }]), false);

// The shared checks for each target.
assert.deepEqual(H.acceptLine(['दिल', 'है', 'बेबी'], ['dil', 'hai', 'baby'], 'roman'), ['dil', 'hai', 'baby'], 'romanized converts every Hindi word');
assert.deepEqual(H.acceptLine(['दिल', 'है', 'बेबी'], ['dil', 'hai', 'baby'], 'english'), ['दिल', 'है', 'baby'],
  'mixed keeps common Hindi words in Devanagari, and still uses the rest of the line');
assert.deepEqual(H.acceptLine(['दिल', 'है', 'बेबी'], ['दिल', 'है', 'baby'], 'english'), ['दिल', 'है', 'baby']);
assert.equal(H.acceptLine(['दिल', 'है'], ['dil'], 'roman'), null, 'a different number of words is refused');
assert.deepEqual(H.acceptLine(['दिल', 'hello'], ['dil', 'हेलो'], 'roman'), ['dil', 'hello'], 'a word may only move to the target script');
// An English sentence in a Hinglish song keeps its English words (he is not है or ही here).
const sentence = 'I went to his house and he showed me'.split(' ');
assert.ok(H.looksEnglishLine(sentence));
assert.deepEqual(H.acceptLine(sentence, sentence.map((word) => (word === 'he' ? 'ही' : word === 'me' ? 'में' : word)), 'devanagari'), sentence, 'English words in an English line stay');
assert.ok(!H.looksEnglishLine('tu mera dil hai'.split(' ')), 'a Hinglish line is not English');
assert.ok(!H.looksEnglishLine('to tum ho'.split(' ')), 'too short to judge');
assert.deepEqual(H.acceptLine('he to mera dil hai'.split(' '), ['है', 'तो', 'मेरा', 'दिल', 'है'], 'devanagari'), ['है', 'तो', 'मेरा', 'दिल', 'है'], 'in a Hinglish line they can be Hindi');
assert.deepEqual(H.acceptLine(['I', 'love', 'you', 'jaanu'], ['I', 'love', 'you', 'जानू'], 'devanagari'), ['I', 'love', 'you', 'जानू'], 'a Hindi word in a mostly English line still converts');
// Proper nouns: Latin letters and a capital, in any target.
assert.deepEqual(H.acceptLine(['मेरी', 'हीर', 'राँझा'], ['मेरी', 'Heer', 'Ranjha'], 'english'), ['मेरी', 'Heer', 'Ranjha']);
assert.deepEqual(H.acceptLine(['mumbai', 'di', 'kudi'], ['Mumbai', 'ਦੀ', 'ਕੁੜੀ'], 'devanagari'), ['Mumbai', 'ਦੀ', 'ਕੁੜੀ'], 'capitalized, and Punjabi in Gurmukhi');
assert.deepEqual(H.acceptLine(['love', 'you'], ['Love', 'You'], 'roman'), ['Love', 'You'], 'only the case changed: always allowed');
// Punjabi in Gurmukhi, even a word Hindi shares, never Gurmukhi for English.
assert.deepEqual(H.acceptLine(['तैनूं', 'तेरा', 'बेबी'], ['ਤੈਨੂੰ', 'ਤੇਰਾ', 'baby'], 'english'), ['ਤੈਨੂੰ', 'ਤੇਰਾ', 'baby']);
assert.deepEqual(H.acceptLine(['baby', 'tenu'], ['ਬੇਬੀ', 'ਤੈਨੂੰ'], 'devanagari'), ['baby', 'ਤੈਨੂੰ'], 'a common English word stays English');
assert.deepEqual(H.acceptLine(['दिल', 'है'], ['ਦਿਲ', 'ਹੈ'], 'roman'), ['दिल', 'है'], 'romanized never writes Gurmukhi');

// Mixed on a romanized (Hinglish) song: its Hindi words go to Devanagari; English songs stay as they are.
const lyric = (text) => ({ lineStartTime: 0, lineEndTime: 1000, syllables: text.split(' ').map((word, i, all) =>
  ({ text: word + (i < all.length - 1 ? ' ' : ''), startTime: i * 100, endTime: i * 100 + 100 })) });
const hinglish = ['tu mera dil hai baby', 'main tujhe dekhun', 'kya hua yaar tonight', 'tere bina nahi rehna', 'oh oh oh', 'dance with me'].map(lyric);
const english = ['I love you baby', 'tonight we dance', 'hold me close', 'the main road home', 'do it so slow', 'na na na'].map(lyric);
const devanagari = ['तू मेरा दिल है', 'बेबी आई लव यू'].map(lyric);
assert.equal(H.looksLikeRomanHindi(hinglish.map((line) => line.syllables.map((s) => s.text.trim()))), true, 'Hinglish lines are recognized');
assert.equal(H.looksLikeRomanHindi(english.map((line) => line.syllables.map((s) => s.text.trim()))), false,
  'English songs are not Hindi, even with words like "main", "do", "so" and "na"');
assert.equal(W.songTarget(hinglish, 'mixed'), 'devanagari', 'Mixed: Hinglish to Devanagari');
// Short Punjabi and Hinglish lines, most with one such word: still recognized.
const short = ['mainu mili in London', 'oh my bad habit', 'kare woh travel', 'kal jaa rahi Dubai', 'galey utte diamonds', 'shuru se hi baddie hai',
  'down usse kabhi bhi nahi', 'party me karna roll up', 'kehndi jiwein feel', 'kara sakda na koi', 'no guidance', 'teri meri perfect timing'];
assert.equal(H.looksLikeRomanHindi(short.map((line) => line.split(' '))), true, 'a song of short Hinglish and Punjabi lines is recognized');
const french = ['tu ne sais pas', 'je ne veux pas', 'se lever le matin', 'tu es la plus belle', 'ne me quitte pas', 'tu me manques', 'on se voit demain'];
assert.equal(H.looksLikeRomanHindi(french.map((line) => line.split(' '))), false, 'French (tu, ne, se) is not Hindi');
assert.equal(W.songTarget(devanagari, 'mixed'), 'english', 'Mixed: Devanagari songs keep their English words in English letters');
assert.equal(W.songTarget(english, 'mixed'), null, 'Mixed leaves English songs alone (no Gemini calls)');
// Already Mixed: Hindi in Devanagari with English words in English letters is left alone.
const written = ['तू मेरी baby है', 'आज की night हम dance करेंगे', 'दिल मेरा crazy है', 'तेरे बिना मैं lonely हूँ', 'तू मेरा दिल है', 'चल यार'].map(lyric);
assert.equal(W.songTarget(written, 'mixed'), null, 'Mixed: a song already written Mixed is not converted (no Gemini calls)');
assert.equal(W.alreadyMixed(written), true);
assert.equal(W.songTarget(written, 'roman'), 'roman', 'Romanized still converts it');
// Sung sounds and romanized Hindi in Latin letters do not count as English already in English letters.
const sounds = ['oh oh yeah', 'तू मेरा दिल है', 'बेबी आई लव यू', 'na na na hey', 'yaar dil hai', 'मेरी जान'].map(lyric);
assert.equal(W.songTarget(sounds, 'mixed'), 'english', 'oh, yeah and romanized Hindi do not make a song Mixed');
// A few English words in Latin letters among many English words in Devanagari: still converted.
const loose = ['तू मेरी baby है', 'कॉल मी डॉक्टर ऑन द फ़ोन', 'आज की night', 'ऑल नाइट लॉन्ग डॉल', 'dance करो', 'party'].map(lyric);
assert.equal(W.songTarget(loose, 'mixed'), 'english', 'English mostly in Devanagari (ॉ, ऑ) still converts');
// The share: one English word in Latin letters in a long Devanagari song is not enough.
const long = [...Array.from({ length: 20 }, () => lyric('तू मेरा दिल है मेरी जान')), lyric('तू मेरी baby'), lyric('love you'), lyric('my life'), lyric('forever')];
assert.equal(W.songTarget(long, 'mixed'), 'english', 'under 5% of words in English letters: converted');
// Full English lines do not make a song Mixed: only English inside its Hindi lines counts.
const englishLines = ['तू मेरी बेबी है', 'आई लव यू मेरी जान', 'दिल मेरा क्रेज़ी है', 'तेरे बिना मैं लोनली हूँ',
  'I want you to stay tonight', 'baby you are my everything', 'hold me close and never let go', 'dance with me all night'].map(lyric);
assert.equal(W.alreadyMixed(englishLines), false, 'English lines next to Hindi lines spelling English in Devanagari: not already Mixed');
assert.equal(W.songTarget(englishLines, 'mixed'), 'english', 'so it is converted');
// One Hindi line holding all the English words is not enough either.
const oneLine = ['तू मेरी baby crazy lonely night है', 'तू मेरा दिल है', 'चल यार', 'मेरी जान'].map(lyric);
assert.equal(W.alreadyMixed(oneLine), false, `English letters in only one Hindi line (fewer than ${H.ALREADY_MIXED.minLines}): converted`);
// Written Mixed and with full English lines too: still already Mixed.
assert.equal(W.alreadyMixed([...written, ...englishLines.slice(4)]), true, 'English lines do not stop a song written Mixed from counting');
assert.equal(W.songTarget(hinglish, 'roman'), null, 'a Hinglish song is already romanized');
assert.equal(W.songTarget(devanagari, 'roman'), 'roman');
assert.equal(W.songTarget(hinglish, 'original'), null);
// The safety check for Hinglish to Devanagari: English words must stay English.
assert.deepEqual(H.acceptLine(['tu', 'mera', 'dil', 'baby'], ['तू', 'मेरा', 'दिल', 'baby'], 'devanagari'), ['तू', 'मेरा', 'दिल', 'baby']);
assert.deepEqual(H.acceptLine(['tu', 'mera', 'dil', 'baby'], ['तू', 'मेरा', 'दिल', 'बेबी'], 'devanagari'), ['तू', 'मेरा', 'दिल', 'baby'],
  'an English word turned into Devanagari keeps its spelling, and the Hindi words are still converted');
// Hinglish spellings that are also English words are the Hindi ones in a Hinglish song.
assert.deepEqual(H.acceptLine(['dil', 'me', 'to', 'tu', 'the', 'is', 'baar'], ['दिल', 'में', 'तो', 'तू', 'थे', 'इस', 'बार'], 'devanagari'),
  ['दिल', 'में', 'तो', 'तू', 'थे', 'इस', 'बार'], 'me, to, the and is convert in a Hinglish line');
// Lines that still look unconverted are asked again.
assert.equal(H.needsRetry(null, 'devanagari'), true, 'no usable answer');
assert.equal(H.needsRetry(['tu', 'mera', 'dil'], 'devanagari'), true, 'Hindi words left in Latin letters');
assert.equal(H.needsRetry(['तू', 'मेरा', 'दिल', 'baby'], 'devanagari'), false);
assert.equal(H.needsRetry(['दिल', 'hai'], 'roman'), true, 'Devanagari left when romanizing');
assert.equal(H.needsRetry(['दिल', 'baby'], 'english'), false);
assert.equal(H.needsRetry(['दिल', 'कॉल', 'कर'], 'english'), true, 'a ॉ word left in Devanagari is asked again');
assert.equal(H.needsRetry(['ऑन', 'है'], 'english'), true, 'so is an ऑ word');
assert.equal(H.needsRetry(['दिल', 'call', 'कर'], 'english'), false);
assert.deepEqual(H.acceptLine(['मुझे', 'कॉल', 'कर'], ['मुझे', 'call', 'कर'], 'english'), ['मुझे', 'call', 'कर']);

// Each request carries the whole song as context, each line as a sentence, and the sound-alike rules (एंड: "and" or "end").
{
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    const payload = JSON.parse(body.contents[0].parts[0].text);
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ lines: payload.lines.map((line) => ({ i: line.i, words: line.words })) }) }] } }] }) };
  };
  try {
    await H.convertWords([['एंड', 'दैन', 'तू']], 'english', 'key', { title: 't', artist: 'a', lyrics: ['पहली लाइन', 'एंड दैन तू', 'आखिरी लाइन'] });
  } finally {
    globalThis.fetch = realFetch;
  }
  const payload = JSON.parse(sent[0].contents[0].parts[0].text);
  assert.deepEqual(payload.song.lyrics, ['पहली लाइन', 'एंड दैन तू', 'आखिरी लाइन'], 'the whole song goes with the request');
  assert.deepEqual(payload.lines[0], { i: 0, text: 'एंड दैन तू', words: ['एंड', 'दैन', 'तू'] }, 'each line as a sentence and as words');
  const prompt = sent[0].systemInstruction.parts[0].text;
  assert.match(prompt, /song\.lyrics is the whole song/);
  assert.match(prompt, /एंड is "and" far more often than "end"/, 'sound-alike English words are explained');
}

console.log('Bilingual display checks passed: words across syllables, timing kept, ad-libs, mixed and romanized checks, Hinglish to Devanagari in Mixed, per-word checks and retries.');
