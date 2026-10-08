# Android Auto lyrics

The KineSync Android app also appears in Android Auto as a media app called
**KineSync**. It shows the lyrics KineSync is already displaying on the phone:
the current line (with its translation), the lines around it, and the track.
It does not play audio. Spotify (or the Desktop Bridge) keeps playing, and
KineSync's existing detection, lyric sources and timing drive the car display.

## How it works

```
Spotify browser / Desktop Bridge  ──►  usePlaybackStore (unchanged)
                                            │  lib/android-auto.ts
                                            ▼  JSON snapshots (track, anchor, lines)
                         modules/kinesync-android-auto (Kotlin)
                           CarLyricsState ── KineSyncLyricsBrowserService
                                                  │  MediaBrowserService + MediaSession
                                                  ▼
                                             Android Auto
```

- `lib/android-auto-snapshot.ts` flattens the store: the track, the playback
  position projected from KineSync's anchor, and each line's start/end, text
  (`getPrimaryLineText`, background vocals in parentheses) and translation
  (when translations are shown on the phone).
- `KineSyncLyricsBrowserService` advances the position natively between
  snapshots, picks the active line, and updates:
  - the now-playing card: title, artist, album art, and the current lyric
    line as its subtitle (`♪` during instrumental gaps);
  - the KineSync screen in Android Auto: the track, then the previous, current
    (`▶`) and next two lines. Tapping a line seeks there.
- Android Auto controls (play/pause, next, previous, seek) are routed through
  the same handlers as the phone's player controls.

Android Auto shows complete lines, not karaoke sweeps: its media UI only
updates text, and animated or scrolling text is not allowed while driving.
Unsynced lyrics are listed without a highlighted line.

## Background operation

Android Auto is normally used with KineSync in the background. Without extra
handling two things stop there:

1. Phone-only mode turned Spotify browser monitoring off whenever the app was
   not active. While Android Auto is connected, monitoring stays on and React
   Native asks the hidden player for a snapshot every second
   (`spotify-browser-fallback.tsx`).
2. React Native pauses JS timers in the background (`JavaTimerManager`) unless
   a headless JS task is running. KineSync's lyric fetch scheduling uses
   timers, so the native module holds a headless task
   (`KineSyncAndroidAutoKeepAlive`) open only while Android Auto is connected.

The Android Auto connection itself keeps the KineSync process alive: Android
Auto stays bound to the media service while it is displayed.

KineSync must have been opened on the phone at least once since it was last
closed, because its Spotify browser lives in the app UI. Otherwise Android Auto
shows "Open KineSync on your phone".

## Testing

Unit checks (no device needed):

```bash
npm run test:android-auto
```

`.github/workflows/android-test-apk.yml` also runs the Kotlin unit tests,
builds a release APK signed with a throwaway key, and checks that the merged
manifest exposes the Android Auto service.

On a phone:

1. Install the APK. A test-signed APK cannot update an installed release build;
   uninstall that first.
2. Open KineSync and finish setup (phone-only Spotify sign-in or Desktop Bridge).
3. In the Android Auto app on the phone: Settings → tap **Version** ten times →
   ⋮ → **Developer settings** → enable **Unknown sources**. Sideloaded media
   apps are hidden from Android Auto without this.
4. Connect to the car or the Desktop Head Unit, start a song in Spotify, then
   open **KineSync** from the Android Auto launcher.
