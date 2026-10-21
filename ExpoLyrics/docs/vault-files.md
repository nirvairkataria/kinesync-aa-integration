# Vault files

The Local vault screen can move TTML files in and out in bulk.

## Export all

"Export all as TTML files" asks for a folder (for example Download/Lyrics) and writes every song in the vault into it as `Song - Artist.ttml`. It saves files directly, without the share sheet.

- A file of the same name already in the folder is replaced, so exporting again updates a backup instead of duplicating it.
- Two songs with the same name and artist get numbered names, `Song - Artist (2).ttml`.
- Spicy Lyrics community syncs are skipped, because Spicy's terms do not allow exporting them. The message says how many were skipped.

## Import several files

"Import TTML files" lets you pick more than one file. One file still asks for a song name and artist when the TTML has none. With several files, each one is imported straight away. A file with no song name or artist inside uses its file name and "Unknown artist", and you can fix it with Edit. A file that is not TTML is skipped and named in the message, and the rest still import.

## Lyrics folder

"Choose a lyrics folder" remembers a folder and imports the TTML files in it. Every time you open the vault, KineSync imports any new or changed `.ttml` (or `.xml`) files you put there, for example copied from a computer or saved by another app. Each version of a file is imported once, so a file that failed is retried only after it changes. Songs already in the vault are replaced by a newer import of the same song. "Stop using this folder" forgets it and keeps the songs already imported.

Android keeps KineSync's access to the folder after a restart. If the folder is moved or the access is removed in Android's settings, the vault says so and the folder can be chosen again.

Code: `lib/vault-files.ts` and `app/(tabs)/vault.tsx`. Checks: `node scripts/check-vault-files.mjs`.
