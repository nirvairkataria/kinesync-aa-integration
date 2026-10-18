// Sync Studio drafts: every edit reaches storage (coalesced while sliding), a
// flush writes at once (leaving the editor, backgrounding the app), and the
// latest edit always wins.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundled = await build({
  entryPoints: [path.join(root, 'lib/sync-studio/storage.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  plugins: [{ name: 'storage', setup(b) {
    b.onResolve({ filter: /^@react-native-async-storage\/async-storage$/ }, () => ({ path: 'mem', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default globalThis.__storage;', loader: 'js' }));
  } }],
});
const data = new Map();
let writes = 0;
globalThis.__storage = {
  getItem: async (key) => data.get(key) ?? null,
  setItem: async (key, value) => { writes += 1; data.set(key, value); },
  removeItem: async (key) => { data.delete(key); },
};
const storage = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const project = (n) => ({ version: 1, title: `v${n}`, artist: 'a', lines: [{ id: 'x', words: [], start: n, end: null, background: false }], updatedAt: n });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

for (let i = 1; i <= 30; i++) await storage.saveSyncStudioDraft(project(i));
await wait(320);
assert.equal((await storage.loadSyncStudioDraft()).title, 'v30', 'the latest edit is saved');
assert.ok(writes <= 2, `a burst of edits is written once or twice, not ${writes} times`);

await storage.saveSyncStudioDraft(project(31));
await storage.flushSyncStudioDraft();
assert.equal((await storage.loadSyncStudioDraft()).title, 'v31', 'a flush writes straight away (back button, app in background)');

await storage.saveSyncStudioDraft(null);
assert.equal(await storage.loadSyncStudioDraft(), null, 'discarding removes the draft');

const settings = await storage.loadSyncStudioSettings();
assert.equal(settings.leadInMs, 1000);
data.set('kinesync_sync_studio_settings_v1', JSON.stringify({ leadInMs: 6000 }));
assert.equal((await storage.loadSyncStudioSettings()).leadInMs, 2000, 'old lead-in values fit the 0–2 s slider');

console.log('Sync Studio draft checks passed: every edit saved, bursts coalesced, flush on exit, latest wins.');
