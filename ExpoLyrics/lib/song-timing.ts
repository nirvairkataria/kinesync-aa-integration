import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import { joinIgnoreKey } from '@/lib/join-syllables/ignored';

/**
 * This fork: a song's own lyrics timing, used instead of Settings > Playback
 * Compensation while it plays (store/playback-store.ts). For songs whose
 * lyrics are timed early or late. Kept by artist and title, like the songs
 * "Join syllables less than" ignores, so a song counts as the same one from
 * Spotify, the Desktop Bridge or the vault.
 */
export type SongTiming = { key: string; title: string; artist: string; ms: number; at: number };
type SongRef = { title?: string; artist?: string } | null | undefined;

const KEY = 'kinesync_song_timing_v1';
/** The same range as Playback Compensation. */
export const SONG_TIMING_MIN_MS = -2000;
export const SONG_TIMING_MAX_MS = 4000;

let songs: SongTiming[] = [];
let loaded: Promise<void> | null = null;
const listeners = new Set<(songs: SongTiming[]) => void>();

export const songTimingKey = joinIgnoreKey;

export function clampSongTiming(ms: number) {
  return Math.max(SONG_TIMING_MIN_MS, Math.min(SONG_TIMING_MAX_MS, Math.round(ms)));
}

/** Saved entries in, the well-formed ones out (newest first). */
export function parseSongTimings(stored: string | null): SongTiming[] {
  try {
    const list = JSON.parse(stored ?? '[]');
    if (!Array.isArray(list)) return [];
    return list.filter((song) => song && typeof song.key === 'string' && song.key && Number.isFinite(Number(song.ms)))
      .map((song) => ({ key: song.key, title: String(song.title ?? ''), artist: String(song.artist ?? ''),
        ms: clampSongTiming(Number(song.ms)), at: Number(song.at) || 0 }))
      .sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

const notify = () => listeners.forEach((listener) => listener(songs));

/** Read the saved list (once); listeners hear when it has loaded. */
export function loadSongTimings() {
  loaded ??= AsyncStorage.getItem(KEY).then((stored) => {
    songs = parseSongTimings(stored);
    notify();
  }).catch(() => {});
  return loaded;
}

/** Give the song its own timing (ms), or go back to Playback Compensation (null). */
export function setSongTiming(track: SongRef, ms: number | null) {
  const key = songTimingKey(track);
  if (!key) return;
  const entry = ms === null || !Number.isFinite(ms) ? null
    : { key, title: String(track?.title ?? ''), artist: String(track?.artist ?? ''), ms: clampSongTiming(ms), at: Date.now() };
  // After the saved list has loaded, so a change is not undone by it.
  void loadSongTimings().then(() => {
    const rest = songs.filter((song) => song.key !== key);
    songs = entry ? [entry, ...rest] : rest;
    notify();
    return AsyncStorage.setItem(KEY, JSON.stringify(songs));
  }).catch(() => {});
}

/** Outside React: the song's own timing, or null when it uses Playback Compensation (loads the list once). */
export function songTimingFor(track: SongRef): number | null {
  void loadSongTimings();
  const key = songTimingKey(track);
  if (!key) return null;
  return songs.find((song) => song.key === key)?.ms ?? null;
}

export function useSongTimings(): SongTiming[] {
  const [value, setValue] = useState(songs);
  useEffect(() => {
    listeners.add(setValue);
    void loadSongTimings().then(() => setValue(songs));
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

/** Outside React: told when the list changes (also once it has loaded). Returns the unsubscribe. */
export function onSongTimingChange(listener: (songs: SongTiming[]) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
