# Automatic translation

The lyrics menu has a setting, Translate automatically, with three choices.

- Off (the default)
- Hindi and Urdu: songs in Devanagari, in Urdu script, or in Hindi written in
  Latin letters (Hinglish)
- Not in English: any song whose lyrics are mostly not English

When a song's lyrics load and match the choice, KineSync translates them into
the translation language, as if the translate button were tapped. It waits two
seconds after the lyrics settle, so a quick skip costs nothing. Each song is
tried once per launch, so a missing Gemini API key or a failed request does not
repeat. Songs that already have a translation, songs already in the target
language and songs with too few words to tell are left alone.

Translations come from Gemini (the Gemini API key in Settings) or from the
Desktop Bridge when it is connected.

## Files

- `lib/auto-translate/detect.ts` decides whether a song should be translated.
- `lib/auto-translate/setting.ts` keeps the choice.
- `lib/auto-translate/watch.ts` watches the playing song and asks for the
  translation.
- `scripts/check-auto-translate.mjs` tests them.
