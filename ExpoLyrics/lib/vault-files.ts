import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File } from 'expo-file-system';

import { buildDefaultTtmlFilename, lyricsToTtml } from '@/lib/lyrics-ttml-export';
import { extractTtmlMetadata, parseTtmlToLyrics } from '@/lib/lyrics-ttml-import';
import { assertLyricsExportAllowed } from '@/lib/lyrics-policy';
import { readVaultEntries, saveMobileVaultLyrics } from '@/lib/mobile-lyrics-vault';

/**
 * TTML files in and out of the vault in bulk: every song written as a .ttml
 * into a folder you pick, several files imported at once, and a lyrics folder
 * KineSync checks for new TTMLs.
 */
/** A message about the user's own file, safe to show as it is (other errors are not). */
export class VaultInputError extends Error {}

export const MAX_TTML_BYTES = 2 * 1024 * 1024;
// Written as plain data so Android keeps the ".ttml" name as it is (a known
// XML type can make some folders add ".xml").
export const TTML_FILE_MIME = 'application/octet-stream';
const FOLDER_KEY = 'kinesync_lyrics_folder_v1';
const UNKNOWN_ARTIST = 'Unknown artist';

export type TtmlDocument = {
  parsed: ReturnType<typeof parseTtmlToLyrics>;
  metadata: ReturnType<typeof extractTtmlMetadata>;
};

