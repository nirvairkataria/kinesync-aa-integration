import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

/**
 * Songs "Join syllables less than" (./setting.ts) leaves alone: ones whose
 * syllables are timed well, short ones included. Kept by artist and title, so
 * a song counts as the same one from Spotify, the Desktop Bridge or the vault.
 */
export type IgnoredSong = { key: string; title: string; artist: string; at: number };
type SongRef = { title?: string; artist?: string } | null | undefined;

const KEY = 'kinesync_join_syllables_ignored_v1';
let songs: IgnoredSong[] = [];
let loaded: Promise<void> | null = null;
const listeners = new Set<(songs: IgnoredSong[]) => void>();

/** The song's entry key: artist and title, ignoring case and spacing. Empty without a title. */
export function joinIgnoreKey(track: SongRef): string {
  const tidy = (value?: string) => String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const title = tidy(track?.title);
  return title ? `${tidy(track?.artist)}\n${title}` : '';
}

/** Saved entries in, the well-formed ones out (newest first). */
export function parseIgnoredSongs(stored: string | null): IgnoredSong[] {
  try {
    const list = JSON.parse(stored ?? '[]');
    if (!Array.isArray(list)) return [];
    return list.filter((song) => song && typeof song.key === 'string' && song.key)
      .map((song) => ({ key: song.key, title: String(song.title ?? ''), artist: String(song.artist ?? ''), at: Number(song.at) || 0 }))
      .sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

const notify = () => listeners.forEach((listener) => listener(songs));

function load() {
  loaded ??= AsyncStorage.getItem(KEY).then((stored) => {
    songs = parseIgnoredSongs(stored);
    notify();
  }).catch(() => {});
  return loaded;
}

/** Leave this song's syllables as they are (true), or join them again (false). */
export function setJoinIgnored(track: SongRef, ignored: boolean) {
  const key = joinIgnoreKey(track);
  if (!key) return;
  const entry = { key, title: String(track?.title ?? ''), artist: String(track?.artist ?? ''), at: Date.now() };
  // After the saved list has loaded, so a removal is not undone by it.
  void load().then(() => {
    const rest = songs.filter((song) => song.key !== key);
    songs = ignored ? [entry, ...rest] : rest;
    notify();
    return AsyncStorage.setItem(KEY, JSON.stringify(songs));
  }).catch(() => {});
}

/** Outside React (the Android Auto car screen): whether the song is ignored now, loading the list once. */
export function isJoinIgnored(track: SongRef): boolean {
  void load();
  const key = joinIgnoreKey(track);
  return Boolean(key) && songs.some((song) => song.key === key);
}

export function useJoinIgnoredSongs(): IgnoredSong[] {
  const [value, setValue] = useState(songs);
  useEffect(() => {
    listeners.add(setValue);
    void load().then(() => setValue(songs));
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

/** Outside React: told when the list changes (also once it has loaded). Returns the unsubscribe. */
export function onJoinIgnoredChange(listener: (songs: IgnoredSong[]) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
