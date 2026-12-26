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
// The whole word is judged: "beautiful" (0 to 400 ms) keeps its syllables at
// 100 even though "beau" and "ti" are each under it, and is whole again at 500.
assert.equal(J.joinShortSyllables(beautiful, 100), beautiful, 'a word longer than the threshold keeps its syllables, short ones included');
assert.equal(J.joinShortSyllables(beautiful, 400), beautiful, 'a word exactly as long as the threshold keeps them too');
const joined = J.joinShortSyllables(beautiful, 401);
assert.deepEqual(texts(joined), ['beautiful ', 'day'], 'a word shorter than the threshold is whole again, never joined to the next word');
assert.deepEqual([joined[0].startTime, joined[0].endTime, joined[0].isPartOfWord], [0, 400, false], 'the whole word runs from the first start to the last end, and ends a word');
assert.equal(J.joinShortSyllables(beautiful, 0), beautiful, 'off: the same syllables');
assert.equal(J.joinShortSyllables(beautiful, 30), beautiful, 'nothing below the threshold: the same syllables');
assert.deepEqual(texts(J.joinShortSyllables([s('a', 0, 140, true), s('b', 140, 280, true), s('c', 280, 420, false)], 450)), ['abc'], 'three short syllables in a 420 ms word at 450: one piece');
assert.deepEqual(texts(J.joinShortSyllables([s('long', 0, 400, true), s('x', 400, 450, true), s('y', 450, 500, false)], 150)), ['long', 'x', 'y'], 'no partial joins inside a long word');

// "Also join if a syllable is under": only the short syllables join; long sung ones stay.
// dis·gus·ting, 560 ms in all, with "dis" and "gus" flashing by.
const disgusting = [s('dis', 0, 60, true), s('gus', 60, 120, true), s('ting ', 120, 560, false), s('day', 560, 900, false)];
assert.equal(J.joinShortSyllables(disgusting, 300), disgusting, 'the word rule alone leaves a long word split');
const uneven = J.joinShortSyllables(disgusting, { syllableMs: 100 });
assert.deepEqual(texts(uneven), ['disgus', 'ting ', 'day'], 'the two short syllables join each other, the long one stays its own');
assert.deepEqual([uneven[0].startTime, uneven[0].endTime, uneven[0].isPartOfWord], [0, 120, true], 'the joined piece spans both and still continues the word');
assert.deepEqual(texts(J.joinShortSyllables(disgusting, { syllableMs: 200 })), ['disgusting ', 'day'], 'still short after joining: on to the shorter neighbour');
assert.equal(J.joinShortSyllables(disgusting, { syllableMs: 60 }), disgusting, 'a syllable exactly at the threshold keeps the split');
assert.deepEqual(texts(J.joinShortSyllables([s('beau', 0, 200, true), s('ti', 200, 250, true), s('ful', 250, 900, false)], { syllableMs: 100 })), ['beauti', 'ful'], 'a lone short syllable joins its shorter neighbour');
assert.deepEqual(texts(J.joinShortSyllables([s('a', 0, 300, true), s('b', 300, 350, true), s('c', 350, 650, false)], { syllableMs: 100 })), ['a', 'bc'], 'on a tie, the next one');
assert.deepEqual(texts(J.joinShortSyllables(disgusting, { wordMs: 600, syllableMs: 100 })), ['disgusting ', 'day'], 'a word under the word rule goes whole first');
assert.equal(J.joinShortSyllables(disgusting, { wordMs: 0, syllableMs: 0 }), disgusting, 'both off: the same syllables');
const even = [s('beau', 0, 200, true), s('ti', 200, 400, true), s('ful', 400, 650, false)];
assert.equal(J.joinShortSyllables(even, { syllableMs: 150 }), even, 'an evenly split word keeps its syllables');
assert.equal(J.joinRuleOn({ syllableMs: 120 }), true);
assert.equal(J.joinRuleOn({}), false);

const words = [s('hi ', 0, 20), s('yo', 20, 40), s('beau', 40, 60), s('ti', 60, 80)];
assert.equal(J.joinShortSyllables(words, 500), words, 'spaces and unflagged Latin letters meeting are word ends, as the player reads them');
assert.deepEqual(texts(J.joinShortSyllables([s('न', 0, 40), s('मस्', 40, 150), s('ते', 150, 400)], 500)), ['नमस्ते'], 'unflagged Devanagari pieces are one word');

