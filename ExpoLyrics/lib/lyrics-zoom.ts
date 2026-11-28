import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";

const LYRICS_ZOOM_KEY = "kinesync_lyrics_zoom_v1";
export const LYRICS_ZOOM_MIN = 0.6;
export const LYRICS_ZOOM_MAX = 1.8;

export function clampLyricsZoom(value: number): number {
  "worklet";
  if (!Number.isFinite(value)) return 1;
  return Math.min(LYRICS_ZOOM_MAX, Math.max(LYRICS_ZOOM_MIN, Math.round(value * 100) / 100));
}

let zoom = 1;
let loaded: Promise<void> | null = null;
const listeners = new Set<(value: number) => void>();

function load() {
  loaded ??= AsyncStorage.getItem(LYRICS_ZOOM_KEY)
    .then((stored) => {
      if (stored == null) return;
      zoom = clampLyricsZoom(Number(stored));
      listeners.forEach((listener) => listener(zoom));
    })
    .catch(() => {});
  return loaded;
}

/** Live pinch updates skip saving; the final size is saved when the pinch ends. */
export function setLyricsZoom(value: number, { persist = true }: { persist?: boolean } = {}) {
  const next = clampLyricsZoom(value);
  if (persist) void AsyncStorage.setItem(LYRICS_ZOOM_KEY, String(next)).catch(() => {});
  if (next === zoom) return;
  zoom = next;
  listeners.forEach((listener) => listener(zoom));
}

/** Lyrics text size chosen by pinching the lyrics (this fork, a stand-in until upstream's own text settings), saved across launches. */
export function useLyricsZoom(): number {
  const [value, setValue] = useState(zoom);
  useEffect(() => {
    listeners.add(setValue);
    setValue(zoom);
    void load();
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}
