# Vault files

The Local vault screen can move TTML files in and out in bulk.

## Export one song as TTML or LRC

**Export** on a song (and **Export** in Sync Studio) asks for the format:

- **TTML** keeps everything: word and syllable timing, ad-libs, duets and
  translations. This is the file for KineSync and Spicy Lyrics.
- **LRC** is for other players. Choose **Syllable by syllable** or **Word by
  word** (Enhanced LRC, a `<mm:ss.xx>` tag before each syllable or word, and
  one after the last word for when the line ends), or **Lines only** (plain
  LRC, with an empty line where a line ends before a long gap). Syllables of
  one word stay joined, without spaces added.
- LRC has no smaller ad-lib layer, so ad-libs become their own lines in
  brackets at their own time, or can be left out. Translations, duets and
  word end times are not kept, and times are rounded to hundredths of a
  second. Keep the TTML as the master copy.

How it works: `lib/lyrics-lrc-export.ts` (`lyricsToLrc`, no UI),
`lib/lyrics-file-export.ts` (writes either format and saves or shares it) and
`components/lyrics/export-format-sheet.tsx` (the format choice). Checks:
`scripts/check-lrc-export.mjs`.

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

## Sync with the Desktop Bridge

Every time the phone connects to the Desktop Bridge, the two vaults sync both
ways. A few seconds after connecting, songs saved or changed on the phone
since the last sync go to the desktop, and songs saved or changed on the
desktop go to the phone. When both have the same song (same Spotify ID, or
the same title and artist), the copy saved later wins. Each copy keeps the
save time it had, so a song is never sent back and forth.

Deletions are not synced. A song deleted on one side stays on the other, and
it is not brought back to the side it was deleted from either: the phone
remembers which version of each song it last synced with that desktop, and
only copies a song again once it changes.

The Desktop Bridge catalog in the vault shows how the last sync went, with a
button to sync again. A song over 2 MB (rare) cannot be sent to the desktop
and is counted as too large. Older Desktop Bridges only send songs to the
phone, with **Transfer to Mobile**, until they are updated.

How it works: `lib/vault-sync.ts` (the plan in `planVaultSync`, the run in
`syncVaultWithDesktop`, started from `app/_layout.tsx`). The desktop lists
each song's save time in its catalog (`vault:list`, with `sync: 1`) and takes
songs from the phone with `vault:put` (`DesktopBridge/src/bridgeVault.js`).
Checks: `scripts/check-vault-sync.cjs` (run by `npm run test:vault`) and
`DesktopBridge/test/bridgeVault.test.js`.
