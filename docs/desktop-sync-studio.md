# Desktop Sync Studio

[← Documentation](README.md) · [Desktop Bridge](../DesktopBridge/README.md) · [Sync Studio on the phone](../ExpoLyrics/docs/sync-studio.md)

The Desktop Bridge has the phone app's Sync Studio in its own window. Open
**Sync Studio** in the bridge's sidebar. It times lyrics the same way the
phone does, because it runs the phone's own code. Only the window and the
keys are the desktop's.

## Starting

- **Now playing**: sync the lyrics loaded for the song playing in Spotify. Their
  text is kept, and lines that already have timing show it.
- **Paste lyrics**: one lyric line per line. A whole line in brackets becomes
  an ad-lib. The title and artist default to the song playing.
- **Continue**: your last five songs in progress. Every change is saved as you
  make it, so closing the window loses nothing.

## Syncing

The song is Spotify through the bridge, or an audio file (**Audio file…**),
which is exact and can be slowed down to 0.5×.

**Lines** gives each line its start: press **F** (or Space) when a line starts,
and **H** where the singing pauses. **Words** times each word or syllable:

| Key | |
| --- | --- |
| **F** Start | Starts the underlined word (and ends the one being sung) |
| **G** Commit | The same, and on a line's last word it carries straight into the next line |
| **H** End | Ends the word being sung, leaving a gap. On the last word it finishes the line |
| **R** | Syncs the line again from its first word, playing from the Lead-in before it |
| **E**, **S** | Edit the highlighted line, split its syllables |
| **↑ ↓** | Previous and next line |
| **K** | Play or pause |
| **← →** | Back or forward 2 s (5 s with Shift) |
| **P**, Esc | Preview, and back to editing |
| **Ctrl+Z**, **Ctrl+Shift+Z** | Undo, redo |
| **Ctrl+C / X / V** | Lines stage: copy, cut and paste a line |

Click a line to play the song from just before it (the Lead-in). As the song
plays, the line being sung lights its words up in green, the word being sung
underlined, as on the phone.

Holding a key down counts as one press. Click a word in the pad to fix just
that word (it turns gold), and click it again to let go. The three keys on
screen work with the mouse too.

The chips above the song:

- **Last G: End / Carry**: what Commit does on a line's last word.
- **Hold: End / Off**: with End, holding F or G for 0.3 s or more ends that
  word when you let go. Quick taps are unchanged.
- **Rewind**: after a line, jump to just before the next one.
- **Tap offset**: taken off every tap, for your reaction time.
- **Lead-in**: how far before a line playback starts when you go to it.
- **Guess syllables** splits every word into syllables in the chosen language.

## Editing lines

Right-click a line (or click its ⋯, **Edit line**, or press **E** for the
highlighted line) for the phone's line menu:

- Move the line 50 ms earlier or later.
- **Edit text**, make it a duet line or an ad-lib (or back), and add a line,
  an ad-lib or an instrumental break below it.
- **Adjust timing** (Lines) or **Adjust words** (Words): each word's
  spelling, start and end. Nudge a time or type one (like 1:23.45) and press
  Enter. Linked, a new start or end moves the whole word. A spelling fix can
  go to every matching line, and **Hear it** plays just that stretch.
- **Split syllables** (or **Syllables**, or **S**): pick a word, click a
  letter or use ← → to place the cursor, then **Split here** (Enter). Guess
  the line or the whole song in the chosen language, or remove a word's
  splits.
- **Turn some words into an ad-lib**: click each word (bracketed words are
  picked already). They all move to one ad-lib below, even when they
  alternate with main words, timing kept. When the line appears elsewhere,
  you are asked whether to do the same words there too. Or turn every bracketed part of the song into ad-libs at once.
- **Apply timing to all similar lines** and, in Split syllables, **Split
  similar lines**: copy a line's word rhythm or its syllable splits to every
  line with exactly the same words, after showing how many change.
- **Mark several lines as duet** and **Select multiple lines** (copy timing
  from several lines): click lines in the list to pick them, Shift+click to
  pick every line from the last one picked. Esc cancels.
- Clear the fix mark, redo the line's words, or delete it.

Each change is one undo step.

## Preview

**Preview** plays your sync in the real lyrics player, in the Spicy or AMLL
style (the lyrics view's own, or the one picked in the preview). Click a line
in it to play from there. Under it are the phone's fixes: move the line being
sung, or its first word, by 50 ms (it plays again from just before it), mark
it to fix later, or move the whole song if everything feels early or late.
Lines with no timing yet are left out, and the preview says how many.

## Saving

**Save to vault** puts the sync in the desktop vault. If Spotify is playing that
song, the bridge switches its lyrics to your sync. Vault sync then brings it to
the phone when the phone connects. **Export** writes TTML (word by word, with
ad-libs) or LRC (word, syllable or line timing).

## How it is built

- `ExpoLyrics/lib/sync-studio/` holds the engine, the undo history
  (`history.ts`) and the session controller (`session.ts`). The phone and the
  bridge both drive that controller.
- `ExpoLyrics/scripts/build-desktop-sync-studio.mjs` bundles it into
  `DesktopBridge/src/sync-studio/sync-studio-shared.js`. Run it after changing
  anything in `lib/sync-studio` or `lib/lyrics-lrc-export.ts`. The bridge's
  tests fail while that copy is out of date.
- `DesktopBridge/src/sync-studio.html` and `src/sync-studio/sync-studio.js` are
  the window and its keys. `src/syncStudioWindow.js` opens it and writes
  exports, and `src/index.js` saves to the vault.
- `DesktopBridge/test/sync-studio.test.js` runs the phone's own tap scenarios
  (`ExpoLyrics/scripts/sync-studio-session-scenarios.mjs`) on the desktop
  bundle, so the two cannot drift apart.
