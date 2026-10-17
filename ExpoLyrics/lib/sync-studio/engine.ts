/**
 * Sync Studio: tap/swipe lyric timing, kept free of React Native so it can be
 * tested directly. Every edit returns a new project (undo keeps old ones).
 *
 * Model: lead lines and ad-lib (background) lines are separate rows. An ad-lib
 * row belongs to the nearest lead row above it and is exported as that lead
 * line's background vocal span, so it may overlap the lead line freely.
 */
import type { LyricLine, LyricSyllable } from '@/types/bridge';

export type StudioWord = { text: string; start: number | null; end: number | null };
export type StudioLine = {
  id: string;
  words: StudioWord[];
  start: number | null;
  end: number | null;
  /** Ad-lib / background vocal, shown small and exported as x-bg spans. */
  background: boolean;
  oppositeAligned?: boolean;
  translatedText?: string;
};
export type StudioProject = {
  version: 1;
  title: string;
  artist: string;
  album?: string;
  spotifyTrackId?: string;
  trackId?: string;
  durationMs?: number;
  lines: StudioLine[];
  updatedAt: number;
};
export type StudioMeta = Pick<StudioProject, 'title' | 'artist' | 'album' | 'spotifyTrackId' | 'trackId' | 'durationMs'>;

/** Shortest word or line the engine writes, so exported spans never collapse. */
export const MIN_WORD_MS = 60;
const CJK_RE = /[぀-ヿ㐀-鿿가-힯豈-﫿]/u;
let idCounter = 0;
const newId = () => `l${Date.now().toString(36)}${(idCounter++).toString(36)}`;

/** Split a lyric line into timing units. Units keep their trailing space. */
export function splitWords(text: string): StudioWord[] {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const parts = /\s/.test(clean) ? clean.match(/\S+\s*/g) ?? [clean]
    : CJK_RE.test(clean) ? Array.from(clean) : [clean];
  return parts.map((part, index) => ({ text: index === parts.length - 1 ? part.trimEnd() : part, start: null, end: null }));
}

export const lineText = (line: Pick<StudioLine, 'words'>) => line.words.map((word) => word.text).join('').trim();

function line(words: StudioWord[], extra: Partial<StudioLine> = {}): StudioLine {
  return { id: newId(), words, start: null, end: null, background: false, ...extra };
}

/** A line written fully in parentheses is an ad-lib: "(yeah, yeah)". */
function parseAdLib(text: string) {
  const match = /^\s*\((.*)\)\s*$/.exec(text);
  return match ? { text: match[1], background: true } : { text, background: false };
}

