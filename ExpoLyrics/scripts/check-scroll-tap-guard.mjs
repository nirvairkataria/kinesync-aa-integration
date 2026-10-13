// Scrolling the lyrics must never seek: a finger lifting after a drag, or a tap
// that stops a fling, is not a line tap. A tap on a still list still seeks.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundled = await build({ entryPoints: [path.join(root, 'components/lyrics/native/scroll-tap-guard.ts')],
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
const { createScrollTapGuard, SCROLL_TAP_QUIET_MS } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

let now = 10_000;
const guard = createScrollTapGuard(() => now);
assert.equal(guard.allowsTap(), true, 'a tap on a still list seeks');

guard.dragBegin(); now += 400;
assert.equal(guard.allowsTap(), false, 'no seek while dragging');
guard.dragEnd(); now += 50;
assert.equal(guard.allowsTap(), false, 'releasing a drag does not seek');

guard.momentumBegin(); now += 600;
assert.equal(guard.allowsTap(), false, 'no seek while the list is still flinging');
guard.momentumEnd(); now += 80;
assert.equal(guard.allowsTap(), false, 'the tap that stops a fling does not seek');

now += SCROLL_TAP_QUIET_MS;
assert.equal(guard.allowsTap(), true, 'once the list settles, taps seek again');

// The lyrics view routes its scroll events through the guard before seeking.
const view = fs.readFileSync(path.join(root, 'components/lyrics/native/native-lyrics-view.tsx'), 'utf8');
assert.match(view, /if \(!tapGuard\.allowsTap\(\)\) return;/);
assert.equal(view.match(/\{\.\.\.scrollHandlers\}/g)?.length, 2, 'both list backends report scrolling');
for (const event of ['onScrollBeginDrag', 'onScrollEndDrag', 'onMomentumScrollBegin', 'onMomentumScrollEnd']) assert.match(view, new RegExp(`${event}:`));

console.log('Scroll tap guard checks passed: drags and flings never seek; still taps do.');
