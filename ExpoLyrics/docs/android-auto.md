# Android Auto lyrics

KineSync can show the lyrics it is following on the phone on an Android Auto
car screen, word by word, animated like the phone's Spicy style: the song's
cover blurred behind everything, and the song's lines in a
column that glides up as the song goes. On the sung line each syllable fills
from dim to bright with a soft edge, growing, lifting and glowing as it is
sung, and a held syllable does it letter by letter. The other lines are
smaller and dimmer the further away they
are. When a line starts before the one
before it ends (overlapping voices), both are lit and animate, and the screen
stays on the earlier one until it ends, as on the phone. Background vocals (ad-libs) sit on a smaller line under theirs and light
up word by word too, as on the phone. Dots fill one after another through
instrumental breaks, then swell and
shrink away before the next line.

On the whole screen the cover, title and artist sit in the top row, left of
the buttons, with the cover about the size of the buttons. The lyrics use the
rest, starting just under the buttons. In split screen they are left out,
because the media card beside it shows them. The buttons are previous,
play/pause, next and translate. Translate works as the phone's translate
button: it fetches a translation, or shows and hides one already there. It
needs KineSync open on the phone. A car shows at most four buttons in that
row, so text size (four sizes, kept between drives) sits with the buttons on
the right side of the screen. Cars too old for those buttons go without it.

Swiping scrolls the lyrics, with every line clear and evenly lit to read.
Scrolling also picks the place in the song: when the lyrics have rested for
0.75 seconds after the last swipe (1.75 after a fling, which keeps moving for a moment), the song jumps to the
topmost line on screen and the lyrics follow it from there. Scrolled back to
where the song already is, nothing changes. Tapping a line
lights it up, and tapping it again within three seconds jumps the song to it.
Android Auto reports only finished taps, not how long a press lasts, so the
second tap stands in for a long press. It need not be quick: a fast double tap
can reach the app as a map zoom instead, which counts too. In split screen a
tap opens the full screen instead.

With Spotify on the phone, jumping uses Android's media controls, which need
KineSync's notification access (the same as following the Spotify app).
Without it a message asks for it, since media keys cannot seek. The playback
buttons use the media controls too when they can, and media keys otherwise.

Media keys work as a headset's buttons do, so they reach Spotify directly even
with KineSync in the background. With a connected Desktop Bridge the buttons
and jumps go through KineSync to the PC.

It does not play audio or navigate. Spotify (or the Desktop Bridge) keeps
playing, and KineSync's own detection, lyric sources and timing drive the car
screen.

## Why it is a "navigation" app

Android Auto only lets navigation apps draw their own screen. Media apps get
Android Auto's fixed layouts, which show plain text and cannot animate. So
KineSync registers its car screen as a navigation-category car app. Google
Play would not accept that for a lyrics app, so this is for sideloaded use
(the test APKs and development builds), with Android Auto's "Unknown sources"
on.

Opening it takes the screen area a map normally uses. How it gets along with
Google Maps navigating at the same time is still to be found out in a car.

## Setting it up

1. Install a KineSync build that has it (a development build or test APK from
   this branch).
2. Open KineSync on the phone and finish setup (Spotify or the Desktop Bridge).
3. In the Android Auto settings on the phone: tap **Version** ten times, open
   ⋮ → **Developer settings**, and turn on **Unknown sources**.
4. Connect to the car (or the Desktop Head Unit, below), play a song, and open
   **KineSync** (or **KineSync Dev**) from the Android Auto launcher.

To try it without a car, Google's Desktop Head Unit (DHU) runs Android Auto on
a computer with the phone connected over USB: in Android Auto's developer
settings choose **Start head unit server**, then run `desktop-head-unit` from
the Android SDK's `extras/google/auto` folder.

## How it works

```
Spotify / Desktop Bridge ─► usePlaybackStore ─► lib/android-auto.ts (JSON snapshots)
                                                        │
                                  modules/kinesync-android-auto (Kotlin)
                     CarLyricsState ─► KineSyncCarAppService ─► CarLyricsSurface
                                                                      │
                                                     CarLyricsRenderer (draws the car screen)
```

- `lib/android-auto-snapshot.ts` flattens the store: the track, the position
  projected from KineSync's timing anchor, and each line's text as the phone
  shows it, with every syllable's place in that text and its start and end.
  The cover art goes over on its own, only when it changes, because an inline
  image can be large.
- `KineSyncCarAppService` is the car app: a navigation template with the four
  buttons. The snapshot's `controls` says where playback buttons go.
- `CarLyricsSurface` takes the screen Android Auto gives it and runs the frames:
  every display frame while the song plays and the screen shows, one frame
  when something changes otherwise. The clock runs natively between snapshots.
