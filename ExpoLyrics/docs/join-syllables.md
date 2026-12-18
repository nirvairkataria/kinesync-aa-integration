# Join syllables less than

Settings, Advanced, has "Join syllables less than (ms)". It is off until a
number is entered and applied. 150 is a good start.

Auto-syllabled syncs (common on lrc.red) cut words into pieces that can last
only a few dozen milliseconds, too short to light up cleanly. With a threshold
set, inside each word the shortest piece under it joins its shorter neighbour
(the later one on a tie), again and again, until every piece is long enough or
the word is whole again. A joined piece starts where its first part started
and ends where its last part ended. Words never join each other: word ends are
read as the player reads them (spaces, the source's word flags, and Latin
letters meeting letter to letter).

It covers lead and background vocals, on the phone and in Android Auto.
Display only: the lyrics in the vault, Sync Studio and exports keep their
syllables.

## Files

- `lib/join-syllables/join.ts` joins the pieces.
- `lib/join-syllables/setting.ts` keeps the threshold.
- `lib/display-lyrics.ts` and `lib/android-auto.ts` apply it.
- `scripts/check-join-syllables.mjs` tests it, with translation lighting.
