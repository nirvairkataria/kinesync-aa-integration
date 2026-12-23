// "Translate automatically": which songs it translates, and that each song is
// tried once, after its lyrics settle. Run from check-sync-studio.mjs, so the
// test command in package.json (part of the native fingerprint) stays as it is.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = async (file, stubs = {}) => {
  const out = await build({ entryPoints: [path.join(root, file)], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent', alias: { '@': root },
    plugins: [{ name: 'stubs', setup(b) {
      for (const [name, contents] of Object.entries(stubs)) {
        b.onResolve({ filter: new RegExp(`^${name.replace(/[/@.-]/g, '\\$&')}$`) }, () => ({ path: name, namespace: 'stub' }));
      }
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ loader: 'js', contents: stubs[args.path] }));
    } }] });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
};
const D = await load('lib/auto-translate/detect.ts');
const song = (...lines) => lines.map((text, i) => ({ lineStartTime: i * 1000, lineEndTime: i * 1000 + 900, syllables: [{ text, startTime: i * 1000, endTime: i * 1000 + 900 }] }));
const repeat = (lines, times = 4) => Array.from({ length: times }, () => lines).flat();

const english = song(...repeat(['I know you want me baby', 'and all the time I need your love', 'tell me what you feel tonight']));
const devanagari = song(...repeat(['तुझे देखा तो ये जाना सनम', 'प्यार होता है दीवाना सनम']));
const urdu = song(...repeat(['دل دیاں گلاں کراں گے', 'نال نال بہہ کے']));
const hinglish = song(...repeat(['tujhe dekha to yeh jaana sanam', 'pyaar hota hai deewana sanam', 'mera dil tera hai']));
const spanish = song(...repeat(['te quiero más que a mi vida', 'cuando bailamos en la noche', 'eres mi corazón para siempre']));
const korean = song(...repeat(['사랑해 너를 정말', '보고 싶어 오늘 밤']));
const translated = english.map((line) => ({ ...line, translatedText: 'x' }));

assert.equal(D.shouldAutoTranslate(devanagari, 'off', 'English'), false, 'off translates nothing');
for (const [name, lyrics] of [['Devanagari', devanagari], ['Urdu', urdu], ['Hinglish', hinglish]]) {
  assert.equal(D.shouldAutoTranslate(lyrics, 'hindi-urdu', 'English'), true, `${name} is Hindi or Urdu`);
  assert.equal(D.shouldAutoTranslate(lyrics, 'not-english', 'English'), true, `${name} is not English`);
}
for (const [name, lyrics] of [['Spanish', spanish], ['Korean', korean]]) {
  assert.equal(D.shouldAutoTranslate(lyrics, 'hindi-urdu', 'English'), false, `${name} is not Hindi or Urdu`);
  assert.equal(D.shouldAutoTranslate(lyrics, 'not-english', 'English'), true, `${name} is not English`);
}
assert.equal(D.shouldAutoTranslate(english, 'not-english', 'English'), false, 'an English song stays as it is');
assert.equal(D.shouldAutoTranslate(english, 'hindi-urdu', 'English'), false);
assert.equal(D.shouldAutoTranslate(song('hola'), 'not-english', 'English'), false, 'too few words to judge');
assert.equal(D.shouldAutoTranslate([], 'not-english', 'English'), false);
assert.equal(D.shouldAutoTranslate(spanish.map((line) => ({ ...line, translatedText: 'x' })), 'not-english', 'English'), false, 'already translated');
assert.equal(D.shouldAutoTranslate(translated, 'not-english', 'Spanish'), false);
assert.equal(D.shouldAutoTranslate(devanagari, 'hindi-urdu', 'Hindi'), false, 'a Hindi song is not translated into Hindi');
assert.equal(D.shouldAutoTranslate(spanish, 'not-english', 'Hindi'), true, 'other songs still are');

// The watcher: once per song, after the lyrics settle, never during the tour.
const stubs = {
  '@/store/playback-store': `
    let state = { currentTrack: null, lyrics: [], lyricsMetadata: {}, translationLanguage: 'English' };
    const listeners = new Set();
    export const usePlaybackStore = globalThis.__autoTranslateStore = { getState: () => state,
      subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
      setState: (patch) => { const previous = state; state = { ...state, ...patch }; listeners.forEach((l) => l(state, previous)); } };`,
  '@react-native-async-storage/async-storage': `const values = globalThis.__autoTranslateStorage;
    export default { getItem: async (k) => values.get(k) ?? null, setItem: async (k, v) => { values.set(k, v); } };`,
  react: 'export const useEffect = () => {}; export const useState = (v) => [v, () => {}];',
};
globalThis.__autoTranslateStorage = new Map([['kinesync_auto_translate_v1', 'not-english']]);
const W = await load('lib/auto-translate/watch.ts', stubs);
const store = globalThis.__autoTranslateStore;
let clock = 0; const due = new Map(); let nextId = 1;
const timers = { setTimeout: (fn, ms) => { const id = nextId++; due.set(id, [clock + ms, fn]); return id; }, clearTimeout: (id) => due.delete(id) };
const advance = (ms) => { clock += ms; for (const [id, [at, fn]] of [...due]) if (at <= clock) { due.delete(id); fn(); } };
let asked = 0; let touring = false;
const stop = W.startAutoTranslate({ translate: () => { asked++; }, blocked: () => touring, timers, now: () => clock });
await new Promise((resolve) => setTimeout(resolve, 0)); // the saved setting loads

