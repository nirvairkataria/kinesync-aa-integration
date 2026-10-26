// Floating lyrics (Android): off by default and fully off when turned off,
// starts only with "Display over other apps", and the player behind the
// card rests while it is open. Native pieces are checked by source.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const calls = [];
const storage = new Map();
let permitted = false;
let appStateListener = null;
let stateListener = null;
globalThis.__native = {
  canDrawOverlays: () => permitted,
  openOverlaySettings: () => { calls.push('settings'); return true; },
  start: () => { calls.push('start'); return permitted; },
  stop: () => calls.push('stop'),
  getState: () => ({ mode: 'hidden', appVisible: true }),
  addListener: (name, listener) => { if (name === 'onState') stateListener = listener; },
};
globalThis.__storage = storage;
globalThis.__registered = [];
globalThis.__appState = { addEventListener: (name, listener) => { appStateListener = listener; } };

const stubs = {
  '@react-native-async-storage/async-storage': 'export default { getItem: async (k) => globalThis.__storage.get(k) ?? null, setItem: async (k, v) => { globalThis.__storage.set(k, v); } };',
  expo: 'export class NativeModule {} export const requireOptionalNativeModule = () => globalThis.__native;',
  'react-native': "export const Platform = { OS: 'android' }; export const AppState = globalThis.__appState; export const AppRegistry = { registerComponent: (name) => globalThis.__registered.push(name) };",
  '@/components/floating-lyrics/floating-lyrics-root': 'export const FloatingLyricsRoot = () => null;',
  zustand: 'export const create = (init) => { let state; const listeners = new Set(); const api = { getState: () => state, setState: (p) => { state = { ...state, ...(typeof p === "function" ? p(state) : p) }; listeners.forEach((l) => l(state)); } }; state = init(api.setState, api.getState); const hook = (sel) => sel(state); Object.assign(hook, api); return hook; };',
};
const bundled = await build({
  entryPoints: [path.join(root, 'lib/floating-lyrics.ts')],
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{
    name: 'stubs',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => (args.path in stubs ? { path: args.path, namespace: 'stub' } : null));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: stubs[args.path], loader: 'js' }));
    },
  }],
});
const flush = () => new Promise((resolve) => setImmediate(resolve));
const floating = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
await flush();

assert.equal(floating.useFloatingLyrics.getState().enabled, false, 'off by default');
assert.deepEqual(calls, [], 'nothing starts while it is off');
assert.deepEqual(globalThis.__registered, ['KineSyncFloatingLyrics'], 'the card component is registered for the native surface');

// Turning it on without the permission opens the system screen instead.
floating.setFloatingLyricsEnabled(true);
assert.deepEqual(calls, ['settings']);
assert.equal(storage.get('kinesync_floating_lyrics_enabled'), '1');
// Back from the permission screen with it allowed: it starts.
permitted = true;
appStateListener('active');
assert.deepEqual(calls, ['settings', 'start']);
assert.equal(floating.useFloatingLyrics.getState().permitted, true);
appStateListener('active');
assert.equal(calls.filter((call) => call === 'start').length, 1, 'starts once per grant');

// Native state drives whether the card covers the player.
stateListener({ mode: 'card', appVisible: false, controls: true, fontScale: 0.8 });
assert.equal(floating.useFloatingLyrics.getState().controls, true, 'the controls toggle reaches the card');
assert.equal(floating.useFloatingLyrics.getState().fontScale, 0.8, 'the text size reaches the card');
assert.equal(floating.selectFloatingCardCovering(floating.useFloatingLyrics.getState()), true);
stateListener({ mode: 'bubble', appVisible: false });
assert.equal(floating.selectFloatingCardCovering(floating.useFloatingLyrics.getState()), false, 'the bubble alone covers nothing');
stateListener({ mode: 'hidden', appVisible: true });
assert.equal(floating.selectFloatingCardCovering(floating.useFloatingLyrics.getState()), false);

// Turning it off stops the service completely.
floating.setFloatingLyricsEnabled(false);
assert.equal(calls.at(-1), 'stop');
assert.equal(storage.get('kinesync_floating_lyrics_enabled'), '0');
permitted = true;
appStateListener('active');
assert.equal(calls.at(-1), 'stop', 'a later grant does not start it while off');

// Native side.
const service = read('modules/kinesync-floating-lyrics/android/src/main/java/dev/kineticron/kinesync/floatinglyrics/FloatingLyricsService.kt');
assert.match(service, /if \(appVisible \|\| resumedHost \|\| host\.lifecycleState == LifecycleState\.RESUMED\) return\n\s+host\.onHostResume\(null\)/,
  'React Native is resumed only for the open card with KineSync in the background');
