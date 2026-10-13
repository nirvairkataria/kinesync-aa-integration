// lyrics-sync: results must apply to the same song even when its metadata is
// filled in during the request, a manually picked source sticks for the song,
// and a late Spotify ID re-checks Auto once (Spicy needs the ID).
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stubs = {
  '@/lib/mobile-lyrics-client': 'export const clearMobileLyricsCache = () => {}; export const fetchMobileLyricsForTrack = (...a) => globalThis.__fetch(...a);',
  '@/lib/mobile-lyrics-vault': 'export const saveMobileVaultLyrics = async () => {};',
  '@/lib/bridge-client': 'export const bridgeClient = {};',
  '@/store/playback-store': 'export const usePlaybackStore = globalThis.__store;',
};
const bundled = await build({
  entryPoints: [path.join(root, 'lib/lyrics-sync.ts')],
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{
    name: 'stubs',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => (args.path in stubs ? { path: args.path, namespace: 'stub' } : null));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: stubs[args.path], loader: 'js' }));
    },
  }],
});

const applied = [];
const state = {
  connectionStatus: 'disconnected',
  currentTrack: { id: 'spotify:track:a', title: 'Song', artist: '', album: '', durationMs: 200000 },
  setLyrics: (lyrics, source) => applied.push(source),
  setLyricsMetadata() {},
  setLyricsStatusMessage() {},
  clearLyrics() {},
};
globalThis.__store = { getState: () => state };
const requests = [];
let respond = null;
globalThis.__fetch = (track, options) => {
  requests.push({ source: options.preferredSource, spotifyTrackId: track.spotifyTrackId || '' });
  return new Promise((resolve) => { respond = resolve; });
};
const sync = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const flush = () => new Promise((resolve) => setImmediate(resolve));
const lyricsPacket = (source) => ({ type: 'lyrics', trackId: state.currentTrack.id, lyrics: [{ lineStartTime: 0, lineEndTime: 1, syllables: [] }], source });

// The detector fills in artist/album/Spotify ID while the request is in flight.
void sync.refreshLyricsForCurrentTrack('auto');
await flush();
state.currentTrack = { ...state.currentTrack, artist: 'Artist', album: 'Album', durationMs: 200123, spotifyTrackId: '1'.repeat(22) };
respond(lyricsPacket('kugou-krc'));
await flush(); await flush();
assert.deepEqual(applied, ['kugou-krc'], 'lyrics for the same song are applied despite metadata changes');
assert.equal(requests.length, 2, 'a late Spotify ID re-checks Auto once so Spicy can be tried');
assert.equal(requests[1].spotifyTrackId, '1'.repeat(22));
respond(lyricsPacket('spicy-lyrics-syllable'));
await flush(); await flush();
assert.equal(applied.at(-1), 'spicy-lyrics-syllable');
assert.equal(requests.length, 2, 'the Spotify ID re-check runs only once');

// A different song: stale results are still dropped.
void sync.refreshLyricsForCurrentTrack('auto');
await flush();
state.currentTrack = { ...state.currentTrack, id: 'spotify:track:b' };
const before = applied.length;
respond(lyricsPacket('lrclib'));
await flush(); await flush();
assert.equal(applied.length, before, 'lyrics for a previous song are not applied');

// Manual choice sticks for the current song across automatic refreshes.
void sync.selectLyricsSourceForCurrentTrack('netease');
await flush();
assert.equal(requests.at(-1).source, 'netease');
respond(lyricsPacket('netease-yrc'));
void sync.refreshLyricsForCurrentTrack('auto');
await flush();
assert.equal(requests.at(-1).source, 'netease', 'automatic refresh keeps the manual source');
respond(lyricsPacket('netease-yrc'));
void sync.selectLyricsSourceForCurrentTrack('auto');
await flush();
assert.equal(requests.at(-1).source, 'auto', 'choosing Auto clears the manual source');
respond(lyricsPacket('kugou-krc'));
await flush();
void sync.selectLyricsSourceForCurrentTrack('netease');
await flush();
respond(lyricsPacket('netease-yrc'));
state.currentTrack = { ...state.currentTrack, id: 'spotify:track:c', spotifyTrackId: '' };
void sync.refreshLyricsForCurrentTrack('auto');
await flush();
assert.equal(requests.at(-1).source, 'auto', 'the next song starts on Auto again');

console.log('Lyrics sync checks passed: same-song results apply, late Spotify ID re-check, manual source sticks per song.');
