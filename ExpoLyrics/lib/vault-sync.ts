/**
 * Vault sync with the Desktop Bridge: every time the phone connects, songs
 * saved or changed on either side since the last sync are copied to the other
 * side. The newer copy of a song wins. Deletions are not synced, and a song
 * deleted on one side is not brought back from the other (the phone remembers
 * which version of each song it last synced, per desktop).
 *
 * `planVaultSync` decides what to copy (pure, no I/O); `syncVaultWithDesktop`
 * does it over the bridge. No UI: `useVaultSyncStatus()` tells any screen what
 * happened. Bridges without vault sync (no `sync` in their catalog) are left
 * alone: "Transfer to Mobile" still works with them.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { bridgeClient } from '@/lib/bridge-client';
import { getMobileVaultEntry, readVaultCatalog, saveMobileVaultLyrics } from '@/lib/mobile-lyrics-vault';
import { usePlaybackStore } from '@/store/playback-store';
import type { DesktopVaultSummary } from '@/types/bridge';

// ---- Planning ----

/** One song on one side, as the plan sees it. */
export type SyncSong = { id: string; savedAt: number; title: string; artist: string; spotifyTrackId?: string };
/** Per desktop: the save time of each song when it was last synced (desktop IDs and phone IDs). */
export type SyncMemory = { pulled: Record<string, number>; pushed: Record<string, number> };
export const emptyMemory = (): SyncMemory => ({ pulled: {}, pushed: {} });

