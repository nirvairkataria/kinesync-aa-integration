// Sync Studio engine: line marks, tap and swipe word timing, ad-libs, and the
// lyrics/TTML it produces for the vault and for Spicy Lyrics uploads.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const bundled = await build({ entryPoints: [path.join(root, 'lib/sync-studio/engine.ts')], bundle: true, format: 'esm',
  platform: 'node', write: false, logLevel: 'silent' });
const S = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const swipeBundle = await build({ entryPoints: [path.join(root, 'lib/sync-studio/swipe.ts')], bundle: true, format: 'esm',
  platform: 'node', write: false, logLevel: 'silent' });
const SW = await import(`data:text/javascript;base64,${Buffer.from(swipeBundle.outputFiles[0].text).toString('base64')}`);
const { lyricsToTtml } = require('../lib/lyrics-ttml-export.js');
const { parseTtmlToLyrics, extractTtmlMetadata } = require('../lib/lyrics-ttml-import.js');

const meta = { title: 'Night Drive', artist: 'Test Artist', spotifyTrackId: '4uLU6hMCjMI75M1A2tKUQC', durationMs: 60_000 };
const words = (line) => line.words.map((w) => [w.text.trim(), w.start, w.end]);

// Pasted lyrics: words keep their spaces, "(...)" lines become ad-libs, CJK splits per character.
let p = S.projectFromPlainText('Hold me close\n(hold me)\n\nWe are dancing', meta);
assert.deepEqual(p.lines.map((l) => [S.lineText(l), l.background]), [['Hold me close', false], ['hold me', true], ['We are dancing', false]]);
assert.deepEqual(S.splitWords('Hold me').map((w) => w.text), ['Hold ', 'me']);
assert.deepEqual(S.splitWords('夜空').map((w) => w.text), ['夜', '空']);
assert.deepEqual(S.splitWords('तुम ही हो').map((w) => w.text), ['तुम ', 'ही ', 'हो']);

// Lines stage: a tap starts the line and ends the lead line before it.
p = S.markLineStart(p, 0, 1000);
p = S.markLineStart(p, 2, 5000);
assert.equal(p.lines[0].end, 5000, 'the next line start ends the previous lead line');
assert.equal(p.lines[1].start, null, 'ad-libs are skipped by the lines stage');
p = S.markLineEnd(p, 2, 9000);
assert.equal(S.nextIndexToSync(p, 0, 'lines'), -1, 'all lead lines have a start');

// Tap mode: each tap starts the next word and ends the one before; one more tap ends the line.
let r = S.tapWord(p, 0, 1100);
r = S.tapWord(r.project, 0, 1600);
assert.deepEqual(words(r.project.lines[0]).slice(0, 2), [['Hold', 1100, 1600], ['me', 1600, null]], 'a tap ends the previous word');
assert.equal(r.project.lines[0].start, 1100, 'the first word sets the line start');
r = S.tapWord(r.project, 0, 2000);
assert.equal(r.finished, false);
r = S.tapWord(r.project, 0, 3200);
assert.equal(r.finished, true, 'the extra tap ends the line');
assert.deepEqual(words(r.project.lines[0]), [['Hold', 1100, 1600], ['me', 1600, 2000], ['close', 2000, 3200]]);
assert.equal(r.project.lines[0].end >= 3200, true);
assert.equal(S.isLineWordSynced(r.project.lines[0]), true);
p = r.project;

// Double taps never collapse a word to zero length.
let quick = S.tapWord(S.tapWord(S.projectFromPlainText('a b', meta), 0, 500).project, 0, 500).project;
assert.ok(quick.lines[0].words[1].start - quick.lines[0].words[0].start >= S.MIN_WORD_MS);

