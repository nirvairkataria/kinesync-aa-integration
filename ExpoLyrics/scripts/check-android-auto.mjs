import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const moduleRoot = path.join(root, 'modules/kinesync-android-auto');
const nativeDir = path.join(moduleRoot, 'android/src/main/java/dev/kineticron/kinesync/androidauto');
const nativeSources = [
  'expo-module.config.json',
  'android/build.gradle',
  'android/src/main/AndroidManifest.xml',
  'android/src/main/res/xml/kinesync_automotive_app_desc.xml',
  'android/src/main/java/dev/kineticron/kinesync/androidauto/CarLyricsModel.kt',
  'android/src/main/java/dev/kineticron/kinesync/androidauto/CarLyricsState.kt',
  'android/src/main/java/dev/kineticron/kinesync/androidauto/CarArtworkLoader.kt',
  'android/src/main/java/dev/kineticron/kinesync/androidauto/KineSyncAndroidAutoModule.kt',
  'android/src/main/java/dev/kineticron/kinesync/androidauto/KineSyncLyricsBrowserService.kt',
  'android/src/test/java/dev/kineticron/kinesync/androidauto/CarLyricsModelTest.kt',
];
for (const source of nativeSources) {
  assert(fs.existsSync(path.join(moduleRoot, source)), `Missing native source: ${source}`);
  const result = spawnSync('git', ['check-ignore', '--no-index', '--quiet', '--', `modules/kinesync-android-auto/${source}`], { cwd: root });
  assert.equal(result.status, 1, `Native source must survive a clean Git checkout: ${source}`);
}

// Autolinking registers the Expo module; Gradle merges the manifest into the app.
const config = JSON.parse(fs.readFileSync(path.join(moduleRoot, 'expo-module.config.json'), 'utf8'));
assert.deepEqual(config.platforms, ['android']);
assert.deepEqual(config.android.modules, ['dev.kineticron.kinesync.androidauto.KineSyncAndroidAutoModule']);
const manifest = fs.readFileSync(path.join(moduleRoot, 'android/src/main/AndroidManifest.xml'), 'utf8');
assert.match(manifest, /android:name="dev\.kineticron\.kinesync\.androidauto\.KineSyncLyricsBrowserService"/);
assert.match(manifest, /<action android:name="android\.media\.browse\.MediaBrowserService" \/>/);
assert.match(manifest, /android:name="com\.google\.android\.gms\.car\.application"\s+android:resource="@xml\/kinesync_automotive_app_desc"/);
assert.match(fs.readFileSync(path.join(moduleRoot, 'android/src/main/res/xml/kinesync_automotive_app_desc.xml'), 'utf8'), /<uses name="media" \/>/);

// JS and native must agree on the bridge names.
const moduleSource = fs.readFileSync(path.join(nativeDir, 'KineSyncAndroidAutoModule.kt'), 'utf8');
const jsSource = fs.readFileSync(path.join(root, 'lib/android-auto.ts'), 'utf8');
const nativeTask = moduleSource.match(/KEEP_ALIVE_TASK = "([^"]+)"/)?.[1];
assert.equal(jsSource.match(/ANDROID_AUTO_KEEP_ALIVE_TASK = '([^']+)'/)?.[1], nativeTask);
assert.match(moduleSource, /Name\("KineSyncAndroidAuto"\)/);
assert.match(jsSource, /requireOptionalNativeModule<AndroidAutoModule>\('KineSyncAndroidAuto'\)/);
for (const name of ['updatePlayback', 'updateLyrics', 'isCarConnected']) {
  assert.match(moduleSource, new RegExp(`Function\\("${name}"\\)`), `native ${name}`);
  assert.match(jsSource, new RegExp(`${name}\\(`), `JS ${name}`);
}
for (const event of ['onCarConnectionChange', 'onTransportCommand']) {
  assert(moduleSource.includes(`"${event}"`), `native event ${event}`);
  assert(jsSource.includes(`'${event}'`), `JS event ${event}`);
}
// Native parses these exact keys (CarLyricsModel.kt).
const modelSource = fs.readFileSync(path.join(nativeDir, 'CarLyricsModel.kt'), 'utf8');
for (const key of ['track', 'id', 'title', 'artist', 'album', 'artworkUrl', 'durationMs', 'isPlaying', 'positionMs', 'status', 'source', 'trackId', 'timing', 'lines', 's', 'e', 't', 'tr']) {
  assert(modelSource.includes(`"${key}"`), `native parser reads ${key}`);
}

