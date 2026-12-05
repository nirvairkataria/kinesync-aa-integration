// Sync Studio's command language (lib/sync-studio/commands.ts): parsing, the
// suggestions while typing, the preview, and running commands on a project.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = async (file) => {
  const out = await build({ entryPoints: [path.join(root, file)], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
};
const C = await load('lib/sync-studio/commands.ts');
const S = await load('lib/sync-studio/engine.ts');

const row = (spec, extra = {}) => ({
  id: `r${Math.random()}`, background: false, ...extra,
  words: spec.map(([text, start, end], i) => ({ text: i < spec.length - 1 ? `${text} ` : text, start, end })),
  start: spec[0][1], end: spec.at(-1)[2],
});
const song = { version: 1, title: 'T', artist: 'A', updatedAt: 0, lines: [
  row([['Bet', 1000, 1300], ['you', 1300, 1600], ['won', 1600, 1700]]),
  row([['yeah', 1800, 2000]], { background: true }),
  row([['Hold', 3000, 3400], ['the', 3400, 3600], ['line', 3600, 3750]]),
  row([['Oh', 5000, 5300], ['yeah', 5300, 5800], ['baby', 5800, 6400]]),
] };
const times = (r) => r.words.map((w) => [w.text.trim(), w.start, w.end]);

// Parsing and errors.
assert.ok('command' in C.parseCommand('lines 1-2: shift +100ms'));
assert.ok('command' in C.parseCommand('last word of lines with last word under 350ms: move end +200ms'));
assert.ok('command' in C.parseCommand('words "yeah" in all lines: make ad-lib'));
assert.ok('command' in C.parseCommand('Lines 1, 3, 4: SHIFT -0.5s'), 'any capitals');
assert.match(C.parseCommand('lines 1-2: shfit +1s').error, /Did you mean “shift”/);
assert.match(C.parseCommand('lines 1-2 shift +1s').error, /":" before the action/);
assert.match(C.parseCommand('lines 1-2:').error, /Unfinished/);
assert.match(C.parseCommand('lines 1: shift +1s now').error, /Nothing can come after/);
assert.match(C.parseCommand('last word of lines 1: delete').error, /expected/, 'delete works on lines, not words');

// Suggestions while typing, like an editor's.
const labels = (text) => C.completeCommand(text).suggestions.map((s) => s.label);
assert.ok(labels('').includes('all lines') && labels('').includes('last word of') && labels('').includes('ad-libs'));
assert.deepEqual(labels('la'), ['last word of', 'last word in']);
assert.ok(labels('lines ').some((label) => label.startsWith('line numbers')), 'a hint for the numbers');
assert.ok(labels('lines 3-7 ').includes(':') && labels('lines 3-7 ').includes('containing'));
assert.ok(labels('lines 3-7: ').includes('shift') && labels('lines 3-7: ').includes('make ad-libs'));
assert.ok(!labels('last word of lines 3: ').includes('delete'), 'only actions that work on words');
assert.ok(labels('last word of lines 3: ').includes('commit to previous'));
assert.deepEqual(labels('lines 3: sh'), ['shift']);
assert.deepEqual(labels('lines 3: shift +1s'), [], 'a complete command needs nothing');
assert.deepEqual(labels('lines 3: replace "ab'), [], 'nothing while typing text in quotes');
assert.equal(C.applySuggestion('lines 3: sh', { label: 'shift', insert: 'shift ' }), 'lines 3: shift ');
assert.equal(C.applySuggestion('lines 3', { label: ':', insert: ': ' }), 'lines 3: ');
assert.equal(C.applySuggestion('', { label: 'all lines', insert: 'all lines ' }), 'all lines ');

// The preview: what a command reaches, before anything changes.
assert.deepEqual(C.previewCommand(song, 'ad-libs: shift +1s'), { ok: true, lines: [1], words: 0, summary: '1 line' });
assert.deepEqual(C.previewCommand(song, 'main lines containing "yeah": flag').lines, [3]);
assert.deepEqual(C.previewCommand(song, 'lines matching /^hold/: flag').lines, [2], 'patterns ignore capitals');
assert.deepEqual(C.previewCommand(song, 'lines with last word under 200ms: flag').lines, [0, 2]);
assert.deepEqual(C.previewCommand(song, 'words "yeah" in all lines: shift +1s'), { ok: true, lines: [1, 3], words: 2, summary: '2 lines, 2 word parts' });
assert.equal(C.previewCommand(song, 'selected lines: flag', { selection: [2] }).lines[0], 2);
assert.match(C.previewCommand(song, 'lines 9: flag').error, /from 1 to 4/);
assert.match(C.previewCommand(song, 'lines containing "zzz": flag').error, /No lines match/);

// Running them.
let out = C.runCommand(song, 'lines 3-4: shift +100ms');
assert.ok(out.ok);
assert.deepEqual(times(out.project.lines[2])[0], ['Hold', 3100, 3500]);
assert.deepEqual(times(out.project.lines[0]), times(song.lines[0]), 'others stay');
out = C.runCommand(song, 'last word of lines with last word under 200ms: move end +200ms');
assert.deepEqual([times(out.project.lines[0]).at(-1), times(out.project.lines[2]).at(-1)], [['won', 1600, 1900], ['line', 3600, 3950]]);
out = C.runCommand(song, 'words "yeah" in line 4: make ad-lib');
assert.deepEqual(out.project.lines.map((l) => [S.lineText(l), l.background]).slice(3), [['Oh baby', false], ['yeah', true]]);
out = C.runCommand(song, 'first word of line 3: commit to previous');
assert.equal(out.project.lines[2].words[0].start, 1700, 'starts where the line before ends');
out = C.runCommand(song, 'lines 3-4: combine with ","');
assert.equal(S.lineText(out.project.lines[2]), 'Hold the line, oh yeah baby');
out = C.runCommand(song, 'line 4: replace "baby" with "darling"');
assert.equal(S.lineText(out.project.lines[3]), 'Oh yeah darling');
assert.equal(out.project.lines[3].words[2].start, 5800, 'timing kept');
out = C.runCommand(song, 'ad-libs: make main lines');
assert.equal(out.project.lines[1].background, false);
out = C.runCommand(song, 'line 1: move start -200ms');
assert.equal(out.project.lines[0].start, 800);
assert.equal(C.runCommand(song, 'lines 1: shfit +1s').ok, false);
assert.equal(C.runCommand(song, 'lines containing "zzz": flag').ok, false);
assert.equal(C.runCommand(song, 'words "won" in line 1: make ad-lib').ok, true);

// Lines by their text: *N (same text up to N), N* (from N on), *N* (every line with N's text), N itself always.
{
  const chorus = { ...song, lines: [song.lines[2], song.lines[0], { ...song.lines[2], id: 'x' }, song.lines[3], { ...song.lines[2], id: 'y' }] };
  assert.deepEqual(C.previewCommand(chorus, 'lines *3*: flag').lines, [0, 2, 4]);
  assert.deepEqual(C.previewCommand(chorus, 'lines *3: flag').lines, [0, 2], 'up to line 3, line 3 too');
  assert.deepEqual(C.previewCommand(chorus, 'lines 3*: flag').lines, [2, 4], 'from line 3 on, line 3 too');
  assert.deepEqual(C.previewCommand(chorus, 'lines *3, 4: flag').lines, [0, 2, 3]);
  assert.deepEqual(C.previewCommand(chorus, 'lines 2*: flag').lines, [1], 'only itself when nothing after has its text');
  assert.ok(C.completeCommand('lines ').suggestions.some((s) => /\*5\*/.test(s.label)), 'the hint shows the stars');
  const out = C.runCommand(chorus, 'last word of lines *1*: move end +100ms');
  assert.deepEqual([0, 2, 4].map((i) => out.project.lines[i].words.at(-1).end), [3850, 3850, 3850]);
}

console.log('Sync Studio command checks passed: parsing, errors and did-you-mean, suggestions while typing, preview, running commands on lines and words.');