const lyrics = [
  { lineStartTime: 0, lineEndTime: 700, syllables: beautiful, backgroundSyllables: [s('o', 0, 30, true), s('oh', 30, 300, false)],
    spicyBackgrounds: [{ lineStartTime: 0, lineEndTime: 300, syllables: [s('o', 0, 30, true), s('oh', 30, 300, false)] }], translatedText: 'x' },
  { lineStartTime: 1000, lineEndTime: 2000, syllables: [s('long ', 1000, 2000, false)] },
];
const shown = J.joinShortSyllablesInLyrics(lyrics, 401);
assert.deepEqual(texts(shown[0].syllables), ['beautiful ', 'day']);
assert.deepEqual(texts(shown[0].backgroundSyllables), ['ooh'], 'background syllables join too');
assert.deepEqual(texts(shown[0].spicyBackgrounds[0].syllables), ['ooh'], 'Spicy background blocks join too');
assert.equal(shown[0].translatedText, 'x');
assert.equal(shown[1], lyrics[1], 'untouched lines stay the same objects');
assert.equal(beautiful.length, 4, 'the store\'s lyrics are not changed');
assert.equal(J.joinShortSyllablesInLyrics(lyrics, 0), lyrics);

const display = fs.readFileSync(path.join(root, 'lib/display-lyrics.ts'), 'utf8');
assert.match(display, /joinShortSyllablesInLyrics\(scriptLyrics, \{ wordMs, syllableMs \}\)/, 'every renderer shows the joined syllables');
const auto = fs.readFileSync(path.join(root, 'lib/android-auto.ts'), 'utf8');
assert.match(auto, /joinShortSyllablesInLyrics\(scripted, isJoinIgnored\(stored\.currentTrack\) \? 0 : joinRuleNow\(\)\)/, 'the car shows them too');
assert.match(auto, /onJoinSyllablesMsChange\(\(\) => publishLyrics\(\)\)/);
assert.match(auto, /onJoinSyllableMinMsChange\(\(\) => publishLyrics\(\)\)/, 'the car follows the syllable setting too');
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