store.setState({ currentTrack: { id: 'a' }, lyrics: spanish });
advance(W.AUTO_TRANSLATE_SETTLE_MS - 1);
assert.equal(asked, 0, 'waits for the lyrics to settle');
store.setState({ lyrics: [...spanish] });
advance(W.AUTO_TRANSLATE_SETTLE_MS - 1);
assert.equal(asked, 0, 'a newer copy of the lyrics restarts the wait');
advance(1);
assert.equal(asked, 1, 'a Spanish song is translated');
// The answer was lost (a lyrics refresh replaced it): asked again, up to the limit.
for (let n = 2; n <= W.AUTO_TRANSLATE_ATTEMPTS; n++) {
  store.setState({ lyrics: [...spanish] }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
  assert.equal(asked, n, `a song still untranslated is asked again (${n})`);
}
store.setState({ lyrics: [...spanish] }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
assert.equal(asked, W.AUTO_TRANSLATE_ATTEMPTS, 'then it gives up for this launch, so a failing song is not asked forever');
store.setState({ currentTrack: { id: 'a2' }, lyrics: spanish }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
store.setState({ lyrics: spanish.map((line) => ({ ...line, translatedText: 'x' })) }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
assert.equal(asked, W.AUTO_TRANSLATE_ATTEMPTS + 1, 'a song whose translation arrived is not asked again');
const base = W.AUTO_TRANSLATE_ATTEMPTS;
store.setState({ currentTrack: { id: 'b' }, lyrics: english }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
assert.equal(asked, base + 1, 'an English song is left alone');
touring = true;
store.setState({ currentTrack: { id: 'c' }, lyrics: korean }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
assert.equal(asked, base + 1, 'not during the player tour');
touring = false;
store.setState({ lyricsMetadata: { translation: { isLoading: true } }, lyrics: [...korean] }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
assert.equal(asked, base + 1, 'not while a translation is already loading');
store.setState({ lyricsMetadata: {}, lyrics: [...korean] }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
assert.equal(asked, base + 2, 'then the Korean song is translated');
store.setState({ currentTrack: { id: 'e' }, lyricsMetadata: { translation: { isLoading: true } }, lyrics: spanish }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
assert.equal(asked, base + 2, 'waits while another translation loads');
store.setState({ lyricsMetadata: {} }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
assert.equal(asked, base + 3, 'and tries once it finishes, even with the lyrics unchanged');
// A loading mark left behind by cancelled work: waited for only so long.
store.setState({ currentTrack: { id: 'f' }, lyricsMetadata: { translation: { isLoading: true, requestedAt: clock } }, lyrics: korean });
advance(W.AUTO_TRANSLATE_SETTLE_MS);
assert.equal(asked, base + 3, 'a fresh loading mark is waited for');
assert.match(W.autoTranslateStatus(), /Waiting for a translation/);
advance(W.AUTO_TRANSLATE_LOADING_STALE_MS);
assert.equal(asked, base + 4, 'a stale one is not, even with nothing else changing');
assert.match(W.autoTranslateStatus(), /Translating/);
store.setState({ currentTrack: { id: 'g' }, lyricsMetadata: { translation: { isLoading: true } }, lyrics: [...korean] });
advance(W.AUTO_TRANSLATE_SETTLE_MS); advance(W.AUTO_TRANSLATE_LOADING_STALE_MS);
assert.equal(asked, base + 5, 'a loading mark without a time goes stale from when it was first seen');
store.setState({ currentTrack: { id: 'h' }, lyricsMetadata: {}, lyrics: english }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
assert.match(W.autoTranslateStatus(), /not in a language the setting covers/, 'says why a song is left alone');
stop();
store.setState({ currentTrack: { id: 'd' }, lyrics: devanagari }); advance(W.AUTO_TRANSLATE_SETTLE_MS);
assert.equal(asked, base + 5, 'stopped');

console.log('Auto-translate checks passed: Hindi, Urdu and Hinglish, other languages, English left alone, already translated, after the lyrics settle, asked again while the translation is missing (up to a limit), stale loading marks and the status line.');
