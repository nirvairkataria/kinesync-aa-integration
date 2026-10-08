import { getPrimaryLineText } from '@/lib/active-lyric-line';
import { formatLyricsSourceLabel } from '@/lib/format-lyrics-source';
import { extractSourceFromStatusMessage } from '@/lib/lyrics-status';
import { detectLyricsTimingMode } from '@/lib/lyrics-timing';
import type { ConnectionStatus, LyricLine, Track } from '@/types/bridge';

/**
 * Compact, JSON-safe snapshots of KineSync's playback store for the Android
 * Auto native layer. KineSync stays the source of truth: these only flatten
 * what the phone already shows (track, timing anchor, lyric lines).
 */
export type AndroidAutoInput = {
  currentTrack: Track | null;
  isPlaying: boolean;
  anchorPositionMs: number;
  anchorMonotonicMs: number;
  lyrics: LyricLine[];
  lyricsSource: string;
  lyricsStatusMessage: string;
  playbackMode: 'mobile' | 'desktop';
  connectionStatus: ConnectionStatus;
  showTranslatedText: boolean;
};

export type AndroidAutoPlayback = {
  track: {
    id: string;
    title: string;
    artist: string;
    album: string;
    artworkUrl: string;
    durationMs: number;
  } | null;
  isPlaying: boolean;
  /** Projected position at the moment the snapshot is built. */
  positionMs: number;
  status: string;
  source: string;
};

export type AndroidAutoLyricLine = {
  /** Line start/end in milliseconds. */
  s: number;
  e: number;
  /** Primary text, with background vocals appended in parentheses. */
  t: string;
  /** Translation, when KineSync has one and translations are shown. */
  tr: string;
};

export type AndroidAutoLyrics = {
  trackId: string;
  timing: 'synced' | 'static' | 'none';
  lines: AndroidAutoLyricLine[];
};

const cleanText = (text: unknown) => String(text ?? '').replace(/\s+/g, ' ').trim();
const toMs = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.round(number)) : 0;
};

function visibleTrack(input: AndroidAutoInput) {
  // Same rule as the Live Activity: a disconnected bridge must not show its stale track.
  return input.playbackMode === 'desktop' && input.connectionStatus !== 'connected'
    ? null
    : input.currentTrack;
}

export function projectPlaybackPosition(input: AndroidAutoInput, nowMonotonicMs: number) {
  const elapsed = input.isPlaying ? Math.max(0, nowMonotonicMs - input.anchorMonotonicMs) : 0;
  const position = Math.max(0, input.anchorPositionMs + elapsed);
  const durationMs = input.currentTrack?.durationMs ?? 0;
  return durationMs > 0 ? Math.min(position, durationMs) : position;
}

export function makeAndroidAutoPlayback(input: AndroidAutoInput, nowMonotonicMs: number): AndroidAutoPlayback {
  const track = visibleTrack(input);
  const sourceLabel = track
    ? formatLyricsSourceLabel(extractSourceFromStatusMessage(input.lyricsStatusMessage) || input.lyricsSource)
    : '';
  const idleStatus = input.playbackMode === 'desktop'
    ? input.connectionStatus === 'connected' ? 'Waiting for the Desktop Bridge' : 'Desktop Bridge offline'
    : 'Play a song in Spotify';
  return {
    track: track
      ? {
          id: String(track.id || ''),
          title: cleanText(track.title) || 'Unknown title',
          artist: cleanText(track.artist),
          album: cleanText(track.album),
          artworkUrl: String(track.artworkUrl || ''),
          durationMs: toMs(track.durationMs),
        }
      : null,
    isPlaying: Boolean(track && input.isPlaying),
    positionMs: track ? toMs(projectPlaybackPosition(input, nowMonotonicMs)) : 0,
    status: track ? cleanText(input.lyricsStatusMessage) : idleStatus,
    source: track && input.lyrics.length && sourceLabel !== 'No source' ? sourceLabel : '',
  };
}

function lineText(line: LyricLine) {
  const primary = cleanText(getPrimaryLineText(line));
  const background = cleanText(
    line.backgroundSyllables?.length ? getPrimaryLineText({ ...line, syllables: line.backgroundSyllables }) : '',
  ).replace(/^\((.*)\)$/, '$1');
  if (!background) return primary;
  return primary ? `${primary} (${background})` : `(${background})`;
}

export function makeAndroidAutoLyrics(input: AndroidAutoInput): AndroidAutoLyrics {
  const track = visibleTrack(input);
  if (!track || !input.lyrics.length) {
    return { trackId: track?.id ?? '', timing: 'none', lines: [] };
  }
  const mode = detectLyricsTimingMode(input.lyrics, input.lyricsSource);
  return {
    trackId: track.id,
    timing: mode === 'static' ? 'static' : 'synced',
    lines: input.lyrics.map((line) => ({
      s: toMs(line.lineStartTime),
      e: toMs(line.lineEndTime),
      t: lineText(line),
      tr: input.showTranslatedText ? cleanText(line.translatedText) : '',
    })),
  };
}

export function androidAutoPlaybackChanged(next: AndroidAutoInput, previous: AndroidAutoInput) {
  return next.currentTrack !== previous.currentTrack ||
    next.isPlaying !== previous.isPlaying ||
    next.anchorPositionMs !== previous.anchorPositionMs ||
    next.anchorMonotonicMs !== previous.anchorMonotonicMs ||
    next.lyrics !== previous.lyrics ||
    next.lyricsSource !== previous.lyricsSource ||
    next.lyricsStatusMessage !== previous.lyricsStatusMessage ||
    next.playbackMode !== previous.playbackMode ||
    next.connectionStatus !== previous.connectionStatus;
}

export function androidAutoLyricsChanged(next: AndroidAutoInput, previous: AndroidAutoInput) {
  return next.lyrics !== previous.lyrics ||
    next.lyricsSource !== previous.lyricsSource ||
    next.showTranslatedText !== previous.showTranslatedText ||
    next.currentTrack?.id !== previous.currentTrack?.id ||
    next.playbackMode !== previous.playbackMode ||
    next.connectionStatus !== previous.connectionStatus;
}