const bundled = await build({
  entryPoints: [path.join(root, 'lib/android-auto-snapshot.ts')],
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const {
  makeAndroidAutoPlayback, makeAndroidAutoLyrics, androidAutoPlaybackChanged, androidAutoLyricsChanged,
} = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

const line = (start, end, syllables, extra = {}) => ({ lineStartTime: start, lineEndTime: end, syllables, ...extra });
const base = {
  currentTrack: { id: 'spotify-browser:song:artist', title: '  Song  ', artist: 'Artist', album: 'Album', artworkUrl: 'https://i.scdn.co/image/a', durationMs: 120000 },
  isPlaying: true,
  anchorPositionMs: 1000,
  anchorMonotonicMs: 10000,
  lyrics: [
    line(1000, 4000, [
      { text: 'Hel', startTime: 1000, endTime: 1200, isPartOfWord: true },
      { text: 'lo', startTime: 1200, endTime: 1500, isPartOfWord: false },
      { text: 'world', startTime: 1500, endTime: 4000 },
    ], { translatedText: 'Hola mundo', backgroundSyllables: [{ text: '(ooh)', startTime: 2000, endTime: 3000 }] }),
    line(5000, 8000, [{ text: 'Second line', startTime: 5000, endTime: 8000 }]),
  ],
  lyricsSource: 'spicy-lyrics-syllable',
  lyricsStatusMessage: 'Fetched 2 lines from spicy-lyrics-syllable.',
  playbackMode: 'mobile',
  connectionStatus: 'disconnected',
  showTranslatedText: true,
};

// Playback: KineSync's anchor is projected to the moment of publishing.
const playback = makeAndroidAutoPlayback(base, 12500);
assert.deepEqual(playback.track, {
  id: 'spotify-browser:song:artist', title: 'Song', artist: 'Artist', album: 'Album',
  artworkUrl: 'https://i.scdn.co/image/a', durationMs: 120000,
});
assert.equal(playback.isPlaying, true);
assert.equal(playback.positionMs, 3500);
assert.equal(playback.source, 'Spicy · Karaoke');
assert.equal(makeAndroidAutoPlayback({ ...base, isPlaying: false }, 99999).positionMs, 1000, 'paused position does not advance');
assert.equal(makeAndroidAutoPlayback(base, 10_000_000).positionMs, 120000, 'position clamps to duration');
const offline = makeAndroidAutoPlayback({ ...base, playbackMode: 'desktop' }, 12500);
assert.equal(offline.track, null, 'a disconnected bridge must not show its stale track');
assert.equal(offline.isPlaying, false);
assert.equal(offline.status, 'Desktop Bridge offline');
assert.equal(makeAndroidAutoPlayback({ ...base, currentTrack: null }, 0).status, 'Play a song in Spotify');
assert.equal(makeAndroidAutoPlayback({ ...base, lyrics: [] }, 0).source, '', 'no source label before lyrics load');

// Lyrics: KineSync's own line text, timing, translations and background vocals.
const lyrics = makeAndroidAutoLyrics(base);
assert.equal(lyrics.trackId, base.currentTrack.id);
assert.equal(lyrics.timing, 'synced');
assert.deepEqual(lyrics.lines, [
  { s: 1000, e: 4000, t: 'Hello world (ooh)', tr: 'Hola mundo' },
  { s: 5000, e: 8000, t: 'Second line', tr: '' },
]);
assert.equal(makeAndroidAutoLyrics({ ...base, showTranslatedText: false }).lines[0].tr, '', 'respect the translation toggle');
assert.equal(makeAndroidAutoLyrics({ ...base, lyricsSource: 'lrclib-synced' }).timing, 'synced', 'line-synced sources stay synced');
const staticLyrics = makeAndroidAutoLyrics({
  ...base,
  lyricsSource: 'spicy-lyrics-static',
  lyrics: [line(0, 0, [{ text: 'Plain', startTime: 0, endTime: 0 }])],
});
assert.equal(staticLyrics.timing, 'static');
assert.deepEqual(makeAndroidAutoLyrics({ ...base, lyrics: [] }), { trackId: base.currentTrack.id, timing: 'none', lines: [] });
assert.equal(makeAndroidAutoLyrics({ ...base, playbackMode: 'desktop' }).timing, 'none');

// JSON contract: Android's org.json reads explicit nulls as the string "null".
const assertNoNullStrings = (value, where) => {
  for (const [key, child] of Object.entries(value)) {
    if (key === 'track' && child === null) continue;
    assert.notEqual(child, null, `${where}.${key} must not be null`);
    assert.notEqual(child, undefined, `${where}.${key} must not be undefined`);
    if (typeof child === 'object') assertNoNullStrings(child, `${where}.${key}`);
  }
};
const sparseTrack = { id: 'x', title: undefined, artist: null, durationMs: Number.NaN };
assertNoNullStrings(JSON.parse(JSON.stringify(makeAndroidAutoPlayback({ ...base, currentTrack: sparseTrack }, 0))), 'playback');
assertNoNullStrings(JSON.parse(JSON.stringify(lyrics)), 'lyrics');

// Change detection: anchors and lyrics publish; unrelated store churn does not.
const next = { ...base };
assert.equal(androidAutoPlaybackChanged(next, base), false);
assert.equal(androidAutoLyricsChanged(next, base), false);
assert.equal(androidAutoPlaybackChanged({ ...base, anchorPositionMs: 2000 }, base), true);
assert.equal(androidAutoPlaybackChanged({ ...base, isPlaying: false }, base), true);
assert.equal(androidAutoLyricsChanged({ ...base, anchorPositionMs: 2000 }, base), false, 'seeking does not resend lyrics');
assert.equal(androidAutoLyricsChanged({ ...base, lyrics: [...base.lyrics] }, base), true);
assert.equal(androidAutoLyricsChanged({ ...base, showTranslatedText: false }, base), true);

// Background tracking: the real Spotify browser component keeps monitoring and
// polls the hidden player only while Android Auto is connected.
function renderBrowserInBackground(carConnected) {
  const ts = require('typescript');
  const React = require('react');
  const effects = [], intervals = [], commands = [];
  const playback = { playbackMode: 'mobile', connectionStatus: 'disconnected', currentTrack: null,
    ingestPacket: () => ({ trackChanged: false }), clearLyrics() {}, setLyricsStatusMessage() {} };
  const tour = { active: false, pending: false };
  const mocks = {
    react: { ...React, forwardRef: component => component, useRef: value => ({ current: value }), useCallback: value => value,
      useState: value => [value, () => {}], useEffect: effect => effects.push(effect), useImperativeHandle() {} },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', ScrollView: 'ScrollView', ActivityIndicator: 'Spinner',
      Platform: { OS: 'android', select: options => options.android ?? options.default },
      StyleSheet: { create: value => value, absoluteFill: {} }, AppState: { currentState: 'background', addEventListener: () => ({ remove() {} }) } },
    'react-native-webview': { WebView: 'WebView' }, 'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '@react-native-vector-icons/ionicons': { __esModule: true, default: 'Icon' }, 'expo-router': { router: { push() {} } },
    '@/store/player-tour-store': { usePlayerTourStore: Object.assign(selector => selector ? selector(tour) : tour, { getState: () => tour }) },
    '@/store/spotify-session-store': { useSpotifySessionStore: { getState: () => ({ signedIn: true, loggedOut: false }) } },
    '@/store/playback-store': { usePlaybackStore: { getState: () => playback, subscribe: () => () => {} }, startPlaybackClock() {} },
    '@/lib/android-auto': { isAndroidAutoConnected: () => carConnected, useAndroidAutoStore: selector => selector({ carConnected }) },
    '@/lib/lyrics-sync': { refreshLyricsForCurrentTrack() {} }, '@/lib/mobile-lyrics-settings': { saveMobileLyricsSettings() {} },
    '@/lib/mobile-lyrics-client': { resolveSpotifyCatalogMatch: () => new Promise(() => {}) },
    '@/lib/spotify-browser': { parseBrowserEvent: JSON.parse, isTrustedSpotifyWebViewMessageUrl: () => true, makeBrowserCommandScript: JSON.stringify,
      installBrowserControlPreludeScript: 'prelude', installBrowserControlScript: 'control', spotifyAuthProbeScript: 'auth' },
  };
  const context = { exports: {}, require: name => { assert.ok(name in mocks, name); return mocks[name]; }, Date,
    setTimeout: () => 0, clearTimeout() {}, setInterval: (callback, ms) => { intervals.push({ callback, ms }); return intervals.length; }, clearInterval() {} };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'components/lyrics/spotify-browser-fallback.tsx'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, context);
  const tree = context.exports.SpotifyBrowserFallback({}, null);
  const find = node => !node || typeof node !== 'object' ? null : node.type === 'WebView' ? node :
    React.Children.toArray(node.props?.children).map(find).find(Boolean);
  const webview = find(tree);
  webview.props.ref({ injectJavaScript: command => {
    if (command !== webview.props.injectedJavaScript) commands.push(JSON.parse(command));
  } });
  effects.forEach(effect => effect());
  webview.props.onMessage({ nativeEvent: { data: JSON.stringify({ type: 'ready' }), url: 'https://open.spotify.com' } });
  const monitoring = commands.filter(command => command.type === 'setMonitoring').at(-1);
  const poll = intervals.find(interval => interval.ms === 1000);
  const before = commands.length;
  poll?.callback();
  return { monitoring: monitoring?.enabled, polls: Boolean(poll), polled: commands.slice(before) };
}
const withCar = renderBrowserInBackground(true);
assert.equal(withCar.monitoring, true, 'Android Auto keeps Spotify monitoring on in the background');
assert.equal(withCar.polls, true);
assert.deepEqual(withCar.polled, [{ type: 'readMetadata' }], 'background poll asks the hidden player for a snapshot');
const withoutCar = renderBrowserInBackground(false);
assert.equal(withoutCar.monitoring, false, 'without Android Auto, background behavior is unchanged');
assert.equal(withoutCar.polls, false);

console.log('Android Auto checks passed.');
