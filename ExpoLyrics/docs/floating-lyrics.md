# Floating lyrics (Android)

Live lyrics over other apps, in KineSync's own renderer. Turn it on in Settings under Floating lyrics. It is off by default.

## Using it

- Leave KineSync and a round KineSync bubble appears at the side of the screen.
- Tap the bubble to open the lyrics card: the song's lyrics in the Spicy or AMLL style picked in KineSync, on the same moving blur of the album art as the player. Tap a line to jump to it.
- Drag the card by its top bar to move it. Hold the top bar and pinch with a second finger to make the card taller or shorter. KineSync remembers the height.
- The button at the left of the top bar shows previous, play/pause and next along the bottom of the card. It stays on or off until you change it.
- A− and A+ next to it make the card's lyrics smaller or larger. KineSync remembers the size.
- The other card buttons open KineSync (↗), tuck the card back into the bubble (the line button) or close floating lyrics (✕).
- Drag the bubble anywhere. Let go and it snaps to the nearest side. Drag it onto the ✕ at the bottom to close it until you next open KineSync.
- Nothing floats while KineSync itself is on screen.

The first time, Android asks you to allow "Display over other apps" for KineSync. While floating lyrics are on, Android shows a quiet "Floating lyrics are on" notification, because the window lives in a foreground service.

The Spotify app source (notification access) works best with it, since it keeps reporting Spotify's position while Spotify is in front.

## Turning it off

Switch Floating lyrics off in Settings. The service, its notification and every window stop at once, and nothing runs in the background. The permission can also be withdrawn in Android's settings at any time.

## Battery and performance

- The bubble is a plain image. It draws nothing while it sits still.
- Only the open card renders lyrics. Its React Native surface is created when the card opens and stopped when it closes or tucks away.
- React Native pauses its frame loop, timers and animations when KineSync goes to the background. The service resumes React Native for exactly as long as the card is open with KineSync in the background, and pauses it again afterwards.
- While the card is open, the player screen behind it rests as if out of focus: its own lyrics, artwork background and animated artwork stop.
- The card's artwork blur moves only while the song plays and rests while it is paused.
- Pinch zoom is off in the card.

## Limitations

- Android only. iPhones do not allow drawing over other apps.
- Some phones (for example Xiaomi and some Samsung models) need battery optimisation turned off for KineSync, or they close background windows.
- If Android closes KineSync's screen to free memory while the card is open, the lyrics stop updating until KineSync is opened again.

Code: `modules/kinesync-floating-lyrics` (service, windows and permission), `lib/floating-lyrics.ts` (setting and state) and `components/floating-lyrics/floating-lyrics-root.tsx` (the card). Checks: `node scripts/check-floating-lyrics.mjs`.
