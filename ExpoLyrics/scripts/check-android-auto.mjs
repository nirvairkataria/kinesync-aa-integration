// Android Auto car screen: the snapshots KineSync's JS sends it, and the
// pieces that make Android Auto list it and let it draw (Kotlin is checked
// by its own unit tests when the Android build runs).
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const bundled = await build({ entryPoints: [path.join(root, 'lib/android-auto-snapshot.ts')], bundle: true, format: 'esm', platform: 'node',
  write: false, logLevel: 'silent', alias: { '@': root } });
const A = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

const track = { id: 't1', title: 'Night Drive', artist: 'Test Artist', durationMs: 180000 };
const syllables = (start, parts) => parts.map(([text, s, e, isPartOfWord]) => ({ text, startTime: start + s, endTime: start + e, ...(isPartOfWord != null ? { isPartOfWord } : {}) }));
const lyrics = [
  { lineStartTime: 1000, lineEndTime: 2000, syllables: syllables(1000, [['Hold ', 0, 300], ['me ', 300, 500], ['close', 500, 1000]]), translatedText: 'Tiens-moi' },
  { lineStartTime: 2000, lineEndTime: 3000, syllables: syllables(2000, [['beau', 0, 200, true], ['ti', 200, 400, true], ['ful', 400, 900, false]]),
    backgroundSyllables: syllables(2500, [['(yeah)', 0, 300]]) },
];
const input = { currentTrack: track, isPlaying: true, anchorPositionMs: 1000, anchorMonotonicMs: 5000, lyrics, lyricsSource: 'spicy-lyrics-syllable',
  lyricsStatusMessage: '', playbackMode: 'mobile', connectionStatus: 'disconnected', showTranslatedText: true };

// Lyrics: the phone's text, each syllable's place in it and its time.
const car = A.makeAndroidAutoLyrics(input);
assert.equal(car.timing, 'synced');
assert.equal(car.lines[0].t, 'Hold me close');
assert.deepEqual(car.lines[0].u, [[0, 4, 1000, 1300], [5, 7, 1300, 1500], [8, 13, 1500, 2000]], 'ranges cover letters, not spaces');
assert.equal(car.lines[0].tr, 'Tiens-moi');
assert.equal(car.lines[1].t, 'beautiful', 'syllables of one word join');
assert.deepEqual(car.lines[1].u.map(([from, to]) => car.lines[1].t.slice(from, to)), ['beau', 'ti', 'ful']);
assert.equal(car.lines[1].b, 'yeah', 'background vocals: a line of their own, without their parentheses');
assert.deepEqual(car.lines[1].bu, [[0, 4, 2500, 2800]], 'with syllables of their own');
{
  const adlibs = A.makeAndroidAutoLyrics({ ...input, lyrics: [{ lineStartTime: 0, lineEndTime: 3000, syllables: syllables(0, [['Go ', 0, 500]]),
    backgroundSyllables: syllables(1000, [['(Ah, ', 0, 400], ['ah, ', 400, 800], ['ah)', 800, 1200]]) }] }).lines[0];
  assert.equal(adlibs.b, 'Ah, ah, ah');
  assert.deepEqual(adlibs.bu.map(([from, to, start]) => [adlibs.b.slice(from, to), start]), [['Ah,', 1000], ['ah,', 1400], ['ah', 1800]], 'each ad-lib word lights up on its own');
  const only = A.makeAndroidAutoLyrics({ ...input, lyrics: [{ lineStartTime: 0, lineEndTime: 3000, syllables: [],
    backgroundSyllables: syllables(1000, [['(Ooh)', 0, 800]]) }] }).lines[0];
  assert.deepEqual([only.t, only.u, only.b], ['Ooh', [[0, 3, 1000, 1800]], undefined], 'a line of only background vocals is shown as the line');
}
assert.equal(A.makeAndroidAutoLyrics({ ...input, showTranslatedText: false }).lines[0].tr, '', 'translations only when shown on the phone');

