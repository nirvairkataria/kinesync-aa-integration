// "Join syllables less than" and "Translation lighting": short syllables join
// inside their word only, and the Rust packet asks for whole-line translations
// only when the setting is on. Run from check-sync-studio.mjs, so the test
// command in package.json (part of the native fingerprint) stays as it is.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = async (file) => {
  const out = await build({ entryPoints: [path.join(root, file)], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent', alias: { '@': root } });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
};
const J = await load('lib/join-syllables/join.ts');
const s = (text, startTime, endTime, isPartOfWord) => ({ text, startTime, endTime, ...(isPartOfWord === undefined ? {} : { isPartOfWord }) });
const texts = (syllables) => syllables.map((syllable) => syllable.text);

// lrc.red style: pieces flagged inside the word, the space on the word's last piece.
const beautiful = [s('beau', 0, 80, true), s('ti', 80, 120, true), s('ful ', 120, 400, false), s('day', 400, 700, false)];
const joined = J.joinShortSyllables(beautiful, 100);
assert.deepEqual(texts(joined), ['beauti', 'ful ', 'day'], 'the shortest piece joins its shorter neighbour, then stops once long enough');
assert.deepEqual([joined[0].startTime, joined[0].endTime, joined[0].isPartOfWord], [0, 120, true], 'the joined piece runs from the first start to the last end');
assert.deepEqual(texts(J.joinShortSyllables(beautiful, 1000)), ['beautiful ', 'day'], 'all too short: the word is whole again, never joined to the next word');
assert.equal(J.joinShortSyllables(beautiful, 1000)[0].isPartOfWord, false, 'the whole word ends a word');
assert.equal(J.joinShortSyllables(beautiful, 0), beautiful, 'off: the same syllables');
assert.equal(J.joinShortSyllables(beautiful, 30), beautiful, 'nothing below the threshold: the same syllables');

const words = [s('hi ', 0, 20), s('yo', 20, 40), s('beau', 40, 60), s('ti', 60, 80)];
assert.equal(J.joinShortSyllables(words, 500), words, 'spaces and unflagged Latin letters meeting are word ends, as the player reads them');
assert.deepEqual(texts(J.joinShortSyllables([s('न', 0, 40), s('मस्', 40, 150), s('ते', 150, 400)], 100)), ['नमस्', 'ते'], 'unflagged Devanagari pieces are one word');
assert.deepEqual(texts(J.joinShortSyllables([s('so', 0, 300, true), s('o', 300, 330, true), s('ng', 330, 700, false)], 100)), ['soo', 'ng'], 'a tie goes to the piece after');

const lyrics = [
  { lineStartTime: 0, lineEndTime: 700, syllables: beautiful, backgroundSyllables: [s('o', 0, 30, true), s('oh', 30, 300, false)],
    spicyBackgrounds: [{ lineStartTime: 0, lineEndTime: 300, syllables: [s('o', 0, 30, true), s('oh', 30, 300, false)] }], translatedText: 'x' },
  { lineStartTime: 1000, lineEndTime: 2000, syllables: [s('long ', 1000, 2000, false)] },
];
const shown = J.joinShortSyllablesInLyrics(lyrics, 100);
assert.deepEqual(texts(shown[0].syllables), ['beauti', 'ful ', 'day']);
assert.deepEqual(texts(shown[0].backgroundSyllables), ['ooh'], 'background syllables join too');
assert.deepEqual(texts(shown[0].spicyBackgrounds[0].syllables), ['ooh'], 'Spicy background blocks join too');
assert.equal(shown[0].translatedText, 'x');
assert.equal(shown[1], lyrics[1], 'untouched lines stay the same objects');
assert.equal(beautiful.length, 4, 'the store\'s lyrics are not changed');
assert.equal(J.joinShortSyllablesInLyrics(lyrics, 0), lyrics);

const display = fs.readFileSync(path.join(root, 'lib/display-lyrics.ts'), 'utf8');
assert.match(display, /joinShortSyllablesInLyrics\(scriptLyrics, joinMs\)/, 'every renderer shows the joined syllables');
const auto = fs.readFileSync(path.join(root, 'lib/android-auto.ts'), 'utf8');
assert.match(auto, /joinShortSyllablesInLyrics\(scripted, joinSyllablesMs\(\)\)/, 'the car shows them too');
assert.match(auto, /onJoinSyllablesMsChange\(\(\) => publishLyrics\(\)\)/);
assert.match(auto, /onTranslationWholeLineChange\(\(\) => publishLyrics\(\)\)/);
assert.match(auto, /translationWholeLineEnabled\(\)\);/, 'the car lights translations the same way');

// The setting's value: whole milliseconds, 0 for off.
const setting = await (async () => {
  const out = await build({ entryPoints: [path.join(root, 'lib/join-syllables/setting.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent', alias: { '@': root },
    plugins: [{ name: 'stubs', setup(b) {
      b.onResolve({ filter: /^(react|@react-native-async-storage\/async-storage)$/ }, (args) => ({ path: args.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ loader: 'js', contents: 'export default { getItem: async () => null, setItem: async () => {} }; export const useState = () => []; export const useEffect = () => {};' }));
    } }] });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
})();
assert.deepEqual(['150', '', 'abc', '-5', '99999', '12.6'].map(setting.clampJoinThreshold), [150, 0, 0, 0, setting.JOIN_SYLLABLES_MAX_MS, 13]);

// "Translation lighting": the packet carries translation_line only when it is on, so other packets are as before.
const prep = fs.readFileSync(path.join(root, 'lib/rust-lyrics-preparation.ts'), 'utf8');
assert.match(prep, /\.\.\.\(translationLine \? \{ translation_line: true \} : \{\}\)/);
const view = fs.readFileSync(path.join(root, 'components/lyrics/rust/rust-lyrics-view.tsx'), 'utf8');
assert.match(view, /showTranslation, credits, empty, translationWholeLine\)/, 'the phone passes the setting to the packet');
const rust = fs.readFileSync(path.join(root, '../native/lyrics-renderer/src/scene.rs'), 'utf8');
assert.match(rust, /line\.voice\(index\)\.filter\(\|_\| !settings\.translation_line\)/, 'Rust gives the translation no word timing when whole-line is on');

console.log('Syllable joining and translation lighting checks passed: short pieces join inside their word, words stay apart, backgrounds too, the car follows, and whole-line translations reach Rust.');
