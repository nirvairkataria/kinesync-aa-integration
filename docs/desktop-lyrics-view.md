# Desktop lyrics view

[← Documentation](README.md) · [Desktop Bridge](../DesktopBridge/README.md)

The Desktop Bridge can show the lyrics of the song playing in desktop Spotify, the way the phone app shows them. Open **Lyrics** at the top of the bridge's sidebar.

## What it shows

- A wide header with the album art, song title, artists and album.
- The lyrics in the app's Spicy or AMLL style, with word-by-word highlighting whenever any source has it. The lyrics come from the bridge's own lookup (lrc.red, Spicy Lyrics, Kugou, NetEase, QQ Music, Musixmatch, LRCLIB and the vault), so a song that Spicy only has line by line can still show word by word.
- The app's moving blur of the album art behind them. It moves only while the song plays.
- A progress bar with previous, play/pause and next along the bottom.

## Controls

- Click a lyric line to jump to it. Drag the progress bar to seek.
- **Source** picks a lyrics source for the song, like the source list in the app. Auto lets the bridge choose.
- **Spicy** and **AMLL** switch the lyrics style.
- **Translate** shows translations. When the lyrics have none yet it asks the bridge to translate them (English).
- **A−** and **A+** change the text size, from 0.8× to 2.6×, in both the Spicy and AMLL styles. The main window and the pop-out share one text size: changing it in one changes the other.
- **Options** (this fork) opens a small menu:
  - **Translate automatically**: Off, Hindi and Urdu songs, or songs not in English. As on the phone, a matching song is translated once, two seconds after its lyrics arrive, and translations are turned on.
  - **Translate into**: the phone's translation language (the phone tells the bridge when it connects and when the setting changes), or a language picked here. Translate and Translate automatically both use it.
  - **Translations light up with their line**: in the Spicy style each translation brightens with its line in a quarter of a second, instead of staying dim. The AMLL style already lights it with its line.
  - **Join syllables less than**: as in the app's Settings, a word sung in less than this is shown whole, so auto-split lrc.red words light up cleanly. Display only.
  - **Also join if a syllable is under**: as in the app's Settings, a syllable shorter than this joins a neighbour in its word, and longer ones stay (dis·gus·ting with two flashing syllables becomes disgus·ting). Display only.

  The main window and the pop-out share these options.
- **Pin on top** keeps the bridge window above other windows.
- **Focus** hides the sidebar so the lyrics fill the window. On Windows it also hides the title strip, the menu button and the minimize, maximize and close buttons. Move the cursor to the top edge to bring them back. The window keeps its size. Press Esc or click Focus again to leave.
- **Pop out** opens the lyrics in their own window, so the bridge window can show its other pages. See below.
- The buttons, the progress bar and the playback controls fade out while the cursor is outside the window.
- After scrolling the lyrics by hand, **Back to the current line** follows the song again.

The style, text size, translation, pin and focus choices, and whether the lyrics were open, are remembered.

## Pop-out window

**Pop out** moves the lyrics into a window of their own, with no frame, that can be made as small as 220 × 120. The header (drag it to move the window) is its own row above the lyrics, the same size as in the main window, and its buttons fade while the cursor is outside the window. The playback controls float over the bottom of the lyrics while the cursor is in the window. In a tiny window the header floats over the lyrics too. As the window gets smaller, the artwork, the song details, the style switch and the playback controls give way, down to the lyrics alone with **A−**, **A+** and close.

- The window has no frame, so it has its own **minimize**, **full screen** and **close** buttons at the top right. They fade with the other buttons while the cursor is outside the window. Esc also leaves full screen.
- **Back in window** closes it and shows the lyrics in the bridge window again. Close (✕) just closes it.
- While it is open, **Lyrics** in the sidebar brings it to the front, so the bridge window is free for its other pages.
- **Pin on top** pins the pop-out itself.
- It remembers its size and position, and its own style and translation choices (the text size is shared with the main window). If it was open when the bridge quit, it opens again next time.

The page is `src/lyrics-popout.html` with `src/lyrics-view/lyrics-popout.css`, running the same `lyrics-view.js`. The window is `src/lyricsPopout.js`. Both windows get the same lyrics and playback, and either can send commands.

On Windows the bridge window uses an overlay title bar: the page draws a slim title strip next to the native window buttons, and the ☰ button there opens the app menu (File, Edit, View, Window).

## How it works

The view is one more bridge client next to the phone (`src/lyricsViewTransport.js`). It receives the same playback and lyrics packets and sends the same commands, so a source picked on the desktop also changes the phone, and the other way round.

The lyrics are drawn by the app's own web renderers, in the app's own lyrics font (SF Pro Display, copied from `ExpoLyrics/assets/fonts` to `src/lyrics-view/fonts`), so they look as they do on the phone, interlude dots included. `ExpoLyrics/scripts/build-desktop-lyrics-view.mjs` copies the renderer pages (`src/lyrics-view/spicy-frame.html` and `amll-frame.html`) and the app's timing detection and line conversion (`lyrics-shared.js`) into the bridge. Run `npm run build:desktop-lyrics-view` in `ExpoLyrics` after changing a renderer. `npm test` there fails while the copies are out of date. The background (`src/lyrics-view/kawarp.js`) is the app's Kawarp shader in WebGL. Without WebGL it falls back to a still blur of the artwork.

The phone app draws its lyrics with its native renderer by default. The desktop uses the web renderers that the native one was modelled on, so the styles match but small details can differ. On Windows the text uses Segoe UI, since the app's SF Pro fonts are not shipped with the bridge.