// Playback: the position projected to now, and what to show with nothing to sing.
const playback = A.makeAndroidAutoPlayback(input, 5600);
assert.deepEqual([playback.track.title, playback.isPlaying, playback.positionMs, playback.status], ['Night Drive', true, 1600, '']);
assert.equal(A.makeAndroidAutoPlayback({ ...input, isPlaying: false }, 9000).positionMs, 1000, 'paused: the clock stands still');
assert.equal(playback.controls, 'phone', 'Spotify on the phone: the car buttons send media keys');
assert.equal(A.makeAndroidAutoPlayback({ ...input, playbackMode: 'desktop', connectionStatus: 'connected' }, 5000).controls, 'desktop', 'a connected Desktop Bridge: through KineSync');
assert.equal(A.makeAndroidAutoPlayback({ ...input, lyrics: [], lyricsStatusMessage: '' }, 5000).status, 'Looking for lyrics…');
const offline = { ...input, playbackMode: 'desktop', connectionStatus: 'disconnected' };
assert.equal(A.makeAndroidAutoPlayback(offline, 5000).track, null, 'a disconnected Desktop Bridge shows no stale track');
assert.equal(A.makeAndroidAutoPlayback(offline, 5000).status, 'Desktop Bridge offline');
assert.equal(A.makeAndroidAutoLyrics(offline).lines.length, 0);
assert.equal(A.makeAndroidAutoArtwork({ ...input, currentTrack: { ...track, artworkUrl: 'https://i.scdn.co/image/abc' } }), 'https://i.scdn.co/image/abc', 'the cover for the blurred background');
assert.equal(A.makeAndroidAutoArtwork({ ...offline, currentTrack: { ...track, artworkUrl: 'https://i.scdn.co/image/abc' } }), '', 'no stale cover with the Desktop Bridge offline');
assert.equal(A.androidAutoPlaybackChanged({ ...input, anchorPositionMs: 2000 }, input), true);
assert.equal(A.androidAutoLyricsChanged({ ...input, anchorPositionMs: 2000 }, input), false, 'the position alone does not resend the lyrics');