// Swipe mode: a word starts when the finger enters it; skipped words share the gap.
p = S.clearLineWords(p, 2);
p = S.swipeEnterWord(p, 2, 0, -1, 5100);
assert.deepEqual(words(p.lines[2])[0], ['We', 5100, null], 'entering the first word starts it');
p = S.swipeEnterWord(p, 2, 2, 0, 5700);
assert.deepEqual(words(p.lines[2]), [['We', 5100, 5400], ['are', 5400, 5700], ['dancing', 5700, null]], 'a fast swipe over "are" splits the time');
let swipe = S.swipeFinish(p, 2, 1, 6400);
assert.equal(swipe.finished, false, 'lifting before the last word does not finish the line');
swipe = S.swipeFinish(p, 2, 2, 6400);
assert.equal(swipe.finished, true, 'reaching the last word counts, even short of its right edge');
assert.deepEqual(words(swipe.project.lines[2])[2], ['dancing', 5700, 6400]);
p = swipe.project;

// Ad-lib rows are word-synced the same way and may overlap the lead line.
r = S.tapWord(p, 1, 2400); r = S.tapWord(r.project, 1, 2700); r = S.tapWord(r.project, 1, 3400);
assert.equal(r.finished, true);
p = r.project;

// Output for the vault/preview: ad-libs become the lead line's background vocals.
const lyrics = S.lyricsFromProject(p);
assert.equal(lyrics.length, 2);
assert.deepEqual(lyrics[0].syllables.map((s) => [s.text, s.startTime, s.endTime]), [['Hold ', 1100, 1600], ['me ', 1600, 2000], ['close', 2000, 3200]]);
assert.deepEqual(lyrics[0].backgroundSyllables.map((s) => [s.text, s.startTime, s.endTime]), [['hold ', 2400, 2700], ['me', 2700, 3400]]);
assert.equal(lyrics[1].lineStartTime, 5100);

// TTML for Spicy Lyrics: word spans, x-bg span, title/artist and the Spotify track ID.
const ttml = lyricsToTtml({ lyrics, title: meta.title, artist: meta.artist, spotifyTrackId: meta.spotifyTrackId, preserveOriginal: false });
assert.match(ttml, /itunes:timing="Word"/);
assert.match(ttml, /<span ttm:role="x-bg"/);
assert.match(ttml, /<amll:meta key="spotifyId" value="4uLU6hMCjMI75M1A2tKUQC"\/>/);
const reparsed = parseTtmlToLyrics(ttml);
assert.deepEqual(reparsed.lyrics.map((l) => l.syllables.map((s) => s.text).join('')), ['Hold me close', 'We are dancing']);
assert.deepEqual(reparsed.lyrics[0].backgroundSyllables.map((s) => [s.text.trim(), s.startTime, s.endTime]), [['hold', 2400, 2700], ['me', 2700, 3400]]);
assert.deepEqual(extractTtmlMetadata(ttml), { title: meta.title, artist: meta.artist, spotifyTrackId: meta.spotifyTrackId });

// Starting from KineSync's line-synced lyrics keeps their line timing.
const fromSource = S.projectFromLyrics([
  { lineStartTime: 1000, lineEndTime: 4000, syllables: [{ text: 'Hello there friend', startTime: 1000, endTime: 4000 }],
    backgroundSyllables: [{ text: '(Hey)', startTime: 2000, endTime: 2500 }] },
  { lineStartTime: 4000, lineEndTime: 7000, syllables: [{ text: 'Word ', startTime: 4000, endTime: 5000 }, { text: 'timed', startTime: 5000, endTime: 7000 }] },
], meta);
assert.deepEqual(fromSource.lines.map((l) => [S.lineText(l), l.background, l.start, l.end]),
  [['Hello there friend', false, 1000, 4000], ['Hey', true, 2000, 2500], ['Word timed', false, 4000, 7000]]);
assert.equal(fromSource.lines[0].words[0].start, null, 'line-synced lines still need word timing');
assert.deepEqual(words(fromSource.lines[2]), [['Word', 4000, 5000], ['timed', 5000, 7000]], 'word timing is kept for fixing');
assert.equal(S.nextIndexToSync(fromSource, -1, 'words'), 0);
assert.equal(S.leadInPosition(fromSource, 2, 1500), 2500);

