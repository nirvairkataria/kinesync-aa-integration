# Changes kept to this fork

These changes are for this personal build only. Leave them out of every pull
request to Kineticron/KineSync, including when a branch is built from files
of this one.

No changes are fork-only at the moment. Spicy's Spotify and Apple Music
copies used to be listed here, and upstream now uses them too (its Auto picker
weighs Spicy's Apple Music copies against lrc.red).

## Self-contained, decide before any pull request

These may stay in this fork. Each is self-contained so it can be left out.

- **Bilingual songs display setting** (Original, Mixed, Romanized):
  `ExpoLyrics/lib/script-display/`, one `useScriptDisplay` call in
  `ExpoLyrics/components/lyrics/lyrics-packet-transition.tsx`, the "Bilingual
  songs" section in `ExpoLyrics/components/lyrics/settings-menu.tsx`, and
  `ExpoLyrics/scripts/check-script-display.mjs`. See
  `ExpoLyrics/docs/bilingual-songs.md`.
- **Sync Studio "Hindi / English script"**: `ExpoLyrics/lib/sync-studio/script-convert.ts`,
  the `ScriptModal` and its line-menu entry in
  `ExpoLyrics/components/sync-studio/sync-studio-screen.tsx`, and its checks in
  `ExpoLyrics/scripts/check-sync-studio.mjs`.
- Both use `ExpoLyrics/lib/hindi-script.ts`. Leave it out when leaving out both.
