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
- **A−** and **A+** change the text size.
- **Pin on top** keeps the bridge window above other windows.
- **Focus** hides the sidebar so the lyrics fill the window. On Windows it also hides the title strip, the menu button and the minimize, maximize and close buttons. Move the cursor to the top edge to bring them back. The window keeps its size. Press Esc or click Focus again to leave.
- The buttons, the progress bar and the playback controls fade out while the cursor is outside the window.
- After scrolling the lyrics by hand, **Back to the current line** follows the song again.

The style, text size, translation, pin and focus choices, and whether the lyrics were open, are remembered.

On Windows the bridge window uses an overlay title bar: the page draws a slim title strip next to the native window buttons, and the ☰ button there opens the app menu (File, Edit, View, Window).

## How it works

The view is one more bridge client next to the phone (`src/lyricsViewTransport.js`). It receives the same playback and lyrics packets and sends the same commands, so a source picked on the desktop also changes the phone, and the other way round.

The lyrics are drawn by the app's own web renderers. `ExpoLyrics/scripts/build-desktop-lyrics-view.mjs` copies the renderer pages (`src/lyrics-view/spicy-frame.html` and `amll-frame.html`) and the app's timing detection and line conversion (`lyrics-shared.js`) into the bridge. Run `npm run build:desktop-lyrics-view` in `ExpoLyrics` after changing a renderer. `npm test` there fails while the copies are out of date. The background (`src/lyrics-view/kawarp.js`) is the app's Kawarp shader in WebGL. Without WebGL it falls back to a still blur of the artwork.

The phone app draws its lyrics with its native renderer by default. The desktop uses the web renderers that the native one was modelled on, so the styles match but small details can differ. On Windows the text uses Segoe UI, since the app's SF Pro fonts are not shipped with the bridge.