// Untimed words in a timed line are spread evenly for the preview and export.
const partial = S.lyricsFromProject(S.tapWord(fromSource, 0, 1000).project)[0];
assert.deepEqual(partial.syllables.map((s) => s.startTime), [1000, 2000, 3000]);

// Nudging and editing.
const shifted = S.shiftAll(p, -200);
assert.equal(shifted.lines[0].words[0].start, 900);
assert.equal(S.shiftAll(p, -5000).lines[0].start, 0, 'never before 0');
const edited = S.setLineText(p, 0, 'Hold me closer');
assert.equal(edited.lines[0].words.every((w) => w.start == null), true, 'editing the text resets that line\'s word timing');
assert.equal(S.insertLineAfter(p, 0, '(ooh)').lines[1].background, true);
assert.equal(S.deleteLine(p, 1).lines.length, 2);
assert.equal(S.lineAtTime(p, 5200), 2);

// Slide bar: the whole bar spans the whole line; a word is synced when its last character lights.
const plan = SW.scrubPlan(['Dreams ', 'are ', "nothin' ", 'more']);
assert.deepEqual(plan.counts, [6, 3, 7, 4]);
assert.equal(plan.total, 20);
assert.equal(SW.reachedWord(plan, 0), -1, 'nothing before the bar moves');
assert.equal(SW.reachedWord(plan, 0.5), 0, 'the first word starts as soon as the highlighter moves');
assert.equal(SW.reachedWord(plan, 5.9), 0, '"Dreams" is not synced until its last letter lights');
assert.equal(SW.reachedWord(plan, 6), 1, 'lighting the "s" ends "Dreams" and starts "are"');
assert.equal(SW.reachedWord(plan, SW.highlightedCharacters(plan, 0.5)), 2, 'half the bar is half the characters, whatever the line length');
assert.equal(SW.lineComplete(plan, 19.5), false);
assert.equal(SW.lineComplete(plan, SW.highlightedCharacters(plan, 1)), true, 'the right end of the bar syncs the last word');
const long = SW.scrubPlan(Array.from({ length: 14 }, (_, i) => `word${i} `));
assert.equal(SW.reachedWord(long, SW.highlightedCharacters(long, 1)), 13, 'a long line also fits one full slide');
assert.equal(SW.barProgress(30, 30, 330), 0);
assert.equal(SW.barProgress(330, 30, 330), 1, 'from where the finger lands to the right edge is the whole line');
assert.equal(SW.barProgress(10, 30, 330), 0, 'never below 0');
assert.deepEqual(SW.characters('क्षमा'), ['क्ष', 'मा'], 'Hindi conjuncts and vowel signs stay whole');
assert.deepEqual(SW.characters('नमस्ते'), ['न', 'म', 'स्ते']);
assert.deepEqual(SW.characters("I'm"), ['I', "'", 'm']);

// A full slide through the engine: each word's start is when the one before it is fully lit.
let slide = S.clearLineWords(S.projectFromPlainText("Dreams are nothin' more", meta), 0);
const slideTimes = [[0.5, 1000], [6, 1600], [9, 1900], [16, 2500]];
let last = -1;
for (const [lit, time] of slideTimes) {
  const reached = SW.reachedWord(plan, lit);
  if (reached > last) { slide = S.swipeEnterWord(slide, 0, reached, last, time); last = reached; }
}
slide = S.swipeFinish(slide, 0, last, 3100);
assert.equal(slide.finished, true);
assert.deepEqual(words(slide.project.lines[0]), [['Dreams', 1000, 1600], ['are', 1600, 1900], ["nothin'", 1900, 2500], ['more', 2500, 3100]]);

console.log('Sync Studio checks passed: line marks, tap and swipe timing, ad-libs, editing, slide bar, vault lyrics and Spicy-ready TTML.');
