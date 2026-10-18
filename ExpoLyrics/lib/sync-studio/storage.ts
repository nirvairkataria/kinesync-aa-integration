import AsyncStorage from '@react-native-async-storage/async-storage';
import type { StudioProject } from '@/lib/sync-studio/engine';

const DRAFT_KEY = 'kinesync_sync_studio_draft_v1';
const SETTINGS_KEY = 'kinesync_sync_studio_settings_v1';

export type SyncStudioSettings = {
  /** Subtracted from every tap: your reaction time plus the player's delay. */
  tapOffsetMs: number;
  /** How far before a line playback starts when you tap that line (0–2 s). */
  leadInMs: number;
  wordMethod: 'tap' | 'swipe';
  /** Rewind and play the next line automatically after finishing one. */
  autoRewind: boolean;
};
export const DEFAULT_SYNC_STUDIO_SETTINGS: SyncStudioSettings = { tapOffsetMs: 0, leadInMs: 1000, wordMethod: 'tap', autoRewind: true };

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** One draft is kept so closing the app never loses a sync in progress. */
export async function loadSyncStudioDraft() {
  const draft = await readJson<StudioProject>(DRAFT_KEY);
  return draft?.version === 1 && Array.isArray(draft.lines) && draft.lines.length ? draft : null;
}
// Writes are coalesced (a slide changes the project many times a second) but
// the latest version always lands within DRAFT_WRITE_MS, or at once on flush.
const DRAFT_WRITE_MS = 250;
let pendingDraft: StudioProject | null | undefined;
let draftTimer: ReturnType<typeof setTimeout> | null = null;

export function flushSyncStudioDraft() {
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = null;
  if (pendingDraft === undefined) return Promise.resolve();
  const project = pendingDraft;
  pendingDraft = undefined;
  return (project ? AsyncStorage.setItem(DRAFT_KEY, JSON.stringify(project)) : AsyncStorage.removeItem(DRAFT_KEY)).catch(() => {});
}

export function saveSyncStudioDraft(project: StudioProject | null) {
  pendingDraft = project;
  if (!project) return flushSyncStudioDraft();
  if (!draftTimer) draftTimer = setTimeout(() => { void flushSyncStudioDraft(); }, DRAFT_WRITE_MS);
  return Promise.resolve();
}

export async function loadSyncStudioSettings(): Promise<SyncStudioSettings> {
  const settings = { ...DEFAULT_SYNC_STUDIO_SETTINGS, ...(await readJson<Partial<SyncStudioSettings>>(SETTINGS_KEY)) };
  // The lead-in slider runs 0–2 s in 0.25 s steps.
  settings.leadInMs = Math.min(2000, Math.max(0, Math.round(Number(settings.leadInMs) / 250) * 250 || 0));
  return settings;
}
export function saveSyncStudioSettings(settings: SyncStudioSettings) {
  return AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)).catch(() => {});
}
