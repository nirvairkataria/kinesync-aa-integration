// Auto lyrics source policy: Spicy Lyrics is checked first. Word-by-word Spicy
// is final; line-by-line Spicy is replaced only by a word-by-word source; other
// sources are used when Spicy has nothing. Runs the real fetchBestSyncedLyrics
// with fake source fetchers.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const servicePath = path.join(root, 'lib/mobile-lyrics-service.js');
const bundled = await build({
  entryPoints: [servicePath],
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  plugins: [{
    name: 'expose-internals',
    setup(b) {
      b.onLoad({ filter: /mobile-lyrics-service\.js$/ }, () => ({
        contents: `${fs.readFileSync(servicePath, 'utf8')}\nexport { fetchBestSyncedLyrics as __fetchBest, SOURCE_FETCHERS as __fetchers };\n`,
        loader: 'js',
        resolveDir: path.dirname(servicePath),
      }));
    },
  }],
});
const service = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const { __fetchBest: fetchBest, __fetchers: fetchers } = service;

const durationMs = 200_000;
const track = { trackId: 't', title: 'Song', artist: 'Artist', album: 'Album', durationMs, spotifyTrackId: '1'.repeat(22) };
// Twenty lines spread over the song so every candidate passes coverage checks.
const lines = (wordTimed) => Array.from({ length: 20 }, (_, index) => {
  const start = 5_000 + index * 9_000;
  const words = wordTimed
    ? [{ text: 'word ', startTime: start, endTime: start + 3_000 }, { text: 'two', startTime: start + 3_000, endTime: start + 8_000 }]
    : [{ text: 'word two', startTime: start, endTime: start + 8_000 }];
  return { lineStartTime: start, lineEndTime: start + 8_000, syllables: words };
});
const result = (source, wordTimed) => ({ lyrics: lines(wordTimed), source });
const delay = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));

function stubSources(map) {
  for (const key of Object.keys(fetchers)) {
    fetchers[key] = key in map ? map[key] : async () => null;
  }
}

async function run(map) {
  stubSources(map);
  const progress = [];
  const first = await fetchBest(track, {
    preferredSource: 'auto',
    spicyLyricsPublishableKey: 'sl_pk_test',
    onProgress: (candidate) => progress.push(candidate.source),
  });
  await delay(60);
  return { first: first.source, final: progress.at(-1) ?? first.source, progress };
}

// Kugou word-by-word answers first, but Spicy word-by-word wins and nothing replaces it.
let outcome = await run({
  kugou: async () => delay(1, result('kugou-krc', true)),
  'spicy-lyrics': async () => delay(25, result('spicy-lyrics-syllable', true)),
});
assert.equal(outcome.first, 'spicy-lyrics-syllable', 'Spicy is checked first, without a Kugou flash');
assert.deepEqual(outcome.progress, [], 'word-by-word Spicy is never replaced');

// Spicy only has line lyrics and Kugou has word-by-word: switch to Kugou.
outcome = await run({
  kugou: async () => delay(30, result('kugou-krc', true)),
  'spicy-lyrics': async () => delay(1, result('spicy-lyrics-line', false)),
});
assert.equal(outcome.first, 'spicy-lyrics-line');
assert.equal(outcome.final, 'kugou-krc', 'line-only Spicy upgrades to word-by-word');

// Spicy line lyrics are not replaced by another line-synced source.
outcome = await run({
  lrclib: async () => delay(10, result('lrclib-synced', false)),
  'spicy-lyrics': async () => delay(1, result('spicy-lyrics-line', false)),
});
assert.equal(outcome.final, 'spicy-lyrics-line', 'line lyrics elsewhere do not beat line-only Spicy');

// Spicy has nothing: other sources are used.
outcome = await run({
  kugou: async () => delay(5, result('kugou-krc', true)),
  'spicy-lyrics': async () => null,
});
assert.equal(outcome.final, 'kugou-krc', 'missing Spicy falls back to other sources');

// A manual source only queries that source.
stubSources({ kugou: async () => result('kugou-krc', true), 'spicy-lyrics': async () => result('spicy-lyrics-syllable', true) });
const manual = await fetchBest(track, { preferredSource: 'kugou', spicyLyricsPublishableKey: 'sl_pk_test' });
assert.equal(manual.source, 'kugou-krc', 'manual selection is honoured');

console.log('Auto source policy checks passed: Spicy first, word-by-word final, line-only upgrade, fallback and manual.');
