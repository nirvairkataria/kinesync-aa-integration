/* global __dirname */
// Vault sync between the phone and the Desktop Bridge, end to end: the phone's
// real bridge client and SQLite vault, the desktop's real protocol and vault,
// joined by a fake socket. Run from check-desktop-vault.cjs (npm run test:vault).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { EventEmitter } = require('node:events');
const { attachBridgeVault, attachBridgeVaultSync } = require('../../DesktopBridge/src/bridgeVault');
const { dispatchClientPacket } = require('../../DesktopBridge/src/bridgeProtocol');
const { createLyricsVaultStore } = require('../../DesktopBridge/src/lyricsVault');
const { loadMobileVault } = require('./helpers/mobile-vault-harness.cjs');

function load(relative, dependencies, globals = {}) {
  const context = { exports: {}, require: name => { assert.ok(name in dependencies, `Unexpected import ${name}`); return dependencies[name]; }, Date, URL, setTimeout, clearTimeout, console, ...globals };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', relative), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
  return context.exports;
}

async function runVaultSyncChecks() {
  const line = (text) => [{ lineStartTime: 0, lineEndTime: 1000, syllables: [{ text, startTime: 0, endTime: 1000 }] }];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesync-vault-sync-'));
  const desktop = createLyricsVaultStore({ userDataPath: root });
  const harness = loadMobileVault();
  const phone = harness.vault;
  const transport = new EventEmitter();
  let syncCapable = true;
  attachBridgeVault(transport, () => desktop);
  attachBridgeVaultSync(transport, () => desktop);
  const requests = [];
  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    static current;
    constructor() { FakeSocket.current = this; }
    send(raw) {
      const packet = JSON.parse(raw);
      requests.push(packet.type);
      if (packet.type === 'hello') { this.onmessage({ data: JSON.stringify({ type: 'hello:ack', ok: true }) }); return; }
      dispatchClientPacket(transport, packet, reply => {
        // An older bridge: its catalog has no `sync`.
        if (!syncCapable && reply.type === 'vault:list:result') delete reply.sync;
        this.onmessage({ data: JSON.stringify(reply) });
      });
    }
    close() {}
  }
  const listeners = new Set();
  const state = { serverUrl: 'ws://desk:1234', handshakeKey: 'k', connectionStatus: 'disconnected', setConnectionStatus() {}, setErrorMessage() {} };
  const playbackStore = { usePlaybackStore: Object.assign(() => state, { getState: () => state, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } }),
    startPlaybackClock() {}, stopPlaybackClock() {} };
  const validation = load('lib/bridge-validation.ts', { '@/lib/artwork': { normalizeBridgeArtworkUri: value => value } });
  const { bridgeClient } = load('lib/bridge-client.ts', {
    '@/store/playback-store': playbackStore,
    '@/lib/network': { isValidBridgeKey: () => true, parseBridgeWebSocketUrl: value => value },
    '@/lib/bridge-validation': validation,
    // Playback commands are not part of vault sync.
    '@/lib/optimistic-playback': { cancelPlaybackCommands() {}, playbackObservationEpoch: () => 0, refreshPlaybackCommands() {},
      registerPlaybackCommandTransport() { return () => {}; }, submitPlaybackCommand: () => false },
  }, { WebSocket: FakeSocket });
  let stored = null;
  const sync = load('lib/vault-sync.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async () => stored, setItem: async (_key, value) => { stored = value; } } },
    zustand: require('zustand'),
    '@/lib/bridge-client': { bridgeClient },
    '@/lib/mobile-lyrics-vault': phone,
    '@/store/playback-store': playbackStore,
  });

  try {
    // The plan alone: changed since last synced, and newer than the other side's copy.
    const song = (id, savedAt, title, spotifyTrackId) => ({ id, savedAt, title, artist: 'Artist', spotifyTrackId });
    const planned = sync.planVaultSync(
      [song('d1', 100, 'One', 's1'), song('d2', 300, 'Two'), song('d3', 50, 'Three')],
      [song('p1', 200, 'One', 's1'), song('p2', 300, 'two!'), song('p4', 10, 'Four')],
      { pulled: { d3: 50 }, pushed: {} });
    assert.deepEqual(planned.pull.map(s => s.id), [], 'older (d1), tied by title (d2) and already synced (d3) desktop songs stay');
    assert.deepEqual(planned.push.map(s => s.id), ['p1', 'p4'], 'a newer phone copy and a phone-only song are sent');
    assert.deepEqual(sync.planVaultSync([song('d', 1, 'Same', 'a')], [song('p', 2, 'Same', 'b')], sync.emptyMemory()).push.length, 1,
      'different Spotify IDs are different songs even with the same title');

    bridgeClient.connect(); FakeSocket.current.onopen();
    desktop.save({ track: { title: 'Desk Song', artist: 'Artist', spotifyTrackId: 'desk1', durationMs: 1000 }, lyrics: line('from the desktop'), savedAt: 1_000 });
    await phone.saveMobileVaultLyrics({ track: { id: 'x', title: 'Phone Song', artist: 'Artist', spotifyTrackId: 'phone1', durationMs: 1000 }, lyrics: line('from the phone'), originalSource: 'sync-studio' });

    // First connect: each side gets the other's song, with its save time.
    await sync.syncVaultWithDesktop();
    let status = sync.getVaultSyncStatus();
    assert.deepEqual([status.state, status.received, status.sent], ['done', 1, 1], status.error);
    const arrived = (await phone.readVaultEntries()).find(entry => entry.track.spotifyTrackId === 'desk1');
    assert.equal(arrived.lyrics[0].syllables[0].text, 'from the desktop');
    assert.equal(arrived.savedAt, 1_000, 'the desktop\'s save time is kept on the phone');
    const sent = desktop.listEntries().find(entry => entry.spotifyTrackId === 'phone1');
    assert.equal(desktop.getEntry(sent.vaultId).lyrics[0].syllables[0].text, 'from the phone');
    assert.equal(sent.savedAt, (await phone.readVaultEntries()).find(entry => entry.track.spotifyTrackId === 'phone1').savedAt);
    assert.ok(status.version > 0, 'a vault screen reloads when songs arrive');

    // Connecting again with nothing changed copies nothing.
    requests.length = 0;
    await sync.syncVaultWithDesktop();
    status = sync.getVaultSyncStatus();
    assert.deepEqual([status.state, status.received, status.sent], ['done', 0, 0]);
    assert.ok(!requests.includes('vault:get') && !requests.includes('vault:put'), 'no song is fetched or sent again');
    assert.ok(JSON.parse(stored)['ws://desk:1234'], 'what was synced is remembered per desktop');

    // A song deleted on the phone is not brought back, and stays on the desktop.
    await phone.deleteMobileVaultEntry(arrived.vaultId);
    await sync.syncVaultWithDesktop();
    assert.equal((await phone.readVaultEntries()).some(entry => entry.track.spotifyTrackId === 'desk1'), false, 'deleted on the phone stays deleted');
    assert.ok(desktop.listEntries().some(entry => entry.spotifyTrackId === 'desk1'), 'deletions are not synced');

    // A song changed on the desktop later replaces the phone's copy.
    await new Promise(resolve => setTimeout(resolve, 5));
    desktop.save({ track: { title: 'Phone Song', artist: 'Artist', spotifyTrackId: 'phone1', durationMs: 1000 }, lyrics: line('edited on the desktop') });
    await sync.syncVaultWithDesktop();
    assert.equal(sync.getVaultSyncStatus().received, 1);
    assert.equal((await phone.readVaultEntries()).find(entry => entry.track.spotifyTrackId === 'phone1').lyrics[0].syllables[0].text, 'edited on the desktop');

    // A song changed on the phone later replaces the desktop's copy.
    await new Promise(resolve => setTimeout(resolve, 5));
    await phone.saveMobileVaultLyrics({ track: { id: 'x', title: 'Phone Song', artist: 'Artist', spotifyTrackId: 'phone1', durationMs: 1000 }, lyrics: line('edited on the phone'), originalSource: 'sync-studio' });
    await sync.syncVaultWithDesktop();
    assert.equal(sync.getVaultSyncStatus().sent, 1);
    const desktopCopy = desktop.listEntries().find(entry => entry.spotifyTrackId === 'phone1');
    assert.equal(desktop.getEntry(desktopCopy.vaultId).lyrics[0].syllables[0].text, 'edited on the phone');

    // An older bridge (no `sync` in its catalog) is left alone.
    syncCapable = false;
    requests.length = 0;
    await sync.syncVaultWithDesktop();
    assert.equal(sync.getVaultSyncStatus().state, 'unsupported');
    assert.ok(!requests.includes('vault:put'));
    syncCapable = true;

    // It runs by itself a moment after the bridge connects.
    let ran = false;
    const original = bridgeClient.browseDesktopVault.bind(bridgeClient);
    bridgeClient.browseDesktopVault = (...args) => { ran = true; return original(...args); };
    const stop = sync.startVaultSyncOnConnect();
    state.connectionStatus = 'connected';
    listeners.forEach(listener => listener(state));
    await new Promise(resolve => setTimeout(resolve, 3_300));
    assert.ok(ran, 'sync starts after connecting');
    stop();
    while (sync.getVaultSyncStatus().state === 'syncing') await new Promise(resolve => setTimeout(resolve, 20));
  } finally {
    bridgeClient.disconnect();
    desktop.close();
    harness.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log('Vault sync checks passed: both ways on connect, save times kept, nothing copied twice, newer copy wins, deletions stay local, older bridges left alone.');
}

module.exports = { runVaultSyncChecks };
if (require.main === module) runVaultSyncChecks().catch(error => { console.error(error); process.exitCode = 1; });
