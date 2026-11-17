import { lyricTextWithRanges } from '@/lib/active-lyric-line';
import { normalizeBridgeArtworkUri } from '@/lib/artwork';
import { detectLyricsTimingMode } from '@/lib/lyrics-timing';
import type { ConnectionStatus, LyricLine, Track } from '@/types/bridge';

/**
 * Compact, JSON-safe snapshots of KineSync's playback store for the Android
 * Auto car screen (modules/kinesync-android-auto). KineSync stays the source
 * of truth: these only flatten what the phone already shows: the track, the
 * timing anchor and the lyric lines, with each syllable's place in its line's
 * text and its timing, so the car can sweep a highlight through the words.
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
  track: { id: string; title: string; artist: string; durationMs: number } | null;
  isPlaying: boolean;
  /** Projected position at the moment the snapshot is built. */
  positionMs: number;
  /** What to show when there is nothing to sing (no track, no lyrics yet). */
  status: string;
  /**
   * Where the car's buttons go: 'phone' sends media keys to what plays on the
   * phone (Spotify), 'desktop' goes through KineSync to the Desktop Bridge.
   */
  controls: 'phone' | 'desktop';
};

export type AndroidAutoLyricLine = {
  /** Line start/end in milliseconds. */
  s: number;
  e: number;
  /** The line's text, as the phone shows it. */
  t: string;
  /** Translation, when KineSync has one and translations are shown. */
  tr: string;
  /** Syllables: [first character, end character (exclusive), start ms, end ms] in `t`. Empty: line timing only. */
  u: [number, number, number, number][];
  /** Background vocals (ad-libs), shown smaller under the line as on the phone, and their syllables in `b`. */
  b?: string;
  bu?: [number, number, number, number][];
  /** A background (ad-lib) line of its own. */
  bg?: 1;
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
  return input.playbackMode === 'desktop' && input.connectionStatus !== 'connected' ? null : input.currentTrack;
}

export function projectPlaybackPosition(input: AndroidAutoInput, nowMonotonicMs: number) {
  const elapsed = input.isPlaying ? Math.max(0, nowMonotonicMs - input.anchorMonotonicMs) : 0;
  const position = Math.max(0, input.anchorPositionMs + elapsed);
  const durationMs = input.currentTrack?.durationMs ?? 0;
  return durationMs > 0 ? Math.min(position, durationMs) : position;
}

export function makeAndroidAutoPlayback(input: AndroidAutoInput, nowMonotonicMs: number): AndroidAutoPlayback {
  const track = visibleTrack(input);
  const idle = input.playbackMode === 'desktop'
    ? input.connectionStatus === 'connected' ? 'Waiting for the Desktop Bridge' : 'Desktop Bridge offline'
    : 'Play a song in Spotify';
  return {
    track: track ? { id: String(track.id || ''), title: cleanText(track.title) || 'Unknown title', artist: cleanText(track.artist), durationMs: toMs(track.durationMs) } : null,
    isPlaying: Boolean(track && input.isPlaying),
    positionMs: track ? toMs(projectPlaybackPosition(input, nowMonotonicMs)) : 0,
    status: track ? (input.lyrics.length ? '' : cleanText(input.lyricsStatusMessage) || 'Looking for lyrics…') : idle,
    // The same rule as the player screen's own controls: a connected Desktop Bridge gets them.
    controls: input.connectionStatus === 'connected' ? 'desktop' : 'phone',
  };
}

type CarUnits = AndroidAutoLyricLine['u'];

/** Each syllable's place in `text` (ranges from lyricTextWithRanges) and its time. */
function carUnits(syllables: LyricLine['syllables'], ranges: [number, number][], textLength: number, shift = 0): CarUnits {
  const units: CarUnits = [];
  (syllables || []).forEach((syllable, i) => {
    const [from, to] = ranges[i] ?? [0, 0];
    const start = Math.max(0, Math.min(textLength, from + shift));
    const end = Math.max(0, Math.min(textLength, to + shift));
    if (end > start) units.push([start, end, toMs(syllable.startTime), Math.max(toMs(syllable.startTime), toMs(syllable.endTime))]);
  });
  return units.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
}

/**
 * A line's text and its syllables' places in it, as the phone builds them
 * (lyricTextWithRanges). Background vocals are a line of their own under it,
 * smaller, as the phone shows them, with their own syllables, without the
 * parentheses they may come in.
 */
function carLine(line: LyricLine, showTranslation: boolean): AndroidAutoLyricLine {
  const main = lyricTextWithRanges(line.syllables || []);
  const car: AndroidAutoLyricLine = {
    s: toMs(line.lineStartTime),
    e: Math.max(toMs(line.lineStartTime), toMs(line.lineEndTime)),
    t: main.text,
    tr: showTranslation ? cleanText(line.translatedText) : '',
    u: carUnits(line.syllables, main.ranges, main.text.length),
  };
  if (line.backgroundSyllables?.length) {
    const background = lyricTextWithRanges(line.backgroundSyllables);
    const wrapped = /^\(.*\)$/.test(background.text);
    const text = wrapped ? background.text.slice(1, -1) : background.text;
    const units = carUnits(line.backgroundSyllables, background.ranges, text.length, wrapped ? -1 : 0);
    // A line that is only background vocals shows them as the line itself.
    if (text.trim() && !car.t) Object.assign(car, { t: text, u: units });
    else if (text.trim()) Object.assign(car, { b: text, bu: units });
  }
  return car;
}

export function makeAndroidAutoLyrics(input: AndroidAutoInput): AndroidAutoLyrics {
  const track = visibleTrack(input);
  if (!track || !input.lyrics.length) return { trackId: track?.id ?? '', timing: 'none', lines: [] };
  const mode = detectLyricsTimingMode(input.lyrics, input.lyricsSource);
  return {
    trackId: track.id,
    timing: mode === 'static' ? 'static' : 'synced',
    lines: input.lyrics.map((line) => carLine(line, input.showTranslatedText)),
  };
}

/**
 * The cover art for the car's blurred background: an http(s) URL or a
 * data: URI. Sent on its own, only when it changes, because an inline image
 * can be large and playback snapshots go out often.
 */
export function makeAndroidAutoArtwork(input: AndroidAutoInput) {
  return normalizeBridgeArtworkUri(visibleTrack(input)?.artworkUrl);
}

export function androidAutoPlaybackChanged(next: AndroidAutoInput, previous: AndroidAutoInput) {
  return next.currentTrack !== previous.currentTrack ||
    next.isPlaying !== previous.isPlaying ||
    next.anchorPositionMs !== previous.anchorPositionMs ||
    next.anchorMonotonicMs !== previous.anchorMonotonicMs ||
    next.lyrics !== previous.lyrics ||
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
