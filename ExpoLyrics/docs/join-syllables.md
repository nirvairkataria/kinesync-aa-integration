# Join syllables less than

Settings, Advanced, has "Join syllables less than (ms)". It is off until a
number is entered and applied. 300 is a good start.

Auto-syllabled syncs (common on lrc.red) cut words into pieces that can last
only a few dozen milliseconds, too short to light up cleanly. With a threshold
set, each word is judged as a whole, from its first syllable's start to its
last syllable's end:

1. A word sung in less than the threshold is whole again, one piece.
2. A longer word keeps the syllables it was split into, short ones included,
   unless the second setting below joins it. Judging the whole word never
   leaves a cut in an odd place.

"Also join if a syllable is under (ms)", just below, is for longer words split
unevenly, such as dis·gus·ting with "dis" and "gus" at 60 ms each and "ting"
held for 440 ms. The word is too long for the first setting, but two of its
syllables flash by. With this set, only the syllables shorter than it join: a
short syllable joins its shorter neighbour in the word (the next one on a tie),
again until none is left that short. Short syllables so join each other first,
and long sung ones stay their own: dis·gus·ting at 100 becomes disgus·ting,
"ting" kept. It is off until a number is entered. 120 is a good start. A word
under the first setting still goes whole, and the button applies both.

"Ignore for this song" (under the setting, while a song plays) leaves a song
whose syllables are timed well as it is. Ignored songs are listed there, each
with a button to join it again. They are kept by artist and title
(`lib/join-syllables/ignored.ts`).

A whole word starts where its first part started and ends where its last
part ended. Words never join each other: word ends are read as the player
reads them (spaces, the source's word flags, and Latin letters meeting letter
to letter).

It covers lead and background vocals, on the phone and in Android Auto.
Display only: the lyrics in the vault, Sync Studio and exports keep their
syllables.

## In Sync Studio

Sync Studio's Advanced panel has the same rules as "Join short syllables"
("Words under" and "Or a syllable under"), for the selected lines or the whole
song. There it changes the project, so the joined syllables are saved and
exported, and Undo takes them back. It starts from the settings (300 for words
when none is set, and the syllable rule off). Words with an
unsynced syllable are left alone.

"Keep English compound words split" (on by default) keeps a split that falls
between two English words, such as some·thing, flat·line or heart·break, even
when the word is shorter than the threshold. Each side is judged on its own,
so a short some·th·ing becomes some·thing. A split counts when the letters before
it and after it (within the word) are both common English words: a SCOWL word
list (`lib/sync-studio/compound-words-data.ts`, built by
`scripts/build-compound-words.cjs`) for three letters or more, plus no, to,
in, up, my and by first and to, on and up last (no·thing, to·night, in·side,
in·to, up·on). A split after a hyphen always stays. It errs one way only:
some ordinary words are two English words too (car·pet, sea·son, but·ton), so
their split stays as well, while a compound of two common words is never
joined. Other scripts are never treated as compounds.

## Files

- `lib/join-syllables/join.ts` joins the pieces (`joinShortPieces` is shared
  with Sync Studio's `joinShortSyllablesIn` in `lib/sync-studio/advanced.ts`).
- `lib/join-syllables/setting.ts` keeps both thresholds.
- `lib/display-lyrics.ts` and `lib/android-auto.ts` apply it.
- `scripts/check-join-syllables.mjs` tests it, with translation lighting.