assert.match(service, /private fun hideCard\(\) \{\n\s+stopSurface\(\)/, 'closing the card stops its React surface');
assert.match(service, /return START_NOT_STICKY/);
// Hold the top bar and pinch with a second finger to change the card's height (kept between visits).
assert.match(service, /isMotionEventSplittingEnabled = false/, 'a second finger on the lyrics still belongs to the top bar drag');
assert.match(service, /MotionEvent\.ACTION_POINTER_DOWN -> if \(event\.pointerCount == 2\)/);
assert.match(service, /params\.height = \(startHeight \* span\(event\) \/ startSpan\)\.roundToInt\(\)\.coerceIn\(minCardHeight\(\), maxCardHeight\(\)\)/);
assert.match(service, /prefs\.getInt\("cardHeight"/);
// The playback controls toggle on the top bar reaches the card through the state event.
assert.match(service, /putBoolean\("controls", controls\)/);
assert.match(service, /FOREGROUND_SERVICE_TYPE_SPECIAL_USE/);
const manifest = read('modules/kinesync-floating-lyrics/android/src/main/AndroidManifest.xml');
assert.match(manifest, /android:foregroundServiceType="specialUse"/);
assert.match(manifest, /android\.permission\.SYSTEM_ALERT_WINDOW/);
const app = JSON.parse(read('app.json'));
assert.ok(!app.expo.android.blockedPermissions.includes('android.permission.SYSTEM_ALERT_WINDOW'), 'the overlay permission is not stripped from the build');
for (const file of ['android/build.gradle', 'android/src/main/AndroidManifest.xml', 'android/src/main/java/dev/kineticron/kinesync/floatinglyrics/FloatingLyricsService.kt']) {
  const check = spawnSync('git', ['check-ignore', '--no-index', '-q', `modules/kinesync-floating-lyrics/${file}`], { cwd: root });
  assert.equal(check.status, 1, `${file} is committed, not ignored`);
}

// The player behind the card rests while it is open, and the card's lyrics never pinch-zoom.
assert.match(read('app/(tabs)/index.tsx'), /const isScreenFocused = screenFocused && !floatingCardCovering;/);
assert.match(read('components/floating-lyrics/floating-lyrics-root.tsx'), /pinchEnabled=\{false\}/);
assert.match(read('components/floating-lyrics/floating-lyrics-root.tsx'), /onPress=\{playerControls\.togglePlayPause\}/);
// The card looks like the player: the same moving artwork blur, and a tapped line seeks there.
assert.match(read('components/floating-lyrics/floating-lyrics-root.tsx'), /<ArtworkBackground uri=\{artwork\} playing=\{playing\} active \/>/);
assert.match(read('components/floating-lyrics/floating-lyrics-root.tsx'), /tapToSeekEnabled onLinePress=\{playerControls\.seekToLine\}/);
// A− and A+ on the top bar change the card's text size, remembered natively and sent with the state.
assert.match(service, /putDouble\("fontScale", fontScale\.toDouble\(\)\)/);
assert.match(service, /headerButton\("A−", "Smaller lyrics"\) \{ changeFontScale\(-FONT_STEP\) \}/);
assert.match(read('components/floating-lyrics/floating-lyrics-root.tsx'), /fontScale=\{fontScale\}/);
assert.match(read('app/(tabs)/index.tsx'), /registerPlayerControls\(\{ togglePlayPause: handlePlaybackPlayPause, next: handlePlaybackNext, previous: handlePlaybackPrevious, seekToLine: handleLyricLinePress \}\)/, 'the card uses the player\'s own handlers');
// expo-router runs a focus effect only inside a navigation container. Without
// one the lyrics clock never started and the card sat at the top of the song.
assert.match(read('components/floating-lyrics/floating-lyrics-root.tsx'), /<NavigationContainerRefContext\.Provider value=\{standInContainer\}><NavigationContext\.Provider value=\{alwaysFocused\}>/);
assert.match(fs.readFileSync(path.join(root, 'node_modules/expo-router/build/useFocusEffect.js'), 'utf8'), /if \(!navigation \|\| !optionalNavigation\)/,
  'expo-router still gates focus effects on a container (update the stand-ins if this changes)');
assert.match(read('components/lyrics/native/native-lyrics-view.tsx'), /const pinchable = !demoLyrics && pinchEnabled;/);

console.log('Floating lyrics checks passed: off by default, permission flow, full stop when off, card covering state, resumed React Native only for the open card.');
