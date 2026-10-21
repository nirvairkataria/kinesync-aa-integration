// Vault files: "Export all" writes every exportable song into a picked folder
// (replacing same-named files, skipping Spicy community syncs), several TTMLs
// import at once without one bad file stopping the rest, and the lyrics
// folder imports only new or changed files.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tt = (title, artist) => `<tt xmlns="http://www.w3.org/ns/ttml"><head><metadata>${title ? `<title>${title}</title>` : ''}${artist ? `<artist>${artist}</artist>` : ''}</metadata></head><body><div><p begin="0s" end="1s">Hi</p></div></body></tt>`;

globalThis.__disk = new Map();
globalThis.__saved = [];
globalThis.__vault = [];
globalThis.__picked = null;
const stubs = {
  '@react-native-async-storage/async-storage': 'const m = new Map(); export default { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => { m.set(k, v); }, removeItem: async (k) => { m.delete(k); } };',
  'expo-file-system': `
    export class File {
      constructor(uri) { this.uri = uri; }
      get name() { return this.uri.split('/').pop(); }
      get size() { return (globalThis.__disk.get(this.uri)?.text ?? '').length; }
      get lastModified() { return globalThis.__disk.get(this.uri)?.modified ?? 0; }
      async text() { return globalThis.__disk.get(this.uri).text; }
      write(text) { globalThis.__disk.set(this.uri, { text, modified: Date.now() }); }
    }
    export class Directory {
      constructor(uri) { this.uri = uri; }
      get name() { return this.uri.split('/').pop(); }
      list() { return [...globalThis.__disk.keys()].filter((u) => u.startsWith(this.uri + '/')).map((u) => new File(u)); }
      createFile(name) { const file = new File(this.uri + '/' + name); globalThis.__disk.set(file.uri, { text: '', modified: 1 }); return file; }
      static async pickDirectoryAsync() { if (!globalThis.__picked) throw new Error('cancelled'); return new Directory(globalThis.__picked); }
    }`,
  '@/lib/lyrics-ttml-export': 'export const buildDefaultTtmlFilename = (t) => `${t.title} - ${t.artist}.ttml`; export const lyricsToTtml = (e) => `TTML:${e.title}`;',
  '@/lib/lyrics-ttml-import': `
    export const parseTtmlToLyrics = (c) => ({ lyrics: /<p /.test(c) ? [{}] : [], durationMs: 1000, metadata: {} });
    export const extractTtmlMetadata = (c) => ({ title: (c.match(/<title>(.*?)<\\/title>/) || [])[1] || '', artist: (c.match(/<artist>(.*?)<\\/artist>/) || [])[1] || '' });`,
  '@/lib/lyrics-policy': "export const assertLyricsExportAllowed = (e) => { if (e.spicy) throw new Error('no'); };",
  '@/lib/mobile-lyrics-vault': 'export const readVaultEntries = async () => globalThis.__vault; export const saveMobileVaultLyrics = async (e) => { globalThis.__saved.push(e); };',
};
const bundled = await build({
  entryPoints: [path.join(root, 'lib/vault-files.ts')],
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{
    name: 'stubs',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => (args.path in stubs ? { path: args.path, namespace: 'stub' } : null));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: stubs[args.path], loader: 'js' }));
    },
  }],
});
const files = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const disk = globalThis.__disk;

// Export all.
assert.deepEqual(files.uniqueTtmlNames(['A - B.ttml', 'a - b.ttml', 'C.ttml', 'A - B.ttml']), ['A - B.ttml', 'a - b (2).ttml', 'C.ttml', 'A - B (3).ttml']);
assert.equal(await files.exportVaultToFolder(), null, 'cancelling the folder picker writes nothing');
globalThis.__picked = 'content://tree/Backup';
disk.set('content://tree/Backup/Song - Me.ttml', { text: 'old', modified: 1 });
globalThis.__vault = [
  { track: { title: 'Song', artist: 'Me' }, lyrics: [], metadata: {} },
  { track: { title: 'Song', artist: 'Me' }, lyrics: [], metadata: {} },
  { track: { title: 'Spicy', artist: 'Them' }, lyrics: [], metadata: {}, spicy: true },
];
const exported = await files.exportVaultToFolder();
assert.equal(exported.written, 2);
assert.equal(exported.restricted, 1, 'Spicy community syncs are skipped');
assert.equal(exported.folder, 'Backup');
assert.equal(disk.get('content://tree/Backup/Song - Me.ttml').text, 'TTML:Song', 'a same-named file is replaced, not duplicated');
assert.equal(disk.get('content://tree/Backup/Song - Me (2).ttml').text, 'TTML:Song');
assert.ok(![...disk.keys()].some((key) => key.includes('Spicy')));

// Several files at once.
disk.set('file:///a.ttml', { text: tt('One', 'Artist'), modified: 1 });
disk.set('file:///untitled song.ttml', { text: tt('', ''), modified: 1 });
disk.set('file:///broken.ttml', { text: 'not ttml', modified: 1 });
disk.set('file:///photo.jpg', { text: tt('X', 'Y'), modified: 1 });
const imported = await files.importTtmlFiles(['a.ttml', 'untitled song.ttml', 'broken.ttml', 'photo.jpg'].map((name) => ({ uri: `file:///${name}`, name })));
assert.equal(imported.imported, 2, 'one bad file does not stop the rest');
assert.equal(imported.failed.length, 2);
assert.deepEqual(imported.guessed, ['untitled song']);
assert.equal(globalThis.__saved[1].track.title, 'untitled song', 'the file name stands in for a missing song name');
assert.equal(globalThis.__saved[1].track.artist, 'Unknown artist');
assert.notEqual(globalThis.__saved[0].track.id, globalThis.__saved[1].track.id);

// Lyrics folder: only new or changed TTMLs.
assert.equal(await files.syncLyricsFolder(), null, 'no folder, nothing to do');
disk.set('content://tree/Lyrics/first.ttml', { text: tt('First', 'A'), modified: 5 });
disk.set('content://tree/Lyrics/notes.txt', { text: 'hello', modified: 5 });
globalThis.__picked = 'content://tree/Lyrics';
globalThis.__saved = [];
const chosen = await files.chooseLyricsFolder();
assert.equal(chosen.name, 'Lyrics');
assert.equal(chosen.summary.imported, 1, 'choosing the folder imports what is in it');
assert.equal(await files.getLyricsFolderName(), 'Lyrics');
assert.equal((await files.syncLyricsFolder()).imported, 0, 'an imported file is not imported again');
disk.set('content://tree/Lyrics/second.ttml', { text: tt('Second', 'B'), modified: 6 });
assert.equal((await files.syncLyricsFolder()).imported, 1, 'a new file is picked up');
disk.set('content://tree/Lyrics/first.ttml', { text: tt('First edit', 'A'), modified: 9 });
assert.equal((await files.syncLyricsFolder()).imported, 1, 'a changed file imports again');
assert.equal(globalThis.__saved.length, 3);
disk.set('content://tree/Lyrics/bad.ttml', { text: 'nope', modified: 3 });
assert.equal((await files.syncLyricsFolder()).failed.length, 1);
assert.equal((await files.syncLyricsFolder()).failed.length, 0, 'a broken file is not retried until it changes');
await files.forgetLyricsFolder();
assert.equal(await files.getLyricsFolderName(), null);

console.log('Vault file checks passed: export all into a folder (replace, numbered duplicates, Spicy skipped), bulk import with stand-in names, lyrics folder imports only new or changed files.');
