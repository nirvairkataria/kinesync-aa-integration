# Share lyrics

The share button sits with the player's bottom buttons (next to auto-scroll
and translate, and in the full-screen album view next to settings). It opens
the share screen on the line playing now.

- **Pick lines**: tap the first and the last line you want (four lines are
  picked to start). Translations are included when they are shown.
- **Picture**: a 1080×1920 PNG with the blurred cover, the cover, title and
  artist at the top, and the picked lines right under them, sized to fit.
- **Video** (Android): a silent 720×1280, 30 fps MP4 with the same layout.
  Every picked line stays on screen the whole time; each word fills as it is
  sung and finished lines stay half lit, so the highlight moves down the card
  (line-synced lyrics light a whole line at once). Up to 60 seconds.

Both go out through the Android share sheet.

## How the video is made

Every frame is drawn on its own at its exact song time
(`lib/share/share-timeline.ts` makes the motion a pure function of time) by
the same Skia code that draws the preview and the picture
(`components/share/share-card.ts`). Frames are read back as RGBA and passed
to `modules/kinesync-video-encoder`, which converts them to YUV and encodes
H.264 with Android's MediaCodec into an MP4 (MediaMuxer). Nothing is
recorded from the screen, so a slow phone takes longer but never drops or
stutters a frame. Making the video can be cancelled at any time.
