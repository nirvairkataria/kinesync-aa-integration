import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { StudioProject } from '@/lib/sync-studio/engine';
import { DEFAULT_SYNC_STUDIO_SETTINGS, discardSyncStudioDraft, loadSyncStudioDrafts, loadSyncStudioSettings, saveSyncStudioDraft,
  saveSyncStudioSettings, withDraftId, type SyncStudioSettings } from '@/lib/sync-studio/storage';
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
  /** Songs in progress for "Continue", newest first (up to five). */
  const [drafts, setDrafts] = useState<StudioProject[]>([]);
  const remember = useCallback((project: StudioProject) => { void saveSyncStudioDraft(project).then(setDrafts); }, []);

  useEffect(() => {
    void loadSyncStudioSettings().then(setSettings);
    void loadSyncStudioDrafts().then(setDrafts);
    // Save when the app is backgrounded or the screen closes, even mid-slide.
    const save = () => { if (projectRef.current) void saveSyncStudioDraft(projectRef.current); };
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') save(); });
    return () => { subscription.remove(); save(); };
  }, []);

  // Each finished edit is saved to the device. Changes inside a slide pass are
  // `transient` and saved once the finger lifts (`commit`), so sliding never
  // writes to storage. "Continue" opens this latest copy.
  const transient = useRef(false);
  useEffect(() => {
    if (!history.project || transient.current) return;
    remember(history.project);
  }, [history.project, remember]);

  /** Save now: the end of a slide pass. */
  const commit = useCallback(() => {
    transient.current = false;
    if (!projectRef.current) return;
    remember(projectRef.current);
  }, [remember]);

  /** Apply an edit as one undo step. */
  const apply = useCallback((edit: (project: StudioProject) => StudioProject) => {
    const current = projectRef.current;
    if (!current) return current;
    const next = edit(current);
    if (next === current) return current;
    projectRef.current = next;
    transient.current = false;
    setHistory((state) => ({ project: next, past: [...state.past, current].slice(-MAX_HISTORY), future: [] }));
    return next;
  }, []);

  /** Mark the start of a multi-step gesture (a swipe pass) so it undoes in one step. */
  const checkpoint = useCallback(() => {
    const current = projectRef.current;
    if (current) setHistory((state) => ({ ...state, past: [...state.past, current].slice(-MAX_HISTORY), future: [] }));
  }, []);

  /** Change the project without a new undo step. `pass`: inside a slide pass, saved later by `commit`. */
  const replace = useCallback((edit: (project: StudioProject) => StudioProject, { pass = false }: { pass?: boolean } = {}) => {
    const current = projectRef.current;
    if (!current) return current;
    const next = edit(current);
    if (next === current) return current;
    projectRef.current = next;
    transient.current = pass;
    setHistory((state) => ({ ...state, project: next }));
    return next;
  }, []);

  /** Restore the project as it was at the last checkpoint (a cancelled swipe). */
  const revertToCheckpoint = useCallback(() => {
    setHistory((state) => {
      const previous = state.past.at(-1);
      if (!previous) return state;
      projectRef.current = previous;
      transient.current = false;
      return { project: previous, past: state.past.slice(0, -1), future: state.future };
    });
  }, []);

  const open = useCallback((opened: StudioProject) => {
    // Each project keeps its draft id, so its edits update one "Continue" entry.
    const project = withDraftId(opened);
    projectRef.current = project;
    transient.current = false;
    setHistory({ project, past: [], future: [] });
  }, []);

  const close = useCallback(() => {
    if (projectRef.current) remember(projectRef.current);
    projectRef.current = null;
    setHistory({ project: null, past: [], future: [] });
  }, [remember]);

  const discardDraft = useCallback((id: string) => { void discardSyncStudioDraft(id).then(setDrafts); }, []);

  const undo = useCallback(() => setHistory((state) => {
    const previous = state.past.at(-1);
    if (!previous || !state.project) return state;
    projectRef.current = previous;
    transient.current = false;
    return { project: previous, past: state.past.slice(0, -1), future: [state.project, ...state.future] };
  }), []);

  const redo = useCallback(() => setHistory((state) => {
    const [next, ...future] = state.future;
    if (!next || !state.project) return state;
    projectRef.current = next;
    transient.current = false;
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
    apply, replace, commit, checkpoint, revertToCheckpoint, open, close, undo, redo, drafts, discardDraft, settings, updateSettings };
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
