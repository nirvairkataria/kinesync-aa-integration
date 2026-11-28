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
assert.match(player, /controls=\{landscapeOverlayControls\}\s+utilities=\{landscapeUtilityControls\}/, 'the same controls as the cover overlay');
assert.match(player, /style=\{styles\.landscapeWideLyrics\}>\s+\{landscapeLyricsContent\}/, 'the lyrics fill the width below the row');
assert.match(read('components/lyrics/horizontal-player-panel.tsx'), /controlsOverlayVisible && onWideLayoutPress \?/, 'shown with the cover controls');

console.log('Landscape wide layout checks passed: off by default, kept between launches, cover-controls button, shared controls and lyrics.');