- `CarLyricsRenderer` draws. `CarRustLyricsRenderer` draws the lyric lines
  with KineSync's Rust renderer, the phone's own, from the same track packet
  the phone prepares (`prepareRustTrack`, sent with the lyrics while a car is
  connected). Rust draws into a buffer the size of the list's place
  (`CarRustLyrics`), and that frame goes onto the car screen over the blurred
  cover and song row that `CanvasLyricsRenderer` draws, so no line ends up
  under Android Auto's buttons. Its calls run on the phone renderer's Rust
  thread (`RustSurfaceRenderer` in `kinesync-rust-lyrics`), never at the same
  time. When Rust cannot draw (Android before 10, a failure),
  `CanvasLyricsRenderer` draws the lines itself, in plain Android drawing with
  `SpicyMotion`, a port of the phone's Spicy word and dot motion.
- The car's Rust layout is its own: lines left aligned across the whole
  width and closer together (the engine's `compact` setting, which only the
  car sets), with bigger text than the phone's. After a Rust failure the
  canvas draws the lines for a few seconds, then Rust is tried again, and a
  split screen or full screen switch rebuilds Rust's buffer once the size
  has settled.
- Frames: motion is drawn for each frame's planned time on a steady grid,
  and the car shows the Rust frame finished during the previous frame (one
  frame behind, always), so frames come out evenly. Every 5 seconds of
  drawing the log has a line like `Car screen: 59.6 fps, 1 late, draw 4.2 ms
  (max 9 ms)` (`adb logcat -s KineSyncAndroidAuto`). Android Auto's video
  stream to the car can be slower than the frames drawn, often 30 a second.
- The background is the blurred cover, still. A message screen and a paused
  song draw no frames at all.
- Touch on Rust's lines: a swipe scrolls them, and resting 0.75 s after it jumps
  the song to the topmost line on screen (CarLyricsSurface). A fling near the
  playing line follows the song again instead. The first tap on a line shows
  how to jump there, and a second tap jumps.
- A line (with its ad-libs) taller than the car screen shows its top first
  and moves down a wrapped row at a time as it is sung, instead of showing its
  bottom with the top cut off (the Rust engine's compact layout,
  `tall_range_scroll`). The phone's layout is unchanged.

### In the background

Android Auto is usually used with the phone locked. While a car is connected:

- KineSync's native Spotify detector keeps running in the background (it
  stops there otherwise), and its samples are used.
- React Native would pause KineSync's JS timers in the background, so the
  module holds a headless JS task open until the car disconnects.
- With the phone's screen off, React Native's timers stop anyway, because they
  fire on the phone's display frames. So while a car is connected and the
  phone screen is off, each timer also gets a native backup on a plain
  Android Handler, and whichever fires first runs it
  (`lib/android-auto-timers.ts`). With the screen on no backups are made,
  and when it turns off the timers still waiting get theirs. The car screen's own
  frame loop runs on a timer too, not on the phone's display frames.

## Tests

- `npm run test:android-auto`: the snapshots, the manifest (navigation
  category, surface access) and the wiring.
- The Kotlin timing logic (`CarLyrics.kt`: the line being sung, breaks, how
  far into a line the singing is) has unit tests, run by the development
  build (`android-development-build.yml`).

### In a real car

A real car's Android Auto lists a car app only when its install looks like
it came from the Play Store, even with Unknown sources on (the Desktop Head
Unit does not check). Install KineSync with UnknownAuto for that
(`docs/local-android-build.md`, Installing for a real car).

When the car screen opens without the phone app running, it starts the
phone app (CarPhoneApp), which goes straight to the background, because the
lyrics, detection and playback come from there. Android only allows that
when KineSync may display over other apps (as the floating lyrics card
asks), and otherwise the car says to open KineSync on the phone.

While the car shows the lyrics, the phone shows a "Lyrics are on the car
screen" card instead of drawing them too, with "Show lyrics here" to bring
them back until the car disconnects. With the phone locked or KineSync in
the background, the phone draws nothing anyway.

When another app (Waze, say) takes the car screen, the car stops drawing and
the phone shows the lyrics by itself. The card comes back when KineSync is on
the car screen again. A switch to another app counts after 1.5 seconds, so a
quick look elsewhere does not make the phone flicker. The car screen reports
this from its lifecycle (`onStart` and `onStop` in `KineSyncCarAppService.kt`)
as the `onCarScreenChange` event.

### Split screen

Android Auto sends the same burst of drawing areas (the full screen's, then
the split-screen card's) both when going to split screen and when the card is
tapped to go full screen, and in the second case its own state stays on the
card's area for about ten seconds before it sends the full screen's. KineSync
always uses the latest area it sends, so after tapping the card the lyrics can
stay in the card's layout for those seconds, then fill the screen. It never
overrides Android Auto: a tap left of the card proves the screen is full, but
switching on that left Android Auto believing the card's area was in use, so
going back to split screen sent nothing and stayed full. Registering the
screen again does not help either (Android Auto repeats the card's area) and
crashes it during a touch.

### Logs

The car screen logs its surface size, drawing areas, screen focus and
buttons under the tag `KineSyncAndroidAuto`:
`adb logcat -s KineSyncAndroidAuto`.

