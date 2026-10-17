// A pasted Musixmatch user token (from the desktop token.get endpoint) must be
// tried with the desktop app ID even when another app ID answers with a
// captcha; the cooldown starts only after every client failed.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const servicePath = path.join(root, 'lib/mobile-lyrics-service.js');
const bundled = await build({
  entryPoints: [servicePath], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  plugins: [{ name: 'expose', setup(b) {
    b.onLoad({ filter: /mobile-lyrics-service\.js$/ }, () => ({
      contents: `${fs.readFileSync(servicePath, 'utf8')}\nexport { fetchFromMusixmatch as __fetch, getMusixmatchCooldownInfo as __cooldown, clearMusixmatchRuntimeState as __reset };\n`,
      loader: 'js', resolveDir: path.dirname(servicePath),
    }));
  } }],
});
const { __fetch: fetchFromMusixmatch, __cooldown: cooldown, __reset: reset } =
  await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

const track = { trackId: 't', title: 'Night Drive', artist: 'Test Artist', album: 'Roads', durationMs: 200_000 };
const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
const header = (status_code, hint = '') => ({ status_code, ...(hint ? { hint } : {}) });
const richsync = JSON.stringify([
  { ts: 10, te: 12, x: 'Night drive', l: [{ c: 'Night', o: 0 }, { c: ' ', o: 0.5 }, { c: 'drive', o: 0.6 }] },
  { ts: 14, te: 16, x: 'Open road', l: [{ c: 'Open', o: 0 }, { c: ' ', o: 0.4 }, { c: 'road', o: 0.5 }] },
]);
let desktopWorks = true;
const calls = [];
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  if (!url.pathname.includes('/ws/1.1/')) return new Response('', { status: 200 });
  const appId = url.searchParams.get('app_id');
  calls.push(appId);
  if (appId !== 'web-desktop-app-v1.0' || !desktopWorks) return json({ message: { header: header(401, 'captcha'), body: '' } });
  if (url.pathname.endsWith('/matcher.track.get') || url.pathname.endsWith('/track.search')) {
    const item = { track_id: 42, commontrack_id: 7, track_name: track.title, artist_name: track.artist, album_name: track.album, track_length: 200, has_richsync: 1, has_subtitles: 1 };
    return json({ message: { header: header(200), body: url.pathname.endsWith('/track.search') ? { track_list: [{ track: item }] } : { track: item } } });
  }
  if (url.pathname.endsWith('/track.richsync.get')) return json({ message: { header: header(200), body: { richsync: { richsync_body: richsync } } } });
  return json({ message: { header: header(404), body: '' } });
};

const result = await fetchFromMusixmatch(track, { musixmatchUserToken: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3' });
assert.equal(calls[0], 'web-desktop-app-v1.0', 'a pasted token is tried with the desktop app ID first');
assert.match(result.source, /musixmatch-richsync-user-token-web-desktop-app-v1\.0/);
assert.deepEqual(result.lyrics.map((line) => line.syllables.map((s) => s.text).join('').trim()), ['Night drive', 'Open road']);
assert.equal(cooldown().active, false, 'no cooldown after a successful lookup');

// Every client answering with a captcha does start the cooldown.
reset();
desktopWorks = false;
calls.length = 0;
await assert.rejects(fetchFromMusixmatch(track, { musixmatchUserToken: 'f'.repeat(54) }), /captcha/);
assert.ok(new Set(calls).size >= 2, 'other app IDs are still tried after one captcha');
assert.equal(cooldown().active, true);

console.log('Musixmatch token checks passed: desktop app ID first, one captcha does not block the rest.');