// Timers with the phone's screen off: React Native's (frozen then) or the native backup, whichever fires first, once.
// Backups are made only while the screen is off, and for waiting timers when it turns off.
const timersBundle = await build({ entryPoints: [path.join(root, 'lib/android-auto-timers.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
const T = await import(`data:text/javascript;base64,${Buffer.from(timersBundle.outputFiles[0].text).toString('base64')}`);
{
  let rnId = 100;
  const rn = new Map();
  const fake = {
    setTimeout: (fn) => { rn.set(++rnId, fn); return rnId; }, clearTimeout: (h) => { rn.delete(h); },
    setInterval: (fn) => { rn.set(++rnId, fn); return rnId; }, clearInterval: (h) => { rn.delete(h); },
  };
  const nativeTimers = new Map();
  const native = { startTimer: (id, ms, repeat) => nativeTimers.set(id, { ms, repeat }), stopTimer: (id) => nativeTimers.delete(id) };
  let car = false;
  let off = true;
  let clock = 0;
  const timers = T.installBackupTimers(fake, native, () => car, () => off, () => clock);
  let runs = 0;
  fake.setTimeout(() => runs++, 500);
  assert.equal(nativeTimers.size, 0, 'no car: React Native timers only');
  car = true;
  const handle = fake.setTimeout((a) => { runs += a; }, 500, 10);
  const [nativeId] = nativeTimers.keys();
  assert.deepEqual(nativeTimers.get(nativeId), { ms: 500, repeat: false }, 'car, screen off: a native backup');
  timers.fire(nativeId);
  assert.equal(runs, 10, 'the native backup runs it, with its arguments');
  rn.get(handle)?.();
  assert.equal(runs, 10, 'and React Native\'s late tick does not run it again');
  assert.equal(rn.has(handle), false);
  const cleared = fake.setTimeout(() => { runs += 100; }, 500);
  const [clearedId] = nativeTimers.keys();
  car = false;
  fake.clearTimeout(cleared);
  timers.fire(clearedId);
  assert.equal(runs, 10, 'cleared after the car left: neither runs');
  assert.equal(nativeTimers.size, 0);
  car = true;
  let ticks = 0;
  const interval = fake.setInterval(() => ticks++, 1000);
  const [intervalId] = nativeTimers.keys();
  clock = 1000; timers.fire(intervalId); rn.get(interval)();
  assert.equal(ticks, 1, 'an interval runs once per tick when both clocks tick');
  clock = 2000; timers.fire(intervalId);
  assert.equal(ticks, 2);
  fake.clearInterval(interval);
  assert.equal(nativeTimers.size, 0);

  // Screen on: no backups (React Native's timers work); turning off backs up what still waits.
  off = false;
  clock = 10000;
  let late = 0;
  fake.setTimeout(() => late++, 30000);
  const heartbeat = fake.setInterval(() => late++, 5000);
  assert.equal(nativeTimers.size, 0, 'screen on: no native backups');
  clock = 20000;
  off = true;
  timers.screenTurnedOff();
  assert.deepEqual([...nativeTimers.values()].sort((a, b) => a.ms - b.ms), [{ ms: 5000, repeat: true }, { ms: 20000, repeat: false }],
    'screen off: waiting timers get backups, a timeout for its remaining time');
  fake.clearInterval(heartbeat);
}

// Android Auto lists it, and lets it draw: a navigation-category car app with surface access.
const manifest = read('modules/kinesync-android-auto/android/src/main/AndroidManifest.xml');
assert.match(manifest, /<action android:name="androidx\.car\.app\.CarAppService" \/>\s+<category android:name="androidx\.car\.app\.category\.NAVIGATION" \/>/);
for (const permission of ['androidx.car.app.NAVIGATION_TEMPLATES', 'androidx.car.app.ACCESS_SURFACE']) assert.ok(manifest.includes(permission), permission);
assert.match(read('modules/kinesync-android-auto/android/src/main/res/xml/kinesync_automotive_app_desc.xml'), /<uses name="template" \/>/);
const kotlin = (file) => read(`modules/kinesync-android-auto/android/src/main/java/dev/kineticron/kinesync/androidauto/${file}`);
assert.match(kotlin('KineSyncCarAppService.kt'), /HostValidator\.ALLOW_ALL_HOSTS_VALIDATOR/, 'the Desktop Head Unit and any car');
assert.match(kotlin('KineSyncCarAppService.kt'), /getCarService\(AppManager::class\.java\)\.setSurfaceCallback\(surface\)/);
assert.match(kotlin('KineSyncCarAppService.kt'), /CarLyricsSurface\(CarRustLyricsRenderer\(carContext\)\)/, 'the car draws its lines with Rust, behind CarLyricsRenderer');
// Rust's lines: the phone's packet, drawn in the list's place over the canvas background and song row, with the canvas lines as the fallback.
assert.match(read('modules/kinesync-android-auto/android/build.gradle'), /implementation project\(':kinesync-rust-lyrics'\)/);
assert.match(kotlin('CanvasLyricsRenderer.kt'), /val again = lyricsLayer\.draw\(canvas, listRect, lyrics, playback, nowMs\)\s+if \(again != null\)/, 'the canvas draws the lines when Rust cannot');
assert.match(kotlin('CarRustLyrics.kt'), /if \(Build\.VERSION\.SDK_INT < 29 \|\| lyrics\.rust\.isEmpty\(\)\) return null/);
// A Rust failure is not for the rest of the drive: the canvas draws the lines for a moment, then Rust again.
assert.match(kotlin('CarRustLyrics.kt'), /if \(nowMs < retryAtMs\) return null/);
assert.match(read('modules/kinesync-rust-lyrics/android/src/main/java/dev/kineticron/rustlyrics/RustSurfaceRenderer.kt'), /\/\/ A new surface starts afresh[^\n]*\n\s+failed = false/);
// A size change (split screen, full screen) rebuilds Rust's buffer once the size holds.
assert.match(kotlin('CarRustLyrics.kt'), /if \(nowMs - pendingSinceMs < RESIZE_SETTLE_MS\)/);
// The car's layout: left aligned (not the phone's sideways duet sides), full width, rows closer together.
assert.match(read('lib/android-auto.ts'), /\n      1, false, state\.showTranslatedText, null, null, translationWholeLineEnabled\(\)\);/);
assert.match(kotlin('CarRustLyrics.kt'), /it\.put\("compact", true\)/);
assert.match(read('../native/lyrics-renderer/src/typography.rs'), /#\[serde\(default\)\]\s+pub compact: bool,/);
// A still background: no turning layers, and no frames for a message screen.
assert.doesNotMatch(kotlin('CarArtwork.kt'), /postRotate/);
// Text size from the car screen's height, split screen at 80% of full screen.
assert.match(kotlin('CarRustLyrics.kt'), /val nextScale = max\(MIN_SCALE, screenHeight \/ LOGICAL_SCREEN_HEIGHT \*/);
assert.match(kotlin('CarRustLyrics.kt'), /prepare\(width, height, canvas\.height, split\)/);
assert.match(kotlin('CarRustLyrics.kt'), /if \(split\) SPLIT_TEXT_SHARE else 1f/, 'split screen text a little smaller');
// Scrolling picks the place in the song: resting 0.75 s after a scroll (1.75 s after a fling) jumps to the topmost line on screen.
assert.match(kotlin('CarLyricsSurface.kt'), /jumpWhenSettled\(SETTLE_MS\)/);
assert.match(kotlin('CarLyricsSurface.kt'), /jumpWhenSettled\(SETTLE_MS \+ FLING_MS\)/);
assert.match(kotlin('CarLyricsSurface.kt'), /if \(!renderer\.isBrowsing\(\)\) return@Runnable\s+val line = renderer\.topLine\(\)/);
assert.match(kotlin('CarLyricsSurface.kt'), /const val SETTLE_MS = 750L/);
assert.match(kotlin('CarRustLyrics.kt'), /override fun topLine\(\) = if \(rust\.drawing\) rust\.topLine\(\) else canvasRenderer\.topLine\(\)/);
assert.match(kotlin('CanvasLyricsRenderer.kt'), /override fun topLine\(\): Int \{/);
// The car holds lrc.red lines as the phone does (lib/line-hold), and follows the setting.
assert.match(read('lib/android-auto.ts'), /holdLrcRedLinesEnabled\(\) \? holdLinesUntilNext\(joined, stored\.lyricsSource\) : joined/);
// "Bilingual songs" (Mixed / Romanized) on the car too: the answers known so far, Gemini asked for the rest, redrawn when they come.
assert.match(read('lib/android-auto.ts'), /const scripted = scriptDisplayNow\(stored\.lyrics, mode\);/);
assert.match(read('lib/android-auto.ts'), /void convertScript\(stored\.lyrics, mode, stored\.currentTrack\);/);
assert.match(read('lib/android-auto.ts'), /onBilingualModeChange\(/);
assert.match(read('lib/android-auto.ts'), /onScriptAnswers\(/);
assert.match(read('lib/android-auto.ts'), /onHoldLrcRedLinesChange\(\(\) => publishLyrics\(\)\)/);
// Even frames: motion for the frame's planned time on a steady grid, and Rust's
// finished frame shown before the next is started (always one frame behind).
assert.match(kotlin('CarLyricsSurface.kt'), /val frameMs = if \(lastPlannedMs > 0 && now >= planned && now - planned < interval\) planned else now/);
assert.match(kotlin('CarLyricsSurface.kt'), /"Car screen: %\.1f fps, %d late, draw %\.1f ms \(max %d ms\)"/, 'a frame report in the log');
assert.match(kotlin('CarRustLyrics.kt'), /takeFrame\(\)\n\s+frame\?\.let \{ canvas\.drawBitmap[\s\S]*?rust\.render\(nextFrameMs\)/);
assert.match(kotlin('CanvasLyricsRenderer.kt'), /return again \|\| \(playback\.playing && !messageScreen\)/);
assert.match(kotlin('CarRustLyrics.kt'), /Bitmap\.wrapHardwareBuffer\(/, 'the Rust frame is drawn onto the car screen');
const rustSurface = read('modules/kinesync-rust-lyrics/android/src/main/java/dev/kineticron/rustlyrics/RustSurfaceRenderer.kt');
assert.match(rustSurface, /RustOwner\.worker\.post/, 'car Rust calls run on the phone renderer\'s worker thread, never at the same time');
assert.match(read('lib/android-auto.ts'), /isAndroidAutoConnected\(\) && lyrics\.timing === 'synced' \? carRustPacket\(state, lyrics\.trackId\) : ''/, 'the Rust packet is prepared only while a car is connected');
assert.match(read('lib/android-auto.ts'), /if \(connected\) \{ publishLyrics\(\); publishPlayback\(\); \}/);
assert.match(kotlin('CarLyricsSurface.kt'), /if \(again\) scheduleFrame\(\)/, 'frames only while needed');
assert.match(kotlin('CarLyricsSurface.kt'), /HandlerThread\("KineSyncCarRender", Process\.THREAD_PRIORITY_DISPLAY\)/, 'car frames draw on their own thread, not the main thread the phone app uses');
// Touch handlers are optional overrides, so the compiler does not notice one going missing.
for (const handler of ['onScroll', 'onFling', 'onClick', 'onScale']) assert.match(kotlin('CarLyricsSurface.kt'), new RegExp(`override fun ${handler}\\(`), `the car screen handles ${handler}`);
assert.doesNotMatch(kotlin('CarLyricsSurface.kt'), /Choreographer\.getInstance/, 'the car frame loop must not stop with the phone screen off');
assert.match(read('lib/android-auto.ts'), /installBackupTimers\(/, 'JS timers keep running with the phone screen off');
assert.match(read('lib/android-auto.ts'), /isAndroidAutoConnected, \(\) => screenOff \|\| background, now\)/, 'and with KineSync in the background');
assert.match(read('lib/android-auto.ts'), /background = state !== 'active';\s+if \(background\) timers\.screenTurnedOff\(\);/, 'timers waiting when it goes to the background get backups');
assert.match(kotlin('KineSyncCarAppService.kt'), /CarPhoneApp\.startIfNeeded\(carContext\)/, 'the car starts the phone app when it is not running');
assert.match(read('lib/android-auto.ts'), /consumeCarStart\?\.\(\)\) setTimeout\(\(\) => module\.moveAppToBack/, 'started by the car, the phone app goes to the background');
assert.match(read('app/(tabs)/index.tsx'), /showCarPlaceholder \? \(\s+<CarLyricsPlaceholder onShow=\{showLyricsOnPhone\} \/>/, 'the phone does not draw the lyrics while the car does');
assert.match(read('modules/kinesync-android-auto/android/build.gradle'), /implementation "androidx\.car\.app:app:1\.4\.0"/);
// Release builds shrink code (R8); the Car App Library works by reflection, so its classes and the car screen's are kept.
assert.match(read('modules/kinesync-android-auto/android/build.gradle'), /consumerProguardFiles 'consumer-rules\.pro'/);
assert.match(read('modules/kinesync-android-auto/android/consumer-rules.pro'), /-keep class androidx\.car\.app\.\*\* \{ \*; \}/);

// Wiring: the store goes to the car, the car's buttons to the player's own handlers, and detection runs in the background while a car is connected.
assert.match(read('lib/android-auto.ts'), /if \(next === artwork\) return;/, 'the cover goes over only when it changes');
assert.match(read('providers/bridge-provider.tsx'), /useEffect\(startAndroidAutoSync, \[\]\);/);
assert.match(read('providers/bridge-provider.tsx'), /useEffect\(\(\) => startAutoTranslate\(/, 'auto-translate runs app-wide, also with only the car showing the lyrics');
assert.match(read('app/(tabs)/index.tsx'), /setAndroidAutoTransportHandler\(\{\s+togglePlayPause: handlePlaybackPlayPause,/);
const detector = read('components/lyrics/spotify-native-detector.tsx');
assert.match(detector, /\(AppState\.currentState !== 'background' \|\| isAndroidAutoConnected\(\)\)/);
assert.match(detector, /if \(next === 'background'\) \{ if \(!isAndroidAutoConnected\(\)\) detector\.setEnabled\(false\); \}/);

// The module's Android code is committed (android/ folders are ignored unless a module opts in).
// The phone shows the lyrics while another app (Waze, say) is in front on the car:
// shown again at once, hidden only after a moment so a quick switch does not flicker.
{
  let clock = 0; const due = new Map(); let nextId = 1;
  const fake = { setTimeout: (fn, ms) => { const id = nextId++; due.set(id, [clock + ms, fn]); return id; }, clearTimeout: (id) => due.delete(id) };
  const advance = (ms) => { clock += ms; for (const [id, [at, fn]] of [...due]) if (at <= clock) { due.delete(id); fn(); } };
  const seen = [];
  const car = T.carScreenTracker((showing) => seen.push(showing), fake);
  car.update(false); advance(T.CAR_HIDDEN_DELAY_MS - 1);
  assert.deepEqual(seen, [], 'not hidden straight away');
  car.update(true); advance(T.CAR_HIDDEN_DELAY_MS);
  assert.deepEqual(seen, [true], 'back before the delay: the lyrics never left the car');
  car.update(false); advance(T.CAR_HIDDEN_DELAY_MS);
  assert.deepEqual(seen, [true, false], 'another app stays in front: the phone shows the lyrics');
  car.update(false); car.stop(); advance(T.CAR_HIDDEN_DELAY_MS);
  assert.deepEqual(seen, [true, false], 'stopping cancels a pending switch');
  const index = read('app/(tabs)/index.tsx');
  assert.match(index, /useAndroidAutoStore\(\(s\) => s\.carConnected && s\.carShowing\)/, 'the card shows only while the car shows the lyrics');
  assert.match(index, /if \(!carConnected\) setLyricsOnPhone\(false\)/, '"Show lyrics here" lasts until the car disconnects, not until the next app switch');
}

// Translate sits beside the playback buttons (an action strip holds four), so text size moved to the map buttons.
{
  const service = read('modules/kinesync-android-auto/android/src/main/java/dev/kineticron/kinesync/androidauto/KineSyncCarAppService.kt');
  assert.match(service, /button\(R\.drawable\.ic_car_translate\) \{ translate\(\) \}/, 'the car has a translate button');
  assert.match(service, /sendTransport\("translate"\)/, 'the translate button reaches the app');
  assert.match(service, /carAppApiLevel >= 2\) setMapActionStrip\(textSize\)/, 'text size is on the map buttons where the car supports them');
  assert.match(service, /addAction\(Action\.PAN\)/, 'the pan button lets the driver leave pan mode, which hides the buttons');
  assert.match(service, /it\.onTapped = ::showButtons/, 'a tap on the lyrics brings the faded buttons back');
  assert.match(read('modules/kinesync-android-auto/android/src/main/java/dev/kineticron/kinesync/androidauto/CarLyricsSurface.kt'), /main\.post \{ onTapped\?\.invoke\(\) \}/);
  const auto = read('lib/android-auto.ts');
  assert.match(auto, /event\.command === 'translate'\) \{\s*translateHandler\?\.\(\)/, 'the app handles the translate command');
  assert.match(read('app/(tabs)/index.tsx'), /setAndroidAutoTranslateHandler\(handleTranslate\)/, 'the car button works as the phone\'s translate button');
}

const { execFileSync } = await import('node:child_process');
const tracked = execFileSync('git', ['ls-files', 'modules/kinesync-android-auto'], { cwd: root, encoding: 'utf8' });
for (const file of ['android/consumer-rules.pro', 'android/build.gradle', 'android/src/main/AndroidManifest.xml', 'android/src/main/java/dev/kineticron/kinesync/androidauto/KineSyncCarAppService.kt',
  'android/src/main/java/dev/kineticron/kinesync/androidauto/CanvasLyricsRenderer.kt', 'android/src/test/java/dev/kineticron/kinesync/androidauto/CarLyricsTest.kt']) {
  assert.ok(tracked.includes(`modules/kinesync-android-auto/${file}`), `${file} must be committed (see .gitignore)`);
}

console.log('Android Auto checks passed: lyrics with syllable ranges, projected playback, offline bridge, navigation-category car app with surface access, wiring, background detection and the phone taking the lyrics back while another app is on the car.');
