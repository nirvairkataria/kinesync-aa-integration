const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { attachBridgeVault, attachBridgeVaultSync } = require('../src/bridgeVault');
const { createLyricsVaultStore } = require('../src/lyricsVault');
const { dispatchClientPacket, isDesktopPacket, sanitizeClientPacket } = require('../src/bridgeProtocol');

const lyrics = [{ lineStartTime: 0, lineEndTime: 5000, translatedText: 'Translation', syllables: [{ text: 'Song', startTime: 0, endTime: 5000 }] }];
const entries = Array.from({ length: 53 }, (_, i) => ({ vaultId: `spotify_${i}`, title: `Song ${i}`, artist: 'Artist', lineCount: 1, translatedLineCount: 1, entryDir: 'private-path' }));
function request(store, packet) {
  const transport = new EventEmitter();
  attachBridgeVault(transport, () => store);
  let response;
  assert.equal(dispatchClientPacket(transport, { requestId: 'request-1', ...packet }, value => { response = value; }), true);
  assert.equal(isDesktopPacket(response), true);
  assert.equal(response.requestId, 'request-1');
  return response;
}

test('desktop vault catalog supports pagination and searching without exposing paths or lyric payloads', () => {
  const store = { listEntries: () => entries };
  const first = request(store, { type: 'vault:list' });
  assert.equal(first.entries.length, 50);
  assert.equal(first.nextOffset, 50);
  assert.equal(first.total, 53);
  assert.equal(first.entries[0].entryDir, undefined);
  const second = request(store, { type: 'vault:list', offset: first.nextOffset });
  assert.equal(second.entries.length, 3);
  assert.equal(second.nextOffset, null);
  const filtered = request(store, { type: 'vault:list', query: 'song 52' });
  assert.deepEqual(filtered.entries, [{ vaultId: 'spotify_52', title: 'Song 52', artist: 'Artist', lineCount: 1, translatedLineCount: 1, savedAt: undefined, spotifyTrackId: undefined }]);
  assert.equal(first.sync, 1, 'the catalog says this bridge takes songs from the phone');
});

test('desktop vault download preserves song identity, lyrics, translations, and metadata', () => {
  const full = { lyrics, manifest: { title: 'Song', artist: 'Artist', album: 'Album', durationMs: 5000, spotifyTrackId: '123', originalSource: 'ttml-import', metadata: { credits: { songwriters: ['Writer'] } } } };
  const result = request({ getEntry: id => { assert.equal(id, 'spotify_123'); return full; } }, { type: 'vault:get', vaultId: 'spotify_123' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.entry.lyrics, lyrics);
  assert.equal(result.entry.track.spotifyTrackId, '123');
  assert.equal(result.entry.track.durationMs, 5000);
  assert.deepEqual(result.entry.metadata, full.manifest.metadata);
  assert.equal(result.entry.originalSource, 'ttml-import');
});

test('desktop vault rejects traversal and reports missing entries and unavailable stores', () => {
  assert.equal(sanitizeClientPacket({ type: 'vault:get', requestId: 'x', vaultId: '../secrets' }), null);
  assert.equal(sanitizeClientPacket({ type: 'vault:list', requestId: '' }), null);
  assert.equal(request(null, { type: 'vault:list' }).ok, false);
  assert.equal(request({ getEntry: () => null }, { type: 'vault:get', vaultId: 'spotify_missing' }).ok, false);
  assert.equal(request({ getEntry: () => { throw new Error('Read failed'); } }, { type: 'vault:get', vaultId: 'spotify_missing' }).error, 'Read failed');
});

function put(store, entry) {
  const transport = new EventEmitter();
  attachBridgeVaultSync(transport, () => store);
  let response;
  assert.equal(dispatchClientPacket(transport, { type: 'vault:put', requestId: 'put-1', entry }, value => { response = value; }), true);
  assert.equal(isDesktopPacket(response), true);
  return response;
}

test('vault sync: a song from the phone is saved with its own save time, and a newer desktop copy is kept', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesync-vault-sync-'));
  const store = createLyricsVaultStore({ userDataPath: root });
  try {
    const track = { title: 'Made Up Song', artist: 'Someone', album: '', durationMs: 5000, spotifyTrackId: 'abc123' };
    const first = put(store, { track, lyrics, sourceLabel: 'local-vault', originalSource: 'sync-studio', metadata: {}, savedAt: 1_000_000 });
    assert.equal(first.ok, true);
    assert.equal(first.kept, false);
    assert.equal(first.savedAt, 1_000_000, 'the phone\'s save time is kept, so the song is not sent back as newer');
    assert.equal(store.listEntries().find(entry => entry.spotifyTrackId === 'abc123').savedAt, 1_000_000);
    const older = put(store, { track, lyrics: [{ ...lyrics[0], translatedText: '' }], savedAt: 999_999 });
    assert.deepEqual([older.ok, older.kept, older.savedAt], [true, true, 1_000_000], 'an older phone copy does not replace a newer desktop one');
    assert.equal(store.getEntry(first.vaultId).lyrics[0].translatedText, 'Translation');
    const newer = put(store, { track, lyrics: [{ ...lyrics[0], translatedText: 'New' }], savedAt: 2_000_000 });
    assert.deepEqual([newer.ok, newer.kept], [true, false]);
    assert.equal(store.getEntry(newer.vaultId).lyrics[0].translatedText, 'New');
    const future = put(store, { track, lyrics, savedAt: Date.now() + 10 * 60_000 });
    assert.ok(future.savedAt <= Date.now(), 'a save time from the future is clamped to now');
  } finally {
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('vault sync: packets from the phone are checked', () => {
  const ok = { track: { title: 'Song', artist: 'A' }, lyrics, savedAt: 5 };
  assert.ok(sanitizeClientPacket({ type: 'vault:put', requestId: 'r', entry: ok }));
  assert.equal(sanitizeClientPacket({ type: 'vault:put', requestId: '', entry: ok }), null);
  assert.equal(sanitizeClientPacket({ type: 'vault:put', requestId: 'r', entry: { ...ok, lyrics: [] } }), null);
  assert.equal(sanitizeClientPacket({ type: 'vault:put', requestId: 'r', entry: { ...ok, track: { title: '' } } }), null);
  assert.equal(sanitizeClientPacket({ type: 'vault:put', requestId: 'r', entry: { ...ok, track: { title: 'x', spotifyTrackId: '../x' } } }), null);
  const clean = sanitizeClientPacket({ type: 'vault:put', requestId: 'r', entry: { ...ok, track: { title: 'Song', artist: 'A', extra: 'dropped' }, entryDir: '/tmp' } });
  assert.equal(clean.entry.track.extra, undefined);
  assert.equal(clean.entry.entryDir, undefined);
  assert.equal(request(null, { type: 'vault:list' }).ok, false);
  assert.equal(put(null, ok).ok, false);
});
