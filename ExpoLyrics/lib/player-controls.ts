/**
 * Play/pause, next and previous for whichever source is playing, registered
 * by the player screen so other surfaces (the floating lyrics card) can use
 * the same handlers.
 */
import type { LyricLine } from '@/types/bridge';

type PlayerControls = { togglePlayPause: () => void; next: () => void; previous: () => void; seekToLine: (line: LyricLine) => void };
let controls: PlayerControls | null = null;

export function registerPlayerControls(next: PlayerControls) {
  controls = next;
  return () => { if (controls === next) controls = null; };
}

export const playerControls = {
  togglePlayPause: () => controls?.togglePlayPause(),
  next: () => controls?.next(),
  previous: () => controls?.previous(),
  seekToLine: (line: LyricLine) => controls?.seekToLine(line),
};
