# Bilingual songs (Hindi and English)

Settings menu, "Bilingual songs (Hindi)": how songs with Hindi in Devanagari
are shown.

- **Original**: as the lyrics source gives them.
- **Mixed**: Hindi stays in Devanagari, English words written in Devanagari
  are shown in English letters (बेबी तू मेरी जान shows as baby तू मेरी जान).
- **Romanized**: everything in Latin letters, Hindi in the usual Hinglish
  spelling (दिल है shows as dil hai).

Only what is shown changes. The lyrics in memory, the vault, TTML exports,
sharing and Sync Studio keep the original text, and songs without Devanagari
are never touched.

## How it works

Gemini (the Gemini API key in Settings, the same one used for translations)
tells English words from Hindi ones and respells them. The answer is checked
before it is used (`lib/hindi-script.ts`): each line must keep the same
number of words, a changed word must end up in the other script, and in Mixed
very common Hindi words (है, मैं, दिल) must stay in Devanagari. A line that
fails stays as it was. Every word keeps its timing: a word sung over several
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
