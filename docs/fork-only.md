# Changes kept to this fork

These changes are for this personal build only. Leave them out of every pull
request to Kineticron/KineSync, including when a branch is built from files
of this one.

No changes are fork-only at the moment. Spicy's Spotify and Apple Music
copies used to be listed here, and upstream now uses them too (its Auto picker
weighs Spicy's Apple Music copies against lrc.red).

## Self-contained, decide before any pull request

These may stay in this fork. Each is self-contained so it can be left out.

- **Local build shortcuts** (`build.cmd`, `build-and-send-to-phone.cmd`,
  `send-to-phone.cmd` in the repository root, and the copy to Downloads in
  `scripts/build-android-dev.ps1`): see `docs/local-android-build.md`.
- **Bilingual songs display setting** (Original, Mixed, Romanized), on the
  phone and the Android Auto screen (`publishLyrics` in
  `ExpoLyrics/lib/android-auto.ts`): `ExpoLyrics/lib/script-display/`, one `useScriptDisplay` call in
  `ExpoLyrics/components/lyrics/lyrics-packet-transition.tsx`, the "Bilingual
  songs" section in `ExpoLyrics/components/lyrics/settings-menu.tsx`, and
  `ExpoLyrics/scripts/check-script-display.mjs`. See
  `ExpoLyrics/docs/bilingual-songs.md`.
- **Sync Studio "Hindi / English script"**: `ExpoLyrics/lib/sync-studio/script-convert.ts`,
  the `ScriptModal` and its line-menu entry in
  `ExpoLyrics/components/sync-studio/sync-studio-screen.tsx`, and its checks in
  `ExpoLyrics/scripts/check-sync-studio.mjs`.
- Both use `ExpoLyrics/lib/hindi-script.ts`. Leave it out when leaving out both.
- **Wide landscape layout** (the song, previous, play and next along the top,
  the other buttons at the top right fading out while the screen is not
  touched, and the lyrics left aligned across the whole width):
  `ExpoLyrics/lib/landscape-wide.ts`,
  `ExpoLyrics/components/lyrics/landscape-wide-bar.tsx`, the "Wide lyrics"
  button in `ExpoLyrics/components/lyrics/horizontal-player-panel.tsx`, its
  branch in `ExpoLyrics/app/(tabs)/index.tsx`, the `hideTimeline` option in
  `ExpoLyrics/components/lyrics/playback-controls.tsx`, the portrait layout
  in `ExpoLyrics/components/lyrics/rust/rust-lyrics-view.tsx` and
  `ExpoLyrics/scripts/check-landscape-wide.mjs`.

## Sync Studio: phone and desktop as separate pull requests

The desktop Sync Studio is built on the phone's, so they go upstream as two
pull requests, phone first. Each lives in its own commits on this branch.

1. **Phone: shared session controller** (commit "Sync Studio: move the session
   rules into a shared controller"). ExpoLyrics only, no behaviour change:
   `lib/sync-studio/history.ts`, `session.ts`, `settings.ts`, the hooks in
   `components/sync-studio/` slimmed down to drive them, `lib/sync-studio/storage.ts`,
   `scripts/check-sync-studio-session.mjs`,
   `scripts/sync-studio-session-scenarios.mjs`, `scripts/check-sync-studio.mjs`
   and `docs/sync-studio.md`. It stands on its own.
2. **Desktop: Sync Studio window** (commit "Desktop Bridge: Sync Studio in its
   own window"). Needs pull request 1. Everything under `DesktopBridge/` it
   adds or changes, plus `ExpoLyrics/scripts/build-desktop-sync-studio.mjs`,
   `ExpoLyrics/scripts/desktop-sync-studio-entry.ts`,
   `docs/desktop-sync-studio.md`, its line in `docs/README.md` and the two
   exclusions in `.github/workflows/eas-update.yml`. It does not touch the
   phone app.

To build either from this branch, cherry-pick its commit(s) onto a branch
from upstream's main, in that order.

## Android Auto car screen

Fork-only, for sideloaded use: it registers as a navigation-category car app
so it may draw the lyrics, which Google Play would not accept for a lyrics
app. Leave it out of pull requests to Kineticron/KineSync:
`ExpoLyrics/modules/kinesync-android-auto/`, `ExpoLyrics/lib/android-auto.ts`,
`ExpoLyrics/lib/android-auto-snapshot.ts`, `ExpoLyrics/scripts/check-android-auto.mjs`,
`ExpoLyrics/docs/android-auto.md`, their hooks in `ExpoLyrics/app/(tabs)/index.tsx`,
`ExpoLyrics/providers/bridge-provider.tsx` and
`ExpoLyrics/components/lyrics/spotify-native-detector.tsx`, the
`test:android-auto` script, the car's Rust lines (`RustSurfaceRenderer.kt` in
`ExpoLyrics/modules/kinesync-rust-lyrics/android/`, and `RustOwner`'s worker
and font loader made `internal` for it, and the Rust engine's `compact` setting in `native/lyrics-renderer/src/typography.rs` and `scene.rs`, with `tall_range_scroll` for lines taller than the car screen and its test in `appearance_tests.rs`), and the unit-test task in
`.github/workflows/android-development-build.yml`.

## Agent handoff

`docs/agent-handoff.md`, `GEMINI.md`, `.agent/rules/fork-handoff.md` and the
first line of `AGENTS.md` tell coding agents how this fork works. Leave them
out of pull requests.

## Local Android build

`scripts/build-android-dev.ps1`, `scripts/build-android-dev.cmd` and
`docs/local-android-build.md` build the dev APK on a Windows PC without GitHub
Actions minutes. `scripts/android-auto-dhu.cmd` opens Android Auto's Desktop Head Unit on
the PC. `scripts/publish-update.ps1` and `.cmd` publish an Expo update from the PC. Fork-only tooling, leave out of pull requests.

## Merged with upstream's Rust renderer (v1.3.0)

Upstream draws the app's lyrics only with Rust now and removed the WebView
renderers. This fork follows it, with these differences to keep in mind on the
next merge:

- The Desktop Bridge lyrics view is still built from the WebView renderer
  pages. Their sources live in `ExpoLyrics/scripts/desktop-lyrics-view/` (the
  pages and their prebuilt bundles), outside the app, and
  `ExpoLyrics/scripts/build-desktop-lyrics-view.mjs` builds the view from
  them.
- The floating lyrics card and Sync Studio still use the native React Native
  renderer (`components/lyrics/native/`). It is upstream's version plus two
  props for Sync Studio, `overrideLyrics` and `clockAnchor`.
- Following the Spotify app: `lib/spotify-app.ts` sets a playback route
  override in upstream's `lib/optimistic-playback.ts`, and
  `SpotifyAppTracker` is the player's playback source (its ref), so the
  player's own handlers stay as upstream has them.
- Rust lyrics drag on Android: the drag and its release fling go from JS
  (`components/lyrics/rust/rust-lyrics-view.tsx`) to the native view, which
  no longer scrolls from its own touch stream
  (`KineSyncRustLyricsView.kt`). The native view did not get the moves on a
  phone, so the lyrics never scrolled. Drop this if upstream fixes it.
- Pinch zoom on the Rust lyrics, a stand-in until upstream's own text
  settings: `ExpoLyrics/lib/lyrics-zoom.ts` (the saved size),
  `ExpoLyrics/components/lyrics/lyrics-pinch-zoom.tsx` (around each lyrics
  placement in `app/(tabs)/index.tsx`), and one line in
  `components/lyrics/rust/rust-lyrics-view.tsx` that multiplies the font scale.
  Remove all three once upstream ships its settings.
- Modals: every Modal needs a gesture-handler root inside for the app's
  buttons to work (`components/ui/gesture-modal.tsx`, checked by
  `scripts/check-modal-touch.mjs`).
- Display settings for every renderer: `ExpoLyrics/lib/display-lyrics.ts`
  (bilingual text, then held lrc.red lines) is used by the Rust view (one
  hook in `components/lyrics/rust/rust-lyrics-view.tsx`) and the old one
  (`lyrics-packet-transition.tsx`). The car holds lrc.red lines too
  (`lib/android-auto.ts`). Before an instrumental break an lrc.red line
  stays lit 2 seconds after its last word.
- Playback timing in Settings is shown in every mode, not only with the
  Desktop Bridge, and is saved between launches. A change moves the lyrics at
  once (`setPlaybackCompensationMs` in `ExpoLyrics/store/playback-store.ts`),
  because the phone's own Spotify sources send a new position only on play,
  pause or seek.
- A song can have its own lyrics timing (Settings, Playback timing, This song
  only), used instead of Playback Compensation whenever it plays, on the phone
  and the car. Songs are kept by artist and title (`ExpoLyrics/lib/song-timing.ts`),
  and setting or removing one moves the lyrics at once
  (`refreshAppliedCompensation` in `ExpoLyrics/store/playback-store.ts`).
- A few upstream checks were adapted to this fork's features (share screen,
  Android Auto, vault sync, the Chinese translation filter). Each change says
  why in a comment.
- Builds: `android-test-apk.yml`, `android-development-build.yml` and
  `scripts/build-android-dev.ps1` build the Rust renderer for arm64-v8a
  before Gradle, as upstream's `android-apk.yml` does.
- Automatic translation (`ExpoLyrics/docs/auto-translate.md`) and the
  Android Auto translate button.
- Join syllables less than, and Also join if a syllable is under
  (`ExpoLyrics/docs/join-syllables.md`), in Settings, Advanced, which now
  shows in every mode.
- Translation lighting (`ExpoLyrics/docs/translation-lighting.md`), with the
  Rust renderer's `translation_line` setting.
- Sync Studio's "Join short syllables", with "Keep English compound words
  split" and its SCOWL word list (`ExpoLyrics/lib/sync-studio/compound-words-data.ts`).
- The desktop lyrics view's Options menu (`DesktopBridge/src/lyrics-view/lyrics-view.js`,
  `docs/desktop-lyrics-view.md`), the `settings:translation` bridge packet that
  carries the phone's translation language, and "Join short syllables" in the
  desktop Sync Studio (`DesktopBridge/src/sync-studio/advanced-panel.js`).
