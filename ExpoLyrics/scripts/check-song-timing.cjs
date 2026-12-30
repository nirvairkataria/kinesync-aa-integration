// This fork: a song's own lyrics timing (lib/song-timing.ts) is used instead of
// Playback Compensation while it plays, moves the lyrics at once when set or
// removed, and is kept between launches.
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { build } = require('esbuild');
const root = path.resolve(__dirname, '..');

async function loadStore(values) {
  const mocks = {
    'expo-constants': { default: {} }, '@/lib/artwork': { resolvePacketArtworkUrl: (previous) => previous }, '@/lib/spotify-detector/timing-diagnostics': {}, '@/lib/bridge-settings': {}, '@/lib/network': {},
    'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) }, Platform: { OS: 'web' } },
    '@react-native-async-storage/async-storage': {
      getItem: async (key) => values.get(key) ?? null,
      setItem: async (key, value) => { values.set(key, value); },
      multiRemove: async () => {},
    },
  };
  // One bundle, so the store and the test share one copy of lib/song-timing.
  const code = (await build({ stdin: { contents: "export * from './store/playback-store'; export * as timing from './lib/song-timing';", resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', write: false,
    plugins: [{ name: 'boundaries', setup(b) { b.onResolve({ filter: /.*/ }, (args) => (args.path in mocks ? { path: args.path, external: true } : undefined)); } }],
    external: Object.keys(mocks) })).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: (name) => (name in mocks ? mocks[name] : require(name)),
    __DEV__: false, process, console, setTimeout, clearTimeout, setInterval, clearInterval, performance });
  return { store: module.exports.usePlaybackStore, timing: module.exports.timing };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

(async () => {
  const values = new Map([['kinesync_playback_compensation_ms', '200']]);
  const { store, timing } = await loadStore(values);
  await flush();
  const s = () => store.getState();
  s().setPlaybackMode('mobile');
  const packet = (id, title, positionMs, isPlaying = false) => ({ trackId: id, title, artist: 'Artist', album: '', durationMs: 200000,
    positionMs, isPlaying, timestamp: Date.now(), capturedAtMs: Date.now() });
  s().ingestPacket(packet('a', 'Early Song', 10000), 'mobile');
  assert.equal(s().appliedCompensationMs, 200, 'a song without its own timing uses Playback Compensation');
  assert.equal(s().anchorPositionMs, 10200);
  timing.setSongTiming({ title: 'Early  song', artist: 'artist' }, 600);
  await flush();
  assert.equal(s().appliedCompensationMs, 600, 'setting the playing song\'s timing applies it (same song: case and spacing ignored)');
  assert.equal(s().anchorPositionMs, 10600, 'and moves the lyrics at once');
  timing.setSongTiming({ title: 'Early Song', artist: 'Artist' }, null);
  await flush();
  assert.equal(s().anchorPositionMs, 10200, 'removing it goes back to Playback Compensation at once');
  timing.setSongTiming({ title: 'Early Song', artist: 'Artist' }, 9000);
  await flush();
  assert.equal(s().appliedCompensationMs, 4000, 'kept within the same range as Playback Compensation');
  timing.setSongTiming({ title: 'Early Song', artist: 'Artist' }, 600);
  await flush();
  assert.deepEqual(JSON.parse(values.get('kinesync_song_timing_v1')).map((song) => [song.key, song.ms]), [['artist\nearly song', 600]], 'saved');

  // The bundled store has its own copy of lib/song-timing; reach it through storage like a relaunch would,
  // and through the store's own refresh for the live change.
  const { store: relaunched } = await loadStore(values);
  await flush();
  const r = () => relaunched.getState();
  r().setPlaybackMode('mobile');
  r().ingestPacket(packet('a', 'Early Song', 10000), 'mobile');
  assert.equal(r().playbackCompensationMs, 200, 'Playback Compensation itself is unchanged');
  assert.equal(r().appliedCompensationMs, 600, 'the song uses its own timing');
  assert.equal(r().anchorPositionMs, 10600);
  r().ingestPacket(packet('b', 'Other Song', 5000), 'mobile');
  assert.equal(r().appliedCompensationMs, 200, 'the next song goes back to Playback Compensation');
  assert.equal(r().anchorPositionMs, 5200);
  r().ingestPacket(packet('a', 'Early Song', 1000), 'mobile');
  assert.equal(r().anchorPositionMs, 1600, 'and the song gets its own again when it plays');
  r().setPlaybackCompensationMs(300);
  assert.equal(r().anchorPositionMs, 1600, 'changing Playback Compensation leaves a song with its own timing alone');
  r().ingestPacket(packet('b', 'Other Song', 5000), 'mobile');
  assert.equal(r().anchorPositionMs, 5300, 'but other songs follow it');
  r().setPlaybackCompensationMs(100);
  assert.equal(r().anchorPositionMs, 5100, 'at once');
  console.log('Song timing checks passed: a song\'s own timing replaces Playback Compensation while it plays, other songs keep it, saved between launches.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
