import { impactAsync, ImpactFeedbackStyle, selectionAsync } from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSongClock, useSyncStudio } from '@/components/sync-studio/use-sync-studio';
import { selectLyricsSourceForCurrentTrack } from '@/lib/lyrics-sync';
import { exportLyricsFile, type LyricsFileFormat } from '@/lib/lyrics-file-export';
import { saveMobileVaultLyrics } from '@/lib/mobile-lyrics-vault';
import {
  clearLineWords, deleteLine, endLastWord, endUnit, leadInPosition, lineAtTime, lineText, lyricsFromProject, markLineEnd, markLineStart,
  nextIndexToSync, nextUntimedWord, nextWordRow, openUnit, pasteLineAfter, previousLeadIndex, progress, restartUnit, rowStart, rowWindows,
  swipeEnterWord, swipeFinish, swipeRetreat, tapEnd, tapWord, type StudioLine, type StudioProject, type StudioStage,
} from '@/lib/sync-studio/engine';
import { closeLocalAudio, playSong, seekSong, setLocalRate, songIsPlaying, songPositionMs, useLocalAudio } from '@/lib/sync-studio/playback';
import { usePlaybackStore } from '@/store/playback-store';

/**
 * A Sync Studio session without its layout: the open project (with undo,
 * drafts and settings from useSyncStudio), where you are (stage, cursor, the
 * unit picked to resync), the song clock, and every action the screen's
 * buttons and pads call: tapping line starts and pauses, tap mode's Start /
 * Commit / End keys, slide passes, moving between lines, copy / cut / paste,
 * saving to the vault and exporting TTML or LRC. All edits themselves are the pure
 * functions in lib/sync-studio/engine.ts.
 *
 * Any front end can drive it; components/sync-studio/sync-studio-screen.tsx
 * is one. Layout-only state (which sheet is open, list scrolling, picking
 * several lines) stays in the screen.
 */

/** A slide that stops early replays the line from this far before it. */
const RETRY_LEAD_IN_MS = 500;
/** "Hold: End": a Start or Commit held at least this long ends its word when let go; shorter is a tap. */
export const HOLD_END_MS = 300;
/** With "Rewind" on, moving to the next line plays it from this far before it. */
const NEXT_LINE_LEAD_IN_MS = 500;
const tick = () => { void impactAsync(ImpactFeedbackStyle.Light).catch(() => {}); };

function nextLeadAfter(project: StudioProject, index: number) {
  for (let i = index + 1; i < project.lines.length; i++) if (!project.lines[i].background) return i;
  return -1;
}

/** Is Spotify playing the song this project is for? */
export function useSongMatch(project: StudioProject | null) {
  const track = usePlaybackStore((state) => state.currentTrack);
  if (!project) return { ok: true, playing: track?.title ?? '' };
  if (!track) return { ok: false, playing: '' };
  const ok = project.spotifyTrackId && track.spotifyTrackId ? project.spotifyTrackId === track.spotifyTrackId
    : project.trackId && project.trackId === track.id ? true
      : project.title.trim().toLowerCase() === track.title.trim().toLowerCase();
  return { ok, playing: track.title };
}

export type StudioSessionOptions = {
  /** Called with the row the editor should bring into view when it opens from the preview. */
  onShowRow?: (index: number) => void;
};