export function projectFromPlainText(text: string, meta: StudioMeta): StudioProject {
  const lines = String(text || '').split(/\r?\n/).map(parseAdLib)
    .map(({ text: lineTextValue, background }) => line(splitWords(lineTextValue), { background }))
    .filter((entry) => entry.words.length);
  return { version: 1, ...meta, lines, updatedAt: Date.now() };
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function wordsFromSyllables(syllables: LyricSyllable[], start: number | null, end: number | null) {
  const usable = syllables.filter((syllable) => String(syllable?.text || '').trim());
  if (usable.length > 1) {
    // Already word-timed: keep the timings so they can be fixed, not redone.
    return usable.map((syllable, index) => ({
      text: index === usable.length - 1 ? String(syllable.text).trimEnd() : String(syllable.text),
      start: finite(syllable.startTime) ? syllable.startTime : null,
      end: finite(syllable.endTime) ? syllable.endTime : null,
    }));
  }
  const words = splitWords(usable.map((syllable) => syllable.text).join(''));
  if (words.length === 1 && finite(start) && finite(end)) return [{ ...words[0], start, end }];
  return words;
}

/** Start from lyrics KineSync already has; line timing from line-synced sources is kept. */
export function projectFromLyrics(lyrics: LyricLine[], meta: StudioMeta): StudioProject {
  const lines: StudioLine[] = [];
  for (const source of lyrics) {
    const start = finite(source.lineStartTime) ? source.lineStartTime : null;
    const end = finite(source.lineEndTime) && source.lineEndTime > (start ?? -1) ? source.lineEndTime : null;
    const words = wordsFromSyllables(source.syllables || [], start, end);
    if (words.length) {
      lines.push(line(words, { start, end, oppositeAligned: source.oppositeAligned || undefined,
        translatedText: source.translatedText || undefined }));
    }
    const background = source.backgroundSyllables || [];
    if (background.some((syllable) => String(syllable?.text || '').trim())) {
      const bgStart = finite(background[0]?.startTime) ? background[0].startTime : null;
      const bgEnd = finite(background.at(-1)?.endTime) ? background.at(-1)!.endTime : null;
      const bgWords = wordsFromSyllables(background, bgStart, bgEnd)
        .map((word, index, all) => ({ ...word, text: word.text
          .replace(index === 0 ? /^\(/ : /$^/, '').replace(index === all.length - 1 ? /\)(\s*)$/ : /$^/, '$1') }))
        .filter((word) => word.text.trim());
      if (bgWords.length) lines.push(line(bgWords, { background: true, start: bgStart, end: bgEnd }));
    }
  }
  return { version: 1, ...meta, lines, updatedAt: Date.now() };
}

// ---- Edits -------------------------------------------------------------------

const touch = (project: StudioProject, lines: StudioLine[]): StudioProject => ({ ...project, lines, updatedAt: Date.now() });
const at = (project: StudioProject, index: number) => project.lines[index];
function replaceLine(project: StudioProject, index: number, next: StudioLine) {
  const lines = project.lines.slice();
  lines[index] = next;
  return touch(project, lines);
}
const clampTime = (value: number) => Math.max(0, Math.round(value));

/** The nearest lead (non ad-lib) row above index, or -1. */
export function previousLeadIndex(project: StudioProject, index: number) {
  for (let i = index - 1; i >= 0; i--) if (!project.lines[i].background) return i;
  return -1;
}

/** Lines stage: this row starts now. The lead line before it ends here unless it already ended earlier. */
export function markLineStart(project: StudioProject, index: number, time: number) {
  const target = at(project, index);
  if (!target) return project;
  const t = clampTime(time);
  const lines = project.lines.slice();
  lines[index] = { ...target, start: t, end: target.end != null && target.end > t ? target.end : null };
  const previous = target.background ? -1 : previousLeadIndex(project, index);
  const before = lines[previous];
  if (before && before.start != null && before.start < t && (before.end == null || before.end > t)) {
    lines[previous] = { ...before, end: t };
  }
  return touch(project, lines);
}

/** Lines stage: the singing stops here (a pause before the next line). */
export function markLineEnd(project: StudioProject, index: number, time: number) {
  const target = at(project, index);
  if (!target || target.start == null) return project;
  return replaceLine(project, index, { ...target, end: Math.max(target.start + MIN_WORD_MS, clampTime(time)) });
}

export function nextUntimedWord(lineValue: StudioLine) {
  return lineValue.words.findIndex((word) => word.start == null);
}

/** A line is done when every word has a start and the line has an end. */
export function isLineWordSynced(lineValue: StudioLine) {
  return lineValue.words.length > 0 && lineValue.words.every((word) => word.start != null && word.end != null);
}

/**
 * Tap mode. Each tap starts the next word and ends the one before it. After the
 * last word has started, one more tap ends the line.
 */
export function tapWord(project: StudioProject, index: number, time: number): { project: StudioProject; finished: boolean } {
  const target = at(project, index);
  if (!target || !target.words.length) return { project, finished: false };
  const t = clampTime(time);
  const words = target.words.slice();
  const next = nextUntimedWord(target);
  if (next < 0) {
    const last = words.length - 1;
    if (words[last].end != null) return { project, finished: true };
    const end = Math.max((words[last].start ?? t) + MIN_WORD_MS, t);
    words[last] = { ...words[last], end };
    return { project: replaceLine(project, index, { ...target, words, end: Math.max(end, target.end ?? 0) }), finished: true };
  }
  const previousStart = next > 0 ? words[next - 1].start ?? 0 : -Infinity;
  const start = Math.max(t, previousStart + MIN_WORD_MS);
  words[next] = { ...words[next], start, end: null };
  if (next > 0) words[next - 1] = { ...words[next - 1], end: start };
  // The first word's tap is more precise than a line-stage tap: it becomes the line start.
  return { project: replaceLine(project, index, { ...target, words, start: next === 0 ? start : target.start ?? start }), finished: false };
}

/** Swipe mode: forget the line's word timings before a new pass. */
export function clearLineWords(project: StudioProject, index: number) {
  const target = at(project, index);
  if (!target) return project;
  return replaceLine(project, index, { ...target, words: target.words.map((word) => ({ ...word, start: null, end: null })) });
}

/**
 * Swipe mode: the finger entered word `wordIndex` (it starts now). Words the
 * finger skipped over since `fromIndex` share the time evenly, and every
 * earlier word ends where the next one starts.
 */
export function swipeEnterWord(project: StudioProject, index: number, wordIndex: number, fromIndex: number, time: number) {
  const target = at(project, index);
  if (!target || wordIndex <= fromIndex || wordIndex >= target.words.length) return project;
  const t = clampTime(time);
  const words = target.words.slice();
  const anchor = fromIndex >= 0 ? words[fromIndex].start ?? t : t;
  const span = Math.max(0, t - anchor);
  const steps = wordIndex - fromIndex;
  for (let i = fromIndex + 1; i <= wordIndex; i++) {
    const start = fromIndex < 0 ? t : clampTime(anchor + (span * (i - fromIndex)) / steps);
    words[i] = { ...words[i], start: Math.max(start, (i > 0 ? words[i - 1].start ?? 0 : 0) + (i > 0 ? MIN_WORD_MS : 0)), end: null };
  }
  for (let i = Math.max(0, fromIndex); i < wordIndex; i++) words[i] = { ...words[i], end: words[i + 1].start };
  return replaceLine(project, index, { ...target, words, start: fromIndex < 0 ? words[0].start : target.start ?? words[0].start });
}

/**
 * Swipe mode, finger lifted. Reaching the last word counts as the whole line,
 * even if the finger stopped before the word's right edge.
 */
export function swipeFinish(project: StudioProject, index: number, lastIndex: number, time: number) {
  const target = at(project, index);
  if (!target || lastIndex !== target.words.length - 1) return { project, finished: false };
  const words = target.words.slice();
  const end = Math.max((words[lastIndex].start ?? 0) + MIN_WORD_MS, clampTime(time));
  words[lastIndex] = { ...words[lastIndex], end };
  return { project: replaceLine(project, index, { ...target, words, end }), finished: true };
}

export function shiftLine(project: StudioProject, index: number, deltaMs: number) {
  const target = at(project, index);
  if (!target) return project;
  const move = (value: number | null) => (value == null ? null : clampTime(value + deltaMs));
  return replaceLine(project, index, { ...target, start: move(target.start), end: move(target.end),
    words: target.words.map((word) => ({ ...word, start: move(word.start), end: move(word.end) })) });
}

/** Move every timing earlier (negative) or later (positive). */
export function shiftAll(project: StudioProject, deltaMs: number) {
  return project.lines.reduce((next, _line, index) => shiftLine(next, index, deltaMs), project);
}

export function setLineText(project: StudioProject, index: number, text: string) {
  const target = at(project, index);
  if (!target) return project;
  const parsed = parseAdLib(text);
  const words = splitWords(parsed.text);
  if (!words.length) return project;
  return replaceLine(project, index, { ...target, words, background: target.background || parsed.background });
}

export function setBackground(project: StudioProject, index: number, background: boolean) {
  const target = at(project, index);
  return target ? replaceLine(project, index, { ...target, background }) : project;
}

export function deleteLine(project: StudioProject, index: number) {
  return at(project, index) ? touch(project, project.lines.filter((_, i) => i !== index)) : project;
}

export function insertLineAfter(project: StudioProject, index: number, text: string, background = false) {
  const words = splitWords(parseAdLib(text).text);
  if (!words.length) return project;
  const lines = project.lines.slice();
  lines.splice(index + 1, 0, line(words, { background: background || parseAdLib(text).background }));
  return touch(project, lines);
}

// ---- Navigation ----------------------------------------------------------------

export type StudioStage = 'lines' | 'words';

/** Next row to work on: lead rows without a start (lines stage) or rows not fully word-timed (words stage). */
export function nextIndexToSync(project: StudioProject, from: number, stage: StudioStage) {
  const n = project.lines.length;
  for (let step = 1; step <= n; step++) {
    const i = (from + step) % n;
    const candidate = project.lines[i];
    if (stage === 'lines' ? !candidate.background && candidate.start == null : !isLineWordSynced(candidate)) return i;
  }
  return -1;
}

/** Where to seek so the line is heard from a little before it starts (an untimed row uses the row before it). */
export function leadInPosition(project: StudioProject, index: number, leadInMs: number) {
  for (let i = index; i >= 0; i--) {
    const candidate = project.lines[i];
    const start = candidate.words[0]?.start ?? candidate.start;
    if (start != null) return Math.max(0, start - leadInMs);
  }
  return 0;
}

/** Row index playing at `time` (latest started lead row), or -1. */
/** The row's start if known: its first word or its line mark. */
export const rowStart = (lineValue: StudioLine) => lineValue.words[0]?.start ?? lineValue.start;

export function lineAtTime(project: StudioProject, time: number) {
  let found = -1;
  project.lines.forEach((candidate, index) => {
    const start = candidate.start ?? candidate.words[0]?.start;
    if (!candidate.background && start != null && start <= time) found = index;
  });
  return found;
}

export type StudioProgress = { lines: number; lineTimed: number; wordTimed: number; adLibs: number };
export function progress(project: StudioProject): StudioProgress {
  const leads = project.lines.filter((entry) => !entry.background);
  return {
    lines: project.lines.length,
    lineTimed: leads.filter((entry) => entry.start != null).length + project.lines.filter((entry) => entry.background && entry.start != null).length,
    wordTimed: project.lines.filter(isLineWordSynced).length,
    adLibs: project.lines.length - leads.length,
  };
}

// ---- Output ----------------------------------------------------------------------

/** Every word gets a start and end: untimed words share the gaps between timed ones evenly. */
function fillWordTimes(lineValue: StudioLine, fallbackEnd: number): LyricSyllable[] | null {
  const words = lineValue.words;
  const known = words.map((word) => word.start);
  if (!known.some((value) => value != null) && lineValue.start == null) return null;
  const lineStart = lineValue.start ?? known.find((value): value is number => value != null)!;
  const lastEnd = words.at(-1)?.end;
  const lineEnd = Math.max(lineStart + MIN_WORD_MS, lineValue.end ?? lastEnd ?? fallbackEnd);
  const starts: number[] = [];
  for (let i = 0; i < words.length; i++) {
    if (known[i] != null) { starts[i] = known[i]!; continue; }
    let j = i;
    while (j < words.length && known[j] == null) j++;
    const from = i === 0 ? lineStart : starts[i - 1];
    const to = j < words.length ? known[j]! : lineEnd;
    const step = (to - from) / (j - i + (i === 0 ? 0 : 1));
    for (let k = i; k < j; k++) starts[k] = Math.round(i === 0 ? from + step * (k - i) : from + step * (k - i + 1));
    i = j - 1;
  }
  return words.map((word, i) => {
    const start = starts[i];
    const nextStart = i + 1 < words.length ? starts[i + 1] : lineEnd;
    const end = word.end != null && word.end > start ? word.end : Math.max(start + MIN_WORD_MS, nextStart);
    return { text: i === words.length - 1 ? word.text.trimEnd() : word.text, startTime: start, endTime: end };
  });
}

function wordTimed(lineValue: StudioLine) {
  return lineValue.words.some((word) => word.start != null);
}

/**
 * KineSync lyrics for preview, vault and TTML export. Rows that are not synced
 * at all are left out. Lead rows without word timing stay line-synced.
 */
export function lyricsFromProject(project: StudioProject): LyricLine[] {
  const leadStarts = project.lines.map((entry) => (entry.background ? null : entry.start ?? entry.words[0]?.start ?? null));
  const nextLeadStart = (index: number) => {
    for (let i = index + 1; i < leadStarts.length; i++) if (leadStarts[i] != null) return leadStarts[i]!;
    return null;
  };
  const output: LyricLine[] = [];
  const outputIndexForRow: number[] = [];
  project.lines.forEach((entry, index) => {
    if (entry.background) return;
    const start = leadStarts[index];
    if (start == null) return;
    const fallbackEnd = nextLeadStart(index) ?? start + Math.max(1500, entry.words.length * 450);
    const text = lineText(entry);
    const syllables = wordTimed(entry) ? fillWordTimes(entry, fallbackEnd)!
      : [{ text, startTime: start, endTime: Math.max(start + MIN_WORD_MS, entry.end ?? fallbackEnd) }];
    output.push({
      lineStartTime: Math.min(start, syllables[0].startTime),
      lineEndTime: Math.max(entry.end ?? 0, syllables.at(-1)!.endTime),
      syllables,
      ...(entry.oppositeAligned ? { oppositeAligned: true } : {}),
      ...(entry.translatedText ? { translatedText: entry.translatedText } : {}),
    });
    outputIndexForRow[index] = output.length - 1;
  });
  project.lines.forEach((entry, index) => {
    if (!entry.background) return;
    const start = entry.start ?? entry.words[0]?.start ?? null;
    if (start == null) return;
    let owner = -1;
    for (let i = index - 1; i >= 0 && owner < 0; i--) if (outputIndexForRow[i] != null) owner = outputIndexForRow[i];
    if (owner < 0) owner = outputIndexForRow.find((value) => value != null) ?? -1;
    if (owner < 0) return;
    const syllables = wordTimed(entry)
      ? fillWordTimes(entry, start + Math.max(800, entry.words.length * 400))!
      : [{ text: lineText(entry), startTime: start, endTime: Math.max(start + MIN_WORD_MS, entry.end ?? start + 1500) }];
    const target = output[owner];
    const earlier = target.backgroundSyllables ?? [];
    // Two ad-libs under one line: keep a space between them.
    if (earlier.length) earlier[earlier.length - 1] = { ...earlier.at(-1)!, text: `${earlier.at(-1)!.text.trimEnd()} ` };
    target.backgroundSyllables = [...earlier, ...syllables];
  });
  return output;
}
