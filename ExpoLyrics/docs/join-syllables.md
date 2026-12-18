# Join syllables less than

Settings, Advanced, has "Join syllables less than (ms)". It is off until a
number is entered and applied. 150 is a good start.

Auto-syllabled syncs (common on lrc.red) cut words into pieces that can last
only a few dozen milliseconds, too short to light up cleanly. With a threshold
set, inside each word:

1. Syllables next to each other that are each under the threshold join into
   one. At 150, three syllables of 140 ms each become one piece of 420 ms.
2. A piece still under the threshold (a lone short syllable, or a short run
   that adds up to less) joins its shorter neighbour (the later one on a tie),
   until every piece is long enough or the word is whole again.

A joined piece starts where its first part started and ends where its last
part ended. Words never join each other: word ends are read as the player
reads them (spaces, the source's word flags, and Latin letters meeting letter
to letter).

It covers lead and background vocals, on the phone and in Android Auto.
Display only: the lyrics in the vault, Sync Studio and exports keep their
syllables.

## In Sync Studio

Sync Studio's Advanced panel has the same rule as "Join short syllables", for
the selected lines or the whole song. There it changes the project, so the
joined syllables are saved and exported, and Undo takes them back. It starts
from the threshold set in Settings (150 when none is set). Words with an
unsynced syllable are left alone.

## Files

- `lib/join-syllables/join.ts` joins the pieces (`joinShortPieces` is shared
  with Sync Studio's `joinShortSyllablesIn` in `lib/sync-studio/advanced.ts`).
- `lib/join-syllables/setting.ts` keeps the threshold.
- `lib/display-lyrics.ts` and `lib/android-auto.ts` apply it.
- `scripts/check-join-syllables.mjs` tests it, with translation lighting.
