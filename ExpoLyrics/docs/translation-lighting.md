# Translation lighting

The Rust renderer lights a translation word by word in the Spicy style,
spreading the translated words over the sung ones. Translated words rarely
match the sung words one to one, so the lyrics menu has Translation lighting.

- Word by word (the default, as upstream)
- Whole line: when its line starts, the whole translation (every wrapped line
  of it together) brightens in a quarter of a second, and stays lit until the
  line ends

The choice reaches Rust as `translation_line` in the track packet's settings,
sent only when it is on so other packets are unchanged. Rust then prepares the
translation without word timing (`native/lyrics-renderer/src/scene.rs`) and
marks it whole line, so `auxiliary.rs` draws it at one brightness, easing from
dim to lit over `WHOLE_LINE_MS` (250 ms) from the line's start, instead of the
fill that moves down through the line over its whole length. AMLL translations do not light up, so the
choice changes nothing there. Android Auto follows the same choice.

## Files

- `lib/translation-line/setting.ts` keeps the choice.
- `lib/rust-lyrics-preparation.ts` adds it to the packet.
- `native/lyrics-renderer/src/typography.rs` reads it, and the test
  `translation_line_setting_lights_the_whole_line` in `auxiliary.rs` checks it.
