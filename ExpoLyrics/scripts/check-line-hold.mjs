// "Hold lrc.red lines": an lrc.red line stays lit until the next line starts over short gaps; words keep their timing.
// Run from check-sync-studio.mjs (npm run test:lyrics), so package.json and the app's fingerprint stay the same.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = await build({ entryPoints: [path.join(root, 'lib/line-hold/hold-lines.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  alias: { '@': root } });
const H = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
const layoutOut = await build({ entryPoints: [path.join(root, 'lib/lyrics-layout.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent', alias: { '@': root } });
const L = await import(`data:text/javascript;base64,${Buffer.from(layoutOut.outputFiles[0].text).toString('base64')}`);

// Made-up lyrics: the last word "ends" early (as in many lrc.red syncs), then a short gap, then a long break.
const line = (start, end, words) => ({ lineStartTime: start, lineEndTime: end,
  syllables: words.map(([text, s, e]) => ({ text, startTime: s, endTime: e })) });
const lyrics = [
  line(1000, 2600, [['Hold ', 1000, 1500], ['this ', 1500, 2000], ['note', 2000, 2600]]),
  line(4200, 5200, [['Next ', 4200, 4700], ['line', 4700, 5200]]),
  line(12000, 13000, [['After ', 12000, 12500], ['break', 12500, 13000]]),
];

const held = H.holdLinesUntilNext(lyrics, 'lrc-red-karaoke');
assert.equal(held[0].lineEndTime, 4200, 'a 1.6 s gap: the line holds until the next line starts');
assert.deepEqual(held[0].syllables, lyrics[0].syllables, 'every word keeps its timing');
assert.equal(held[1].lineEndTime, 7200, 'a 6.8 s gap is an instrumental break: the line stays lit 2 s after its last word');
assert.deepEqual(held[1].syllables, lyrics[1].syllables);
assert.equal(held[2], lyrics[2], 'the last line is unchanged');
assert.equal(lyrics[0].lineEndTime, 2600, 'the stored lyrics are not changed');

// In the player: during the hold the line is still the active one, and the scroll stays on it.
const at = (position) => L.getAutoScrollTargetRange(L.getPlaybackWindowState(position, held), position, held);
assert.deepEqual(at(3500), { startIndex: 0, endIndex: 0 }, 'held: still on the first line after its last word');
const unheld = (position) => L.getAutoScrollTargetRange(L.getPlaybackWindowState(position, lyrics), position, lyrics);
assert.deepEqual(unheld(3500), { startIndex: 1, endIndex: 1 }, 'without it the scroll moved on early (the reported jump)');
assert.equal(L.getPlaybackWindowState(8000, held).isLongPause, true, 'the long break still shows as a break');
assert.deepEqual(at(6500), { startIndex: 1, endIndex: 1 }, 'before the break: still on its line 1.3 s after the last word');
assert.equal(L.getPlaybackWindowState(6500, held).isLongPause, false);

// Only lrc.red, and nothing to do leaves the same array.
assert.equal(H.holdLinesUntilNext(lyrics, 'spicy-lyrics-syllable'), lyrics);
assert.equal(H.holdLinesUntilNext(lyrics, 'lrc-red-line')[0].lineEndTime, 4200, 'line-synced lrc.red too');
assert.equal(H.holdLinesUntilNext([lyrics[0]], 'lrc-red-karaoke')[0], lyrics[0]);
// An ad-lib that runs past the line counts as the line's end.
const withAdLib = [{ ...lyrics[0], backgroundSyllables: [{ text: '(oh)', startTime: 2500, endTime: 3900 }] }, lyrics[1]];
assert.equal(H.holdLinesUntilNext(withAdLib, 'lrc-red-karaoke')[0].lineEndTime, 4200);
const overlapping = [lyrics[0], line(2400, 3000, [['early', 2400, 3000]])];
assert.equal(H.holdLinesUntilNext(overlapping, 'lrc-red-karaoke')[0], overlapping[0], 'overlapping lines are left alone');

// Every renderer gets the held lines: the Rust view (the phone's) and the old one share one hook.
const fs = await import('node:fs');
const source = file => fs.readFileSync(path.join(root, file), 'utf8');
assert.match(source('components/lyrics/rust/rust-lyrics-view.tsx'), /const shownLyrics = useDisplayLyrics\(storedLyrics, lyricsSource, shownTrack\);/);
assert.match(source('components/lyrics/lyrics-packet-transition.tsx'), /useDisplayLyrics\(stored\.lyrics, stored\.lyricsSource, stored\.currentTrack\)/);

console.log('Line hold checks passed: lrc.red lines held over short gaps, words untouched, 2 s hold before breaks, other sources untouched.');