const normalize = (value: string) => String(value || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const titleKey = (song: SyncSong) => `${normalize(song.title)}\u0000${normalize(song.artist)}`;

/** Finds the same song on the other side: by Spotify ID, else by title and artist (when the IDs do not disagree). */
function matcher(songs: SyncSong[]) {
  const bySpotify = new Map<string, SyncSong>();
  const byTitle = new Map<string, SyncSong>();
  for (const song of songs) {
    if (song.spotifyTrackId && !bySpotify.has(song.spotifyTrackId)) bySpotify.set(song.spotifyTrackId, song);
    const key = titleKey(song);
    const known = byTitle.get(key);
    if (!known || song.savedAt > known.savedAt) byTitle.set(key, song);
  }
  return (song: SyncSong) => {
    const exact = song.spotifyTrackId ? bySpotify.get(song.spotifyTrackId) : undefined;
    if (exact) return exact;
    const named = byTitle.get(titleKey(song));
    return named && (!named.spotifyTrackId || !song.spotifyTrackId || named.spotifyTrackId === song.spotifyTrackId) ? named : undefined;
  };
}

/**
 * What to copy: songs changed on a side since they were last synced, unless
 * the other side has the same song saved at the same time or later.
 */
export function planVaultSync(desktop: SyncSong[], phone: SyncSong[], memory: SyncMemory) {
  const onPhone = matcher(phone);
  const onDesktop = matcher(desktop);
  const pull = desktop.filter((song) => song.savedAt > (memory.pulled[song.id] ?? 0) && !((onPhone(song)?.savedAt ?? -1) >= song.savedAt));
  const push = phone.filter((song) => song.savedAt > (memory.pushed[song.id] ?? 0) && !((onDesktop(song)?.savedAt ?? -1) >= song.savedAt));
  return { pull, push };
}

// ---- Status ----

export type VaultSyncStatus = {
  state: 'idle' | 'syncing' | 'done' | 'failed' | 'unsupported';
  received: number;
  sent: number;
  /** Songs too large to send over the bridge. */
  skipped: number;
  error?: string;
  finishedAt?: number;
  /** Bumped when songs arrive on the phone, so a vault list can reload. */
  version: number;
};
const useStatus = create<VaultSyncStatus>(() => ({ state: 'idle', received: 0, sent: 0, skipped: 0, version: 0 }));
export const useVaultSyncStatus = () => useStatus();
export const getVaultSyncStatus = () => useStatus.getState();

// ---- Running ----

const MEMORY_KEY = 'kinesync_vault_sync_v1';
/** The bridge takes at most 900 messages a minute from the phone; sync stays well under that. */
const REQUEST_GAP_MS = 80;
/** The bridge takes messages up to 2 MB from the phone. */
const MAX_SEND_BYTES = 1_900_000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readMemory(desktop: string): Promise<SyncMemory> {
  try {
    const all = JSON.parse((await AsyncStorage.getItem(MEMORY_KEY)) || '{}') as Record<string, SyncMemory>;
    return all[desktop] ? { pulled: { ...all[desktop].pulled }, pushed: { ...all[desktop].pushed } } : emptyMemory();
  } catch { return emptyMemory(); }
}
async function writeMemory(desktop: string, memory: SyncMemory) {
  try {
    const all = JSON.parse((await AsyncStorage.getItem(MEMORY_KEY)) || '{}') as Record<string, SyncMemory>;
    all[desktop] = memory;
    await AsyncStorage.setItem(MEMORY_KEY, JSON.stringify(all));
  } catch { /* the next sync compares again */ }
}

async function desktopCatalog() {
  const songs: DesktopVaultSummary[] = [];
  let offset: number | null = 0;
  let supported = true;
  while (offset !== null) {
    const page = await bridgeClient.browseDesktopVault('', offset);
    if (page.sync !== 1) supported = false;
    songs.push(...(page.entries || []));
    const next: number | null = page.nextOffset ?? null;
    if (next !== null && next <= offset) throw new Error('Desktop Bridge returned an invalid catalog page.');
    offset = next;
  }
  return { songs, supported };
}

let running = false;

/** Sync now (the phone calls this on connect). Safe to call again: one runs at a time. */
export async function syncVaultWithDesktop() {
  if (running) return;
  running = true;
  const desktop = usePlaybackStore.getState().serverUrl || 'desktop';
  const version = useStatus.getState().version;
  useStatus.setState({ state: 'syncing', received: 0, sent: 0, skipped: 0, error: undefined });
  let received = 0;
  let sent = 0;
  let skipped = 0;
  try {
    const catalog = await desktopCatalog();
    if (!catalog.supported) { useStatus.setState({ state: 'unsupported', finishedAt: Date.now() }); return; }
    const memory = await readMemory(desktop);
    const phone = await readVaultCatalog();
    const plan = planVaultSync(
      catalog.songs.map((song) => ({ id: song.vaultId, savedAt: Number(song.savedAt || 0), title: song.title, artist: song.artist, spotifyTrackId: song.spotifyTrackId || undefined })),
      phone.map((song) => ({ id: song.vaultId, savedAt: song.savedAt, title: song.track.title, artist: song.track.artist, spotifyTrackId: song.track.spotifyTrackId || undefined })),
      memory);

    for (const song of plan.pull) {
      const entry = await bridgeClient.getDesktopVaultEntry(song.id);
      const savedAt = Number(entry.savedAt || song.savedAt);
      const result = await saveMobileVaultLyrics({ track: entry.track, lyrics: entry.lyrics, originalSource: entry.originalSource, metadata: entry.metadata, savedAt });
      memory.pulled[song.id] = savedAt;
      // The phone's copy is this very version: nothing to send back.
      memory.pushed[result.vaultId] = savedAt;
      received++;
      useStatus.setState({ received });
      await pause(REQUEST_GAP_MS);
    }

    for (const song of plan.push) {
      const entry = await getMobileVaultEntry(song.id);
      if (!entry) continue;
      const put = { track: entry.track, lyrics: entry.lyrics, sourceLabel: entry.sourceLabel, originalSource: entry.originalSource,
        metadata: entry.metadata, savedAt: entry.savedAt };
      if (JSON.stringify(put).length > MAX_SEND_BYTES) { skipped++; continue; }
      const result = await bridgeClient.putDesktopVaultEntry(put);
      if (!result.ok) throw new Error(result.error || 'The Desktop Bridge did not take a song.');
      memory.pushed[song.id] = entry.savedAt;
      if (result.vaultId && result.savedAt) memory.pulled[result.vaultId] = result.savedAt;
      if (!result.kept) sent++;
      useStatus.setState({ sent });
      await pause(REQUEST_GAP_MS);
    }
    await writeMemory(desktop, memory);
    useStatus.setState({ state: 'done', received, sent, skipped, finishedAt: Date.now(), version: version + (received ? 1 : 0) });
  } catch (error) {
    // What was copied so far is kept; the rest is tried on the next connect.
    useStatus.setState({ state: 'failed', received, sent, skipped, error: error instanceof Error ? error.message : String(error),
      finishedAt: Date.now(), version: version + (received ? 1 : 0) });
  } finally {
    running = false;
  }
}

/** A short wait after connecting, so the song's lyrics and artwork come first. */
const AFTER_CONNECT_MS = 3000;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Sync each time the bridge connects. Called once at startup (app/_layout.tsx). */
export function startVaultSyncOnConnect() {
  let previous = usePlaybackStore.getState().connectionStatus;
  return usePlaybackStore.subscribe((state) => {
    const status = state.connectionStatus;
    if (status === previous) return;
    previous = status;
    if (timer) { clearTimeout(timer); timer = null; }
    if (status === 'connected') timer = setTimeout(() => { timer = null; void syncVaultWithDesktop(); }, AFTER_CONNECT_MS);
  });
}
