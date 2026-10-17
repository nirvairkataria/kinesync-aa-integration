import AsyncStorage from '@react-native-async-storage/async-storage';
import type { StudioProject } from '@/lib/sync-studio/engine';

const DRAFT_KEY = 'kinesync_sync_studio_draft_v1';
const SETTINGS_KEY = 'kinesync_sync_studio_settings_v1';

export type SyncStudioSettings = {
  /** Subtracted from every tap: your reaction time plus the player's delay. */
  tapOffsetMs: number;
  /** How far before a line playback rewinds when you move to it. */
  leadInMs: number;
  wordMethod: 'tap' | 'swipe';
  /** Rewind and play the next line automatically after finishing one. */
  autoRewind: boolean;
};
export const DEFAULT_SYNC_STUDIO_SETTINGS: SyncStudioSettings = { tapOffsetMs: 0, leadInMs: 2000, wordMethod: 'tap', autoRewind: true };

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
export function saveSyncStudioDraft(project: StudioProject | null) {
  return (project ? AsyncStorage.setItem(DRAFT_KEY, JSON.stringify(project)) : AsyncStorage.removeItem(DRAFT_KEY)).catch(() => {});
}

export async function loadSyncStudioSettings(): Promise<SyncStudioSettings> {
  return { ...DEFAULT_SYNC_STUDIO_SETTINGS, ...(await readJson<Partial<SyncStudioSettings>>(SETTINGS_KEY)) };
}
export function saveSyncStudioSettings(settings: SyncStudioSettings) {
  return AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)).catch(() => {});
}