export function useStudioSession({ onShowRow }: StudioSessionOptions = {}) {
  const studio = useSyncStudio();
  const { project, projectRef, apply, replace, commit, checkpoint, revertToCheckpoint, settings } = studio;
  const [stage, setStage] = useState<StudioStage>('lines');
  const [cursor, setCursor] = useState(0);
  /** The cursor right now, even before React re-renders: quick taps after a line finishes go to the next line. */
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  /**
   * Tap mode: the row the taps since arriving belong to. The first tap on a row
   * with timing starts it over; later taps continue it. Reset the moment the
   * cursor moves (not after the next render, or a quick second tap would
   * restart the row and lag the highlight by a word).
   */
  const tappingRow = useRef(-1);
  /** Tap mode: a unit picked in the pad to resync on its own (Start, then Commit or End). */
  const [focus, setFocus] = useState<number | null>(null);
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const moveCursor = useCallback((index: number) => {
    if (index !== cursorRef.current) { tappingRow.current = -1; focusRef.current = null; setFocus(null); }
    cursorRef.current = index;
    setCursor(index);
  }, []);
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  /** A short message about what just happened; clears itself. */
  const [notice, setNotice] = useState('');
  /** Lines stage clipboard: a copied or cut row, pasted below the highlighted one. */
  const [clip, setClip] = useState<StudioLine | null>(null);
  const { position, isPlaying } = useSongClock(songPositionMs, songIsPlaying);
  const local = useLocalAudio((state) => state.local);
  const spotifyMatch = useSongMatch(project);
  const match = local ? { ok: true, playing: local.name } : spotifyMatch;
  // A local file only plays while Sync Studio is open.
  useEffect(() => closeLocalAudio, []);

  const openProject = useCallback((next: StudioProject) => {
    studio.open(next);
    const needsLines = next.lines.some((row) => !row.background && row.start == null);
    setStage(needsLines ? 'lines' : 'words');
    moveCursor(Math.max(0, needsLines ? next.lines.findIndex((row) => !row.background && row.start == null) : nextIndexToSync(next, -1, 'words')));
    setMode('edit');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studio.open]);

  // Keep the cursor on a real row after lines are deleted.
  useEffect(() => {
    if (project && cursor >= project.lines.length) moveCursor(Math.max(0, project.lines.length - 1));
  }, [cursor, moveCursor, project]);

  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 3500); return () => clearTimeout(timer); }, [notice]);

  /** Back from the preview: the editor opens on the line playing now. */
  /** The local audio file's speed while syncing: the preview plays at normal speed, and syncing gets it back. */
  const editRate = useRef<number | null>(null);
  /** Open the preview, at normal speed. */
  const openPreview = useCallback(() => {
    const current = useLocalAudio.getState().local;
    editRate.current = current ? current.rate : null;
    if (current && current.rate !== 1) setLocalRate(1);
    setMode('preview');
  }, []);
  const backToEdit = useCallback(() => {
    const current = projectRef.current;
    const playing = current ? lineAtTime(current, songPositionMs()) : -1;
    if (playing >= 0) { moveCursor(playing); onShowRow?.(playing); }
    // The speed set for syncing comes back (unless the file was closed or changed since).
    const rate = editRate.current;
    editRate.current = null;
    if (rate != null && rate !== 1 && useLocalAudio.getState().local) setLocalRate(rate);
    setMode('edit');
  }, [moveCursor, onShowRow, projectRef]);

  const capture = useCallback(() => songPositionMs() - settings.tapOffsetMs, [settings.tapOffsetMs]);

  /** Go to a row; play from a little before it when it has already passed. */
  const goTo = useCallback((index: number, forceSeek = false) => {
    const current = projectRef.current;
    if (!current || index < 0) return;
    moveCursor(index);
    const target = leadInPosition(current, index, settings.leadInMs);
    const start = rowStart(current.lines[index]);
    const passed = (start ?? target + settings.leadInMs) < songPositionMs() - 250;
    // An untimed main line is still ahead: keep playing. An untimed ad-lib sits
    // inside the line before it, so that line is replayed.
    const rewind = start != null || current.lines[index].background;
    if (forceSeek || (settings.autoRewind && passed && rewind)) {
      seekSong(target);
      playSong();
    }
  }, [moveCursor, projectRef, settings.autoRewind, settings.leadInMs]);

  /**
   * After a line: move to the next one. With "Rewind" on, the song jumps to
   * 0.5 s before that line (an untimed ad-lib replays the line it belongs to);
   * with it off, the song keeps playing.
   */
  const advanceWords = useCallback(({ seek = true }: { seek?: boolean } = {}) => {
    const current = projectRef.current;
    if (!current) return;
    // Always the very next line, synced or not: syncing it again overwrites it.
    const next = nextWordRow(current, cursorRef.current);
    if (next < 0) {
      const left = nextIndexToSync(current, -1, 'words');
      setNotice(left < 0 ? 'Every line is word-synced. Open the preview to check it.' : 'That was the last line. Some lines above still need words.');
      return;
    }
    cursorRef.current = next;
    moveCursor(next);
    const row = current.lines[next];
    if (seek && settings.autoRewind && (rowStart(row) != null || row.background)) {
      seekSong(leadInPosition(current, next, NEXT_LINE_LEAD_IN_MS));
      playSong();
    }
  }, [moveCursor, projectRef, settings.autoRewind]);

  // ---- Lines stage ----
  const tapLineStart = useCallback(() => {
    const current = projectRef.current;
    if (!current || !current.lines[cursor] || current.lines[cursor].background) return;
    tick();
    const next = apply((p) => markLineStart(p, cursor, capture()));
    const after = next ? nextLeadAfter(next, cursor) : -1;
    if (after >= 0) moveCursor(after);
    else setNotice('All lines have a start. Next: sync the words.');
  }, [apply, capture, cursor, moveCursor, projectRef]);

  const tapPause = useCallback(() => {
    const current = projectRef.current;
    if (!current) return;
    // The line being sung is the last one tapped before the cursor.
    const index = current.lines[cursor]?.start != null && !current.lines[cursor].background ? cursor : previousLeadIndex(current, cursor);
    if (index < 0) return;
    tick();
    apply((p) => markLineEnd(p, index, capture()));
  }, [apply, capture, cursor, projectRef]);

  /** Lines stage clipboard: copy or cut the highlighted row, paste below it (untimed). */
  const clipName = (row: StudioLine) => row.instrumental ? 'the instrumental' : `“${lineText(row)}”`;
  const copyLine = useCallback(() => {
    const current = projectRef.current?.lines[cursorRef.current];
    if (!current) return;
    setClip(current);
    setNotice(`Copied ${clipName(current)}. Paste puts a copy below the highlighted line.`);
  }, [projectRef]);
  const cutLine = useCallback(() => {
    const at = cursorRef.current;
    const lines = projectRef.current?.lines;
    const current = lines?.[at];
    if (!lines || !current) return;
    setClip(current);
    apply((p) => deleteLine(p, at));
    moveCursor(Math.max(0, Math.min(at, lines.length - 2)));
    setNotice(`Cut ${clipName(current)}. Undo brings it back, Paste puts it below the highlighted line.`);
  }, [apply, moveCursor, projectRef]);
  const pasteLine = useCallback(() => {
    if (!clip) return;
    apply((p) => pasteLineAfter(p, Math.min(cursorRef.current, p.lines.length - 1), clip));
    setNotice(`Pasted ${clipName(clip)} below. It is untimed, ready to sync.`);
  }, [apply, clip]);

  // ---- Words stage ----
  /** Tap mode: the line finished last (End with nothing started on the next line re-ends it). */
  const previousRow = useRef(-1);
  const projectOpen = project != null;
  useEffect(() => { previousRow.current = -1; }, [projectOpen, stage, settings.wordMethod]);

  /** Tap a unit in the pad to resync just it; tap it again to let go. */
  const pickUnit = useCallback((unit: number) => {
    const next = focusRef.current === unit ? null : unit;
    focusRef.current = next;
    setFocus(next);
  }, []);
  const dropFocus = useCallback(() => { focusRef.current = null; setFocus(null); }, []);

  /**
   * Tap mode Start (F) and Commit (G). Each starts the next unit and ends the
   * one before. On the last unit they end the line and go straight on into the
   * next line's first unit at the same moment, so one tap per word carries
   * through a whole verse. With "Last G: End" on, Commit on the last unit
   * acts as End instead and the next line waits for its own first tap.
   * With a unit picked in the pad, they resync just it.
   */
  const tapNextWord = useCallback((key: 'start' | 'commit') => {
    const current = projectRef.current;
    const cursor = cursorRef.current;
    const row = current?.lines[cursor];
    if (!current || !row || !row.words.length) return;
    tick();
    const time = capture();
    const picked = focusRef.current;
    if (picked != null && row.words[picked]) {
      tappingRow.current = cursor;
      const word = row.words[picked];
      if (key === 'commit' && word.start != null && word.end == null) {
        apply((p) => endUnit(p, cursor, picked, time, true));
        dropFocus();
      } else apply((p) => restartUnit(p, cursor, picked, time));
      return;
    }
    const timed = row.words.some((word) => word.start != null);
    const complete = nextUntimedWord(row) < 0 && openUnit(row) < 0;
    // The first tap on a line with timing (or on a finished line) starts it over.
    const restart = timed && (tappingRow.current !== cursor || complete);
    tappingRow.current = cursor;
    if (!restart && openUnit(row) === row.words.length - 1) {
      if (key === 'commit' && settings.lastCommitEnds) {
        apply((p) => tapEnd(p, cursor, time).project);
        previousRow.current = cursor;
        advanceWords();
        return;
      }
      const next = nextWordRow(current, cursor);
      const target = next >= 0 ? current.lines[next] : null;
      const carry = target != null && target.words.length > 0 && !target.instrumental;
      // Two undo steps: ending this line, then starting the next one. An
      // accidental Commit onto a synced line is undone by one Undo, which
      // brings that line's sync back and keeps this line finished.
      apply((p) => tapWord(p, cursor, time).project);
      const resyncing = carry && target.words.some((word) => word.start != null);
      if (carry) apply((p) => tapWord(resyncing ? clearLineWords(p, next) : p, next, time).project);
      if (resyncing) setNotice('Syncing this line again. Undo brings back its old timing.');
      previousRow.current = cursor;
      // Carrying on: the song keeps playing (no rewind) and the next line's taps continue it.
      advanceWords({ seek: !carry });
      if (carry) tappingRow.current = next;
      return;
    }
    apply((p) => tapWord(restart ? clearLineWords(p, cursor) : p, cursor, time).project);
    if (restart) setNotice('Syncing this line again. Undo brings back its old timing.');
  }, [advanceWords, apply, capture, dropFocus, projectRef, settings.lastCommitEnds]);
  /**
   * "Hold: End": the word a Start or Commit press started (row and unit), and
   * when, so letting go after a hold can end that very word.
   */
  const pressed = useRef<{ row: number; unit: number; at: number } | null>(null);
  /** The row and its units' starts just before a press, to see which unit the press started. */
  const beforePress = useCallback(() => {
    const cursor = cursorRef.current;
    return { row: cursor, starts: (projectRef.current?.lines[cursor]?.words ?? []).map((word) => word.start) };
  }, [projectRef]);
  const rememberPress = useCallback((before: { row: number; starts: (number | null)[] }) => {
    const cursor = cursorRef.current;
    const words = projectRef.current?.lines[cursor]?.words ?? [];
    // Only a unit this press started (its start is new) and still being sung:
    // a press that only ended a unit (Commit on a picked one, or on the last
    // word with "Last G: End") remembers nothing.
    const unit = words.findIndex((word, i) => word.start != null && word.end == null && (cursor !== before.row || word.start !== before.starts[i]));
    pressed.current = unit >= 0 ? { row: cursor, unit, at: Date.now() } : null;
  }, [projectRef]);
  const tapStartKey = useCallback(() => { const before = beforePress(); tapNextWord('start'); rememberPress(before); }, [beforePress, rememberPress, tapNextWord]);
  const tapCommitKey = useCallback(() => { const before = beforePress(); tapNextWord('commit'); rememberPress(before); }, [beforePress, rememberPress, tapNextWord]);

  /**
   * Tap mode End (H): the unit being sung ends now, leaving a gap. Ending the
   * last unit finishes the line. With nothing started on this line yet, it ends
   * the line just finished. With a unit picked in the pad, it ends just that one.
   */
  const tapEndKey = useCallback(() => {
    const current = projectRef.current;
    const cursor = cursorRef.current;
    const row = current?.lines[cursor];
    if (!row) return;
    const time = capture();
    const picked = focusRef.current;
    if (picked != null && row.words[picked]?.start != null) {
      tick();
      tappingRow.current = cursor;
      apply((p) => endUnit(p, cursor, picked, time, false));
      dropFocus();
      return;
    }
    if (openUnit(row) >= 0) {
      tick();
      tappingRow.current = cursor;
      let finished = false;
      apply((p) => { const result = tapEnd(p, cursor, time); finished = result.finished; return result.project; });
      if (finished) { previousRow.current = cursor; advanceWords(); }
      return;
    }
    const previous = previousRow.current;
    if (previous < 0 || previous === cursor || !current.lines[previous] || row.words.some((word) => word.start != null)) return;
    tick();
    apply((p) => endLastWord(p, previous, time));
  }, [advanceWords, apply, capture, dropFocus, projectRef]);

  /**
   * Letting go of Start or Commit. With "Hold: End" on and the key held for
   * HOLD_END_MS or more, the word that press started ends now, as End would,
   * but only while it is still the word being sung: a press that ended the
   * line (Commit with "Last G: End") or anything tapped since leaves it alone.
   */
  const releaseKey = useCallback(() => {
    const press = pressed.current;
    pressed.current = null;
    if (!settings.holdEnds || !press || Date.now() - press.at < HOLD_END_MS) return;
    const row = projectRef.current?.lines[press.row];
    const word = row?.words[press.unit];
    if (press.row !== cursorRef.current || !row || !word || word.start == null || word.end != null) return;
    const picked = focusRef.current;
    if (picked != null ? picked !== press.unit : openUnit(row) !== press.unit) return;
    tapEndKey();
  }, [projectRef, settings.holdEnds, tapEndKey]);

  /** Words stage on an instrumental break: tap when it starts, then move on. */
  const tapInstrumental = useCallback(() => {
    const current = projectRef.current;
    const cursor = cursorRef.current;
    if (!current?.lines[cursor]?.instrumental) return;
    tick();
    apply((p) => markLineStart(p, cursor, capture()));
    advanceWords();
  }, [advanceWords, apply, capture, projectRef]);

  /** Tap mode: start this line over from its first word, playing from just before it. */
  const restartTapLine = useCallback(() => {
    const current = projectRef.current;
    if (!current?.lines[cursor]) return;
    tappingRow.current = cursor;
    dropFocus();
    apply((p) => clearLineWords(p, cursor));
    seekSong(leadInPosition(current, cursor, RETRY_LEAD_IN_MS));
    playSong();
  }, [apply, dropFocus, cursor, projectRef]);

  // Slide mode: one pass per line. Letting go before the last word is lit
  // restarts the line from just before it, so the next try starts in time.
  const passStart = useRef<StudioProject | null>(null);
  const swipeBegin = useCallback(() => {
    passStart.current = projectRef.current;
    checkpoint();
    replace((p) => clearLineWords(p, cursor), { pass: true });
  }, [checkpoint, cursor, projectRef, replace]);
  const swipeEnter = useCallback((wordIndex: number, fromIndex: number) => {
    void selectionAsync().catch(() => {});
    replace((p) => swipeEnterWord(p, cursor, wordIndex, fromIndex, capture()), { pass: true });
  }, [capture, cursor, replace]);
  const swipeRetreatTo = useCallback((wordIndex: number) => {
    replace((p) => swipeRetreat(p, cursor, wordIndex), { pass: true });
  }, [cursor, replace]);
  const swipeComplete = useCallback((lastIndex: number) => {
    tick();
    replace((p) => swipeFinish(p, cursor, lastIndex, capture()).project, { pass: true });
  }, [capture, cursor, replace]);
  const swipeEnd = useCallback(({ completed, moved }: { completed: boolean; moved: boolean }) => {
    // The whole line is synced: save it, and lifting the finger moves to the next line.
    if (completed) { commit(); advanceWords(); return; }
    const before = passStart.current;
    revertToCheckpoint();
    if (moved && before) {
      seekSong(leadInPosition(before, cursor, RETRY_LEAD_IN_MS));
      playSong();
    }
  }, [advanceWords, commit, cursor, revertToCheckpoint]);

  // ---- Output ----
  const lyrics = useMemo(() => (project ? lyricsFromProject(project) : []), [project]);
  const windows = useMemo(() => (project ? rowWindows(project) : []), [project]);
  const stats = project ? progress(project) : null;

  /** Save to the vault; the player switches to it when Spotify plays this very song. Throws when nothing is synced yet. */
  const saveToVault = useCallback(async () => {
    const current = projectRef.current;
    if (!current) return;
    const output = lyricsFromProject(current);
    if (!output.length) throw new Error('Nothing to save yet: sync at least one line first.');
    const playing = usePlaybackStore.getState().currentTrack;
    const track = { id: current.trackId || `sync-studio:${current.title}:${current.artist}`.toLowerCase(), title: current.title || 'Untitled',
      artist: current.artist, album: current.album, durationMs: current.durationMs ?? 0, spotifyTrackId: current.spotifyTrackId };
    await saveMobileVaultLyrics({ track, lyrics: output, originalSource: 'sync-studio' });
    // What is in the vault is now the version leaving can go back to.
    studio.markSaved();
    // Switch the player to this sync only if Spotify is playing this very song.
    if (playing && spotifyMatch.ok) void selectLyricsSourceForCurrentTrack('local-vault');
    setNotice(playing && spotifyMatch.ok ? 'Saved to your vault. KineSync now plays your sync for this song.' : 'Saved to your vault.');
  }, [projectRef, spotifyMatch.ok, studio]);

  /** Export the sync as TTML or LRC (save or share). Throws when nothing is synced yet. */
  const exportLyrics = useCallback(async (format: LyricsFileFormat) => {
    const current = projectRef.current;
    if (!current) return;
    await exportLyricsFile({ lyrics: lyricsFromProject(current), title: current.title, artist: current.artist, album: current.album,
      durationMs: current.durationMs, spotifyTrackId: current.spotifyTrackId, preserveOriginal: false }, format);
  }, [projectRef]);
  const exportTtml = useCallback(() => exportLyrics({ kind: 'ttml' }), [exportLyrics]);

  return {
    studio, project, projectRef, apply, settings,
    stage, setStage, cursor, cursorRef, moveCursor, focus, pickUnit, dropFocus, mode, setMode,
    notice, setNotice, clip, position, isPlaying, local, spotifyMatch, match,
    openProject, openPreview, backToEdit, goTo, advanceWords,
    tapLineStart, tapPause, copyLine, cutLine, pasteLine,
    tapStartKey, tapCommitKey, tapEndKey, releaseKey, tapInstrumental, restartTapLine,
    swipeBegin, swipeEnter, swipeRetreatTo, swipeComplete, swipeEnd,
    lyrics, windows, stats, saveToVault, exportLyrics, exportTtml,
  };
}

export type StudioSession = ReturnType<typeof useStudioSession>;
