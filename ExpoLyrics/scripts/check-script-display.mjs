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
assert.equal(H.acceptLine(['दिल', 'है', 'बेबी'], ['dil', 'hai', 'baby'], 'english'), null, 'mixed keeps common Hindi words in Devanagari');
assert.deepEqual(H.acceptLine(['दिल', 'है', 'बेबी'], ['दिल', 'है', 'baby'], 'english'), ['दिल', 'है', 'baby']);
assert.equal(H.acceptLine(['दिल', 'है'], ['dil'], 'roman'), null, 'a different number of words is refused');
assert.equal(H.acceptLine(['दिल', 'hello'], ['dil', 'हेलो'], 'roman'), null, 'a word may only move to the target script');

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
assert.equal(W.songTarget(devanagari, 'mixed'), 'english', 'Mixed: Devanagari songs keep their English words in English letters');
assert.equal(W.songTarget(english, 'mixed'), null, 'Mixed leaves English songs alone (no Gemini calls)');
assert.equal(W.songTarget(hinglish, 'roman'), null, 'a Hinglish song is already romanized');
assert.equal(W.songTarget(devanagari, 'roman'), 'roman');
assert.equal(W.songTarget(hinglish, 'original'), null);
// The safety check for Hinglish to Devanagari: English words must stay English.
assert.deepEqual(H.acceptLine(['tu', 'mera', 'dil', 'baby'], ['तू', 'मेरा', 'दिल', 'baby'], 'devanagari'), ['तू', 'मेरा', 'दिल', 'baby']);
assert.equal(H.acceptLine(['tu', 'mera', 'dil', 'baby'], ['तू', 'मेरा', 'दिल', 'बेबी'], 'devanagari'), null, 'an English word turned into Devanagari is refused');

console.log('Bilingual display checks passed: words across syllables, timing kept, ad-libs, mixed and romanized checks, Hinglish to Devanagari in Mixed.');