// Sync Studio's "Join short syllables": the same rule, saved into the project, in the picked lines or the whole song.
{
  const A = await load('lib/sync-studio/advanced.ts');
  const u = (text, start, end, joinNext) => ({ text, start, end, ...(joinNext ? { joinNext: true } : {}) });
  const row = (id, words) => ({ id, words, start: words[0].start, end: words.at(-1).end, background: false });
  const project = { version: 1, title: 't', artist: 'a', updatedAt: 0, lines: [
    row('a', [u('beau', 0, 80, true), u('ti', 80, 120, true), u('ful', 120, 400), u('day', 400, 700)]),
    row('b', [u('o', 1000, 1030, true), u('oh', 1030, 1300)]),
    row('c', [u('un', 2000, 2020, true), u('synced', null, null)]),
  ] };
  assert.equal(A.joinShortSyllablesIn(project, null, 100).joins, 0, 'words longer than the threshold keep their syllables');
  const all = A.joinShortSyllablesIn(project, null, 401);
  assert.deepEqual(all.project.lines[0].words.map((w) => w.text), ['beautiful', 'day']);
  assert.deepEqual([all.project.lines[0].words[0].start, all.project.lines[0].words[0].end, all.project.lines[0].words[0].joinNext], [0, 400, undefined], 'the whole word, ending where it did');
  assert.deepEqual(all.project.lines[1].words.map((w) => w.text), ['ooh']);
  assert.equal(all.project.lines[2], project.lines[2], 'a word with an unsynced syllable is left alone');
  assert.deepEqual([all.words, all.joins], [2, 3]);
  const picked = A.joinShortSyllablesIn(project, [1], 401);
  assert.equal(picked.project.lines[0], project.lines[0], 'only the picked lines');
  assert.deepEqual(picked.project.lines[1].words.map((w) => w.text), ['ooh']);
  const uneven = A.joinShortSyllablesIn(project, null, { syllableMs: 1000 });
  assert.ok(uneven.joins > 0, 'Sync Studio takes the syllable rule too');
  const none = A.joinShortSyllablesIn(project, null, 10);
  assert.equal(none.project, project, 'nothing short enough: the same project');
  assert.match(fs.readFileSync(path.join(root, 'components/sync-studio/advanced-panel.tsx'), 'utf8'), /joinShortSyllablesIn\(p, scope, rule, /, 'the Advanced panel offers it');
}

// "Keep English compound words split": a split between two English words stays; each side joins on its own.
{
  const C = await load('lib/sync-studio/compound-words.ts');
  for (const [a, b] of [['some', 'thing'], ['flat', 'line'], ['heart', 'break'], ['no', 'thing'], ['to', 'night'], ['in', 'side'], ['my', 'self'],
    ['up', 'stairs'], ['in', 'to'], ['night', 'mare'], ['sun', 'shine'], ['every', 'thing'], ['Some', 'one’s'], ['self-', 'destruction']]) {
    assert.ok(C.isCompoundSplit(a, b), `${a}·${b} is a compound split`);
  }
  for (const [a, b] of [['beau', 'tiful'], ['hel', 'lo'], ['mo', 'ney'], ['to', 'gether'], ['som', 'ething'], ['someth', 'ing'], ['बे', 'वफ़ा'], ['ca', 'fé']]) {
    assert.ok(!C.isCompoundSplit(a, b), `${a}·${b} is not a compound split`);
  }
  const A = await load('lib/sync-studio/advanced.ts');
  const u = (text, start, end, joinNext) => ({ text, start, end, ...(joinNext ? { joinNext: true } : {}) });
  const project = { version: 1, title: 't', artist: 'a', updatedAt: 0, lines: [{ id: 'a', background: false, start: 0, end: 1000, words: [
    u('some', 0, 90, true), u('th', 90, 130, true), u('ing', 130, 300), u('flat', 400, 500, true), u('line', 500, 600), u('beau', 600, 700, true), u('ti', 700, 750, true), u('ful', 750, 1000)] }] };
  const kept = A.joinShortSyllablesIn(project, null, 350, { keepCompounds: true }).project.lines[0].words.map((w) => w.text);
  assert.deepEqual(kept, ['some', 'thing', 'flat', 'line', 'beau', 'ti', 'ful'], 'compound halves stay apart (each judged on its own), the long word keeps its syllables');
  const all = A.joinShortSyllablesIn(project, null, 350).project.lines[0].words.map((w) => w.text);
  assert.deepEqual(all, ['something', 'flatline', 'beau', 'ti', 'ful'], 'without the box, compounds are judged like any word');
  assert.match(fs.readFileSync(path.join(root, 'components/sync-studio/advanced-panel.tsx'), 'utf8'), /joinShortSyllablesIn\(p, scope, rule, \{ keepCompounds \}\)/);
}

// The car keeps the phone's packet settings (whole-line translations) and only adds its own.
// "Ignore for this song": kept by artist and title, saved, and followed by the phone and the car.
{
  const storage = new Map();
  globalThis.__joinIgnoredStorage = storage;
  const out = await build({ entryPoints: [path.join(root, 'lib/join-syllables/ignored.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent', alias: { '@': root },
    plugins: [{ name: 'stubs', setup(b) {
      b.onResolve({ filter: /^(@react-native-async-storage\/async-storage|react)$/ }, (args) => ({ path: args.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: args.path === 'react' ? 'export const useEffect = () => {}; export const useState = (v) => [v, () => {}];'
        : 'const m = globalThis.__joinIgnoredStorage; export default { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => { m.set(k, v); } };' }));
    } }] });
  const I = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(I.joinIgnoreKey({ title: '  Kesariya ', artist: 'Arijit  Singh' }), I.joinIgnoreKey({ title: 'kesariya', artist: 'arijit singh' }), 'case and spacing do not matter');
  assert.equal(I.joinIgnoreKey({ artist: 'x' }), '', 'no title, no entry');
  assert.equal(I.isJoinIgnored({ title: 'Kesariya', artist: 'Arijit Singh' }), false);
  let told = 0; I.onJoinIgnoredChange(() => told++);
  I.setJoinIgnored({ title: 'Kesariya', artist: 'Arijit Singh' }, true); await settle(); await settle();
  assert.equal(I.isJoinIgnored({ title: 'KESARIYA', artist: 'Arijit Singh' }), true, 'ignored');
  assert.equal(I.isJoinIgnored({ title: 'Kesariya', artist: 'Someone Else' }), false, 'only that artist\'s song');
  assert.ok(told > 0, 'listeners hear about it');
  const saved = I.parseIgnoredSongs(storage.get('kinesync_join_syllables_ignored_v1'));
  assert.deepEqual(saved.map((song) => [song.title, song.artist]), [['Kesariya', 'Arijit Singh']], 'saved with the song\'s name for the list');
  I.setJoinIgnored(saved[0], false); await settle(); await settle();
  assert.equal(I.isJoinIgnored({ title: 'Kesariya', artist: 'Arijit Singh' }), false, 'joined again');
  assert.deepEqual(I.parseIgnoredSongs(storage.get('kinesync_join_syllables_ignored_v1')), []);
  assert.deepEqual(I.parseIgnoredSongs('not json'), []);
  assert.match(fs.readFileSync(path.join(root, 'lib/display-lyrics.ts'), 'utf8'), /const wordMs = ignored \? 0 : wordThreshold;\n  const syllableMs = ignored \? 0 : syllableThreshold;/, 'the phone skips ignored songs');
  assert.match(fs.readFileSync(path.join(root, 'lib/android-auto.ts'), 'utf8'), /isJoinIgnored\(stored\.currentTrack\) \? 0 : joinRuleNow\(\)/, 'so does the car');
}

const car = fs.readFileSync(path.join(root, 'modules/kinesync-android-auto/android/src/main/java/dev/kineticron/kinesync/androidauto/CarRustLyrics.kt'), 'utf8');
assert.match(car, /root\.optJSONObject\("settings"\)\?\.let \{/, 'the car edits the settings in place, so translation_line reaches Rust');
assert.doesNotMatch(car, /put\("settings"/, 'the car never replaces the settings');

console.log('Syllable joining and translation lighting checks passed: words shorter than the threshold are whole again, longer ones keep their syllables, words stay apart, backgrounds too, the Sync Studio tool with compound words kept, the car follows, songs set to be ignored are left alone, and whole-line translations reach Rust on the phone and the car.');