/** Read and check one TTML file. Android often renames downloads, so the contents decide, not the name. */
export async function readTtmlDocument(uri: string, name: string): Promise<TtmlDocument> {
  if (name && /\.(?:jpe?g|png|gif|webp|heic|mp3|m4a|flac|wav|ogg|mp4|mov|pdf|zip|apk)$/i.test(name)) throw new VaultInputError('Choose a .ttml lyrics file.');
  if (!/^(file|content):\/\//i.test(uri)) throw new VaultInputError('Share a local .ttml file.');
  const file = new File(uri);
  if (file.size > MAX_TTML_BYTES) throw new VaultInputError('This file is too large (maximum 2 MB).');
  const content = await file.text();
  if (content.length > MAX_TTML_BYTES || !/<(?:\w+:)?tt[\s>]/i.test(content)) throw new VaultInputError('This is not a valid TTML document.');
  const parsed = parseTtmlToLyrics(content);
  if (!parsed.lyrics.length) throw new VaultInputError('This file contains no readable lyrics.');
  return { parsed, metadata: extractTtmlMetadata(content) };
}

export const titleFromFileName = (name: string) => name.replace(/(?:\.ttml)?(?:\.(?:xml|txt))?$/i, '').trim();

/** Save a read TTML to the vault. Without a title or artist inside, the file name and "Unknown artist" stand in. */
export async function saveTtmlDocument({ parsed, metadata }: TtmlDocument, fileName: string) {
  const title = metadata.title || titleFromFileName(fileName) || 'Untitled';
  const artist = metadata.artist || UNKNOWN_ARTIST;
  await saveMobileVaultLyrics({
    track: { id: `import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, title, artist, album: metadata.album, spotifyTrackId: metadata.spotifyTrackId, durationMs: parsed.durationMs },
    lyrics: parsed.lyrics, metadata: parsed.metadata, originalSource: 'ttml-import',
  });
  return { title, guessed: !metadata.title || !metadata.artist };
}

export type ImportSummary = { imported: number; guessed: string[]; failed: { name: string; reason: string }[] };

/** Import several TTML files one after another. One bad file never stops the rest. */
export async function importTtmlFiles(files: { uri: string; name: string }[], onProgress?: (done: number, total: number) => void): Promise<ImportSummary> {
  const summary: ImportSummary = { imported: 0, guessed: [], failed: [] };
  for (const [index, file] of files.entries()) {
    try {
      const saved = await saveTtmlDocument(await readTtmlDocument(file.uri, file.name), file.name);
      summary.imported += 1;
      if (saved.guessed) summary.guessed.push(saved.title);
    } catch (error) {
      summary.failed.push({ name: file.name, reason: error instanceof Error ? error.message : String(error) });
    }
    onProgress?.(index + 1, files.length);
  }
  return summary;
}

/** Unique file names within one export: a second "Song - Artist.ttml" becomes "Song - Artist (2).ttml". */
export function uniqueTtmlNames(names: string[]) {
  const used = new Map<string, number>();
  return names.map((name) => {
    const key = name.toLowerCase();
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    return count === 1 ? name : name.replace(/\.ttml$/i, ` (${count}).ttml`);
  });
}

export type ExportSummary = { written: number; restricted: number; failed: { name: string; reason: string }[]; folder: string };

/**
 * Write every exportable vault song as a .ttml into a folder the user picks.
 * A file of the same name already in the folder is replaced. Spicy Lyrics
 * community syncs are skipped, as their terms require.
 */
export async function exportVaultToFolder(onProgress?: (done: number, total: number) => void): Promise<ExportSummary | null> {
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch {
    return null; // Cancelled.
  }
  const entries = await readVaultEntries();
  const exportable = entries.filter((entry) => {
    try { assertLyricsExportAllowed(entry); return true; } catch { return false; }
  });
  const summary: ExportSummary = { written: 0, restricted: entries.length - exportable.length, failed: [], folder: folder.name };
  const existing = new Map<string, File>();
  for (const item of folder.list()) if (item instanceof File) existing.set(item.name.toLowerCase(), item);
  const names = uniqueTtmlNames(exportable.map((entry) => buildDefaultTtmlFilename(entry.track)));
  for (const [index, entry] of exportable.entries()) {
    const name = names[index];
    try {
      const file = existing.get(name.toLowerCase()) ?? folder.createFile(name, TTML_FILE_MIME);
      file.write(lyricsToTtml({ lyrics: entry.lyrics, ...entry.track, source: entry.originalSource, metadata: entry.metadata }));
      summary.written += 1;
    } catch (error) {
      summary.failed.push({ name, reason: error instanceof Error ? error.message : String(error) });
    }
    onProgress?.(index + 1, exportable.length);
    // Let the progress text update between files.
    if (index % 10 === 9) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return summary;
}

// ---- Lyrics folder ----

type FolderRecord = { uri: string; name: string; seen: Record<string, string> };

async function readFolderRecord(): Promise<FolderRecord | null> {
  try {
    const raw = await AsyncStorage.getItem(FOLDER_KEY);
    const record = raw ? JSON.parse(raw) : null;
    return record && typeof record.uri === 'string' ? { uri: record.uri, name: String(record.name || ''), seen: record.seen && typeof record.seen === 'object' ? record.seen : {} } : null;
  } catch {
    return null;
  }
}

const writeFolderRecord = (record: FolderRecord | null) =>
  (record ? AsyncStorage.setItem(FOLDER_KEY, JSON.stringify(record)) : AsyncStorage.removeItem(FOLDER_KEY)).catch(() => {});

/** The folder's name, or null when none is set. */
export async function getLyricsFolderName() {
  return (await readFolderRecord())?.name ?? null;
}

/** A file counts as new until this exact version of it was imported (a changed file imports again). */
export const fileVersion = (file: { size: number; lastModified: number | null }) => `${file.size}:${file.lastModified ?? 0}`;

export function newTtmlFiles(files: { uri: string; name: string; size: number; lastModified: number | null }[], seen: Record<string, string>) {
  return files.filter((file) => /\.(?:ttml|xml)$/i.test(file.name) && file.size > 0 && file.size <= MAX_TTML_BYTES && seen[file.uri] !== fileVersion(file));
}

let syncing: Promise<ImportSummary | null> | null = null;

/** Import the lyrics folder's new or changed TTMLs. Returns null when no folder is set. */
export function syncLyricsFolder(): Promise<ImportSummary | null> {
  syncing ??= (async () => {
    const record = await readFolderRecord();
    if (!record) return null;
    let files: File[];
    try {
      files = new Directory(record.uri).list().filter((item): item is File => item instanceof File);
    } catch {
      return { imported: 0, guessed: [], failed: [{ name: record.name, reason: 'KineSync can no longer open this folder. Choose it again.' }] };
    }
    const fresh = newTtmlFiles(files.map((file) => ({ uri: file.uri, name: file.name, size: file.size, lastModified: file.lastModified })), record.seen);
    if (!fresh.length) return { imported: 0, guessed: [], failed: [] };
    const summary = await importTtmlFiles(fresh);
    const seen = { ...record.seen };
    // Failed files are remembered too, so a broken file is not retried on every visit (a changed copy is).
    for (const file of fresh) seen[file.uri] = fileVersion(file);
    await writeFolderRecord({ ...record, seen });
    return summary;
  })().finally(() => { syncing = null; });
  return syncing;
}

/** Pick the lyrics folder and import what is in it. Returns null when cancelled. */
export async function chooseLyricsFolder() {
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch {
    return null;
  }
  await writeFolderRecord({ uri: folder.uri, name: folder.name, seen: {} });
  return { name: folder.name, summary: await syncLyricsFolder() };
}

export async function forgetLyricsFolder() {
  await writeFolderRecord(null);
}
