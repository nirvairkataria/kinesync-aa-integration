// The wide landscape layout: picked from the cover's controls, kept between
// launches, and drawn as one row along the top with the lyrics full width below.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const storage = new Map();
globalThis.__storage = {
  getItem: async key => storage.get(key) ?? null,
  setItem: async (key, value) => { storage.set(key, value); },
};
const bundled = await build({
  entryPoints: [path.join(root, 'lib/landscape-wide.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^@react-native-async-storage\/async-storage$/ }, () => ({ path: 'storage', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default globalThis.__storage;', loader: 'js' }));
  } }],
});
const flush = () => new Promise(resolve => setImmediate(resolve));
const load = async () => import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}#${Math.random()}`);

let wide = await load();
assert.equal(wide.useLandscapeWide.getState().wide, false, 'off until picked');
wide.loadLandscapeWide(); await flush();
assert.equal(wide.useLandscapeWide.getState().wide, false);
wide.setLandscapeWide(true); await flush();
assert.equal(storage.get('kinesync_landscape_wide'), '1');
wide = await load();
wide.loadLandscapeWide(); await flush();
assert.equal(wide.useLandscapeWide.getState().wide, true, 'kept between launches');
wide.setLandscapeWide(false); await flush();
assert.equal(storage.get('kinesync_landscape_wide'), '0');

const player = read('app/(tabs)/index.tsx');
assert.match(player, /const landscapeWideLayout = isLandscape && landscapeWide && !tour\.active;/, 'not during the player tour');
assert.match(player, /onWideLayoutPress=\{tour\.active \? undefined : openLandscapeWide\}/, 'the button is on the cover controls');
assert.match(player, /controls=\{landscapeWideControls\}\s+utilities=\{landscapeUtilityControls\}\s+buttonsShown=\{wideButtonsShown\}/, 'transport in the row, the other buttons fading at the top right');
assert.match(player, /const landscapeWideControls = landscapeWideLayout \? \(\s+<PlaybackControlsDock[^>]*?hideTimeline/, 'no timeline in the wide row');
assert.match(read('components/lyrics/playback-controls.tsx'), /\{hideTimeline \? null : \(/, 'the dock can leave its timeline out');
assert.match(player, /onTouchStart=\{showWideButtons\}/, 'a touch brings the buttons back');
assert.match(player, /wideButtonsShown\.value = withTiming\(0,[^)]*\)[^]*?WIDE_BUTTONS_HIDE_MS/, 'they fade out after a while');
const bar = read('components/lyrics/landscape-wide-bar.tsx');
assert.match(bar, /pointerEvents: buttonsShown\.value > 0\.5/, 'faded buttons do not take the tap that brings them back');
assert.match(read('components/lyrics/rust/rust-lyrics-view.tsx'), /const landscape = landscapeScreen && !wideLayout;/, 'wide lyrics laid out left aligned, as in portrait');
assert.match(player, /style=\{styles\.landscapeWideLyrics\}>\s+<LyricsPinchZoom[^>]*>\{landscapeLyricsContent\}/, 'the lyrics fill the width below the row, and pinch there too');
assert.match(read('components/lyrics/horizontal-player-panel.tsx'), /controlsOverlayVisible && onWideLayoutPress \?/, 'shown with the cover controls');

console.log('Landscape wide layout checks passed: off by default, kept between launches, cover-controls button, transport without a timeline, fading buttons, left-aligned lyrics.');

// Pinch zoom (this fork's stand-in for text settings): every lyrics placement pinches, and Rust lays out at the size.
assert.equal(player.match(/<LyricsPinchZoom enabled=\{!tour\.active && !showEmptyState && !showCarPlaceholder\}>/g)?.length, 3, 'portrait, landscape and wide landscape pinch');
assert.match(read('components/lyrics/rust/rust-lyrics-view.tsx'), /\* \(useFallbackPlayback \? 1 : zoom\)/, 'the Rust layout uses the pinched size, not in the tour');
const pinch = read('components/lyrics/lyrics-pinch-zoom.tsx');
assert.match(pinch, /scheduleOnRN\(setLyricsZoom, next\)/, 'the size is saved when the pinch ends');
console.log('Pinch zoom checks passed: three placements, Rust layout size, saved on release.');
