import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { StudioProject } from '@/lib/sync-studio/engine';
import { DEFAULT_SYNC_STUDIO_SETTINGS, flushSyncStudioDraft, loadSyncStudioDraft, loadSyncStudioSettings, saveSyncStudioDraft,
  saveSyncStudioSettings, type SyncStudioSettings } from '@/lib/sync-studio/storage';
import { usePlaybackStore } from '@/store/playback-store';

const MAX_HISTORY = 120;
type History = { project: StudioProject | null; past: StudioProject[]; future: StudioProject[] };

/**
 * Project state with undo/redo. `projectRef` always holds the latest project so
 * gesture handlers never act on a stale copy, and every change re-renders, so
 * the screen always shows the current timings.
 */
export function useSyncStudio() {
  const [history, setHistory] = useState<History>({ project: null, past: [], future: [] });
  const projectRef = useRef<StudioProject | null>(null);
  projectRef.current = history.project;
  const [settings, setSettings] = useState<SyncStudioSettings>(DEFAULT_SYNC_STUDIO_SETTINGS);
  const [draft, setDraft] = useState<StudioProject | null>(null);

  useEffect(() => {
    void loadSyncStudioSettings().then(setSettings);
    void loadSyncStudioDraft().then(setDraft);
    // Write any pending change when the app is backgrounded or the screen closes.
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') void flushSyncStudioDraft(); });
    return () => { subscription.remove(); void flushSyncStudioDraft(); };
  }, []);

  // Every edit is saved to the device as it happens. "Continue" opens this
  // latest copy, so leaving the editor by accident never loses work.
  useEffect(() => {
    if (!history.project) return;
    setDraft(history.project);
    void saveSyncStudioDraft(history.project);
  }, [history.project]);

  /** Apply an edit as one undo step. */
  const apply = useCallback((edit: (project: StudioProject) => StudioProject) => {
    const current = projectRef.current;
    if (!current) return current;
    const next = edit(current);
    if (next === current) return current;
    projectRef.current = next;
    setHistory((state) => ({ project: next, past: [...state.past, current].slice(-MAX_HISTORY), future: [] }));
    return next;
  }, []);

  /** Mark the start of a multi-step gesture (a swipe pass) so it undoes in one step. */
  const checkpoint = useCallback(() => {
    const current = projectRef.current;
    if (current) setHistory((state) => ({ ...state, past: [...state.past, current].slice(-MAX_HISTORY), future: [] }));
  }, []);

  /** Change the project without a new undo step (inside a swipe pass). */
  const replace = useCallback((edit: (project: StudioProject) => StudioProject) => {
    const current = projectRef.current;
    if (!current) return current;
    const next = edit(current);
    if (next === current) return current;
    projectRef.current = next;
    setHistory((state) => ({ ...state, project: next }));
    return next;
  }, []);

  /** Restore the project as it was at the last checkpoint (a cancelled swipe). */
  const revertToCheckpoint = useCallback(() => {
    setHistory((state) => {
      const previous = state.past.at(-1);
      if (!previous) return state;
      projectRef.current = previous;
      return { project: previous, past: state.past.slice(0, -1), future: state.future };
    });
  }, []);

  const open = useCallback((project: StudioProject) => {
    projectRef.current = project;
    setHistory({ project, past: [], future: [] });
    setDraft(project);
  }, []);

  const close = useCallback(() => {
    if (projectRef.current) { setDraft(projectRef.current); void saveSyncStudioDraft(projectRef.current); void flushSyncStudioDraft(); }
    projectRef.current = null;
    setHistory({ project: null, past: [], future: [] });
  }, []);

  const discardDraft = useCallback(() => { setDraft(null); void saveSyncStudioDraft(null); }, []);

  const undo = useCallback(() => setHistory((state) => {
    const previous = state.past.at(-1);
    if (!previous || !state.project) return state;
    projectRef.current = previous;
    return { project: previous, past: state.past.slice(0, -1), future: [state.project, ...state.future] };
  }), []);

  const redo = useCallback(() => setHistory((state) => {
    const [next, ...future] = state.future;
    if (!next || !state.project) return state;
    projectRef.current = next;
    return { project: next, past: [...state.past, state.project], future };
  }), []);

  const updateSettings = useCallback((patch: Partial<SyncStudioSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      void saveSyncStudioSettings(next);
      return next;
    });
  }, []);

  return { project: history.project, projectRef, canUndo: history.past.length > 0, canRedo: history.future.length > 0,
    apply, replace, checkpoint, revertToCheckpoint, open, close, undo, redo, draft, discardDraft, settings, updateSettings };
}

/** The song position and play state, refreshed ten times a second while the screen is open. */
export function useSongClock(positionOf: () => number, playingOf: () => boolean) {
  const [clock, setClock] = useState(() => ({ position: positionOf(), isPlaying: playingOf() }));
  const storePlaying = usePlaybackStore((state) => state.isPlaying);
  useEffect(() => {
    const read = () => setClock({ position: positionOf(), isPlaying: playingOf() });
    read();
    const timer = setInterval(read, 100);
    return () => clearInterval(timer);
  }, [playingOf, positionOf, storePlaying]);
  return clock;
}
