# Bilingual songs (Hindi and English)

Settings menu, "Bilingual songs (Hindi)": how songs with Hindi are shown,
whether the source writes the Hindi in Devanagari or in Latin letters
(Hinglish).

- **Original**: as the lyrics source gives them.
- **Mixed**: Hindi in Devanagari, English in English letters, whichever
  script the song is written in. In a Devanagari song, English words written
  in Devanagari are shown in English letters (बेबी तू मेरी जान shows as baby
  तू मेरी जान). In a Hinglish song, the Hindi words are shown in Devanagari
  (baby tu meri jaan shows as baby तू मेरी जान). Punjabi words are shown in
  Gurmukhi (ਤੈਨੂੰ, ਸੋਹਣੀ, ਕੁੜੀ), even when a song mixes Punjabi and Hindi
  lines: a word both languages share follows the language of its line, and
  Devanagari when in doubt.
- **Romanized**: everything in Latin letters, Hindi in the usual Hinglish
  spelling (दिल है shows as dil hai).

In every mode, proper nouns (names of people, places and brands, such as
Ranjha, Mumbai or Gucci) are written in Latin letters with a capital letter.

Only what is shown changes. The lyrics in memory, the vault, TTML exports,
sharing and Sync Studio keep the original text. Songs without Hindi are
never touched: a song in Latin letters counts as Hinglish only when at least
3 of its lines each hold two very common romanized Hindi or Punjabi words
(hai, mera, tujhe, nahi, kya, pyaar, mainu, vich, kehndi and the like, never
words that are also English, such as main, do or na), and either a quarter of
its lines do or 40% hold at least one (not counting short words other
languages share, such as tu, se and ne). The second rule catches songs of
short lines (Kare woh travel). English songs are not sent to Gemini.
Romanized leaves Hinglish songs as they are, since they already are.

Mixed also leaves a Devanagari song alone when it is already written that way
(तू मेरी baby है), so it is not sent to Gemini. Only its Hindi lines (lines
mostly in Devanagari) are looked at: whole English lines say nothing about how
the English inside the Hindi lines is written, so a song that spells its
English in Devanagari in the Hindi lines (बेबी, आई लव यू) next to full English
lines is still converted. It counts as already Mixed when its Hindi lines hold
at least 4 English words in English letters, in at least 2 lines, making up
at least 5% of those lines' words. Sung sounds (oh, yeah, na, hey) and
romanized Hindi words (dil, hai, yaar) are not counted. If the song has as many English-sounding
words still in Devanagari (with ॉ or ऑ, like कॉल or ऑन), it is converted
anyway, since then most of its English is in Devanagari. The numbers are
`ALREADY_MIXED` in `lib/hindi-script.ts`.

## How it works

Gemini (the Gemini API key in Settings, the same one used for translations)
tells English words from Hindi ones and respells them. The answer is checked
before it is used (`lib/hindi-script.ts`), word by word: a line must keep the
same number of words, a changed word must end up in the other script (or in Gurmukhi, for
Punjabi), a word may always be capitalized (a proper noun), very
common Hindi words (है, मैं, दिल) stay in Devanagari in a Devanagari song, and
very common English words (baby, love, you) stay in English letters in a
Hinglish one. A word that fails keeps its spelling and the rest of the line is
still used. Hinglish spellings that are also English words (me, to, the, is,
do, so, in, he) are treated as the Hindi words they are in a Hinglish line
(में, तो, थे, इस, दो, सो, इन, है). An English sentence in a Hinglish song
("I went to his house and he showed me") keeps those words English: a line in
Latin letters with at least 3 words, no common romanized Hindi word, and at
least half its words common English words never has them changed. Every
request carries the whole song in order, for context, and each line as a
sentence as well as its words. Gemini reads each whole line, and the lines
around it, before deciding a word, since one spelling can stand for different
words (gande can be गंदे or गांडे). English words that sound alike are written
the same way in Devanagari, so it is told how to choose: एंड is "and" far more
often than "end" ("and then", not "end then"), and likewise then or than, your
or you're, to, too or two, no or know, right or write. Answers made before the
song was sent as context are dropped once, so songs are converted again. It uses
the stronger model first, with time to think, because accuracy matters more
than speed here. Gemini is told that words with ॉ or ऑ (कॉल, बॉडी, ऑन) are almost always English.
Writing Hinglish in Devanagari, it uses chandrabindu for nasalized vowels
(हूँ, माँ, यहाँ, आँखें) and bindu only where Hindi spelling does (मैं, में, नहीं, रंग).
Lines that come back missing, or still unconverted (Hindi left in Latin
letters, Devanagari left when romanizing, or a ॉ or ऑ word left in
Devanagari in Mixed), are asked
once more, a few at a time. Any still left are
shown as they are and asked again the next time the app starts, instead of
being remembered as done. Every word keeps its timing: a word sung over several
syllables is shared between them by length.

Each line is converted once per mode and remembered on the device, so a song
asks Gemini only the first time. The original shows until the answer comes.
A line under the setting says what is happening: converting, done, no Gemini
key on this phone (the key in the Desktop Bridge is not used), or Gemini's
error. Words are read the way the player reads them: at spaces, and at
Spicy's word flags, whose syllables carry no spaces.

## Files

The feature is self-contained, so it can be kept out of pull requests:

- `lib/script-display/`: the setting, the hook and the word mapping.
- `lib/hindi-script.ts`: the Gemini request and checks, shared with Sync
  Studio's "Hindi / English script" (`lib/sync-studio/script-convert.ts`).
- One hook call in `components/lyrics/lyrics-packet-transition.tsx` and the
  "Bilingual songs" section in `components/lyrics/settings-menu.tsx`.
- `scripts/check-script-display.mjs`.
