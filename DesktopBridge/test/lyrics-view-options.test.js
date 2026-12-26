"use strict";

// This fork: the lyrics view's Options menu (Translate automatically, Translate
// into the phone's language, translations lighting with their line, Join
// syllables less than) and Sync Studio's "Join short syllables".
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const { dispatchClientPacket, sanitizeClientPacket } = require("../src/bridgeProtocol");
const { createLyricsViewTransport } = require("../src/lyricsViewTransport");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8").replace(/\r\n/g, "\n");

test("the phone tells the bridge its translation language", () => {
  assert.deepEqual(sanitizeClientPacket({ type: "settings:translation", translationLanguage: " Hindi " }), { type: "settings:translation", translationLanguage: "Hindi" });
  assert.equal(sanitizeClientPacket({ type: "settings:translation", translationLanguage: "x".repeat(65) }), null);
  assert.equal(sanitizeClientPacket({ type: "settings:translation", translationLanguage: 5 }), null);
  const { EventEmitter } = require("node:events");
  const emitter = new EventEmitter();
  const seen = [];
  emitter.on("translationSettingsChanged", (settings) => seen.push(settings));
  assert.equal(dispatchClientPacket(emitter, { type: "settings:translation", translationLanguage: "Urdu" }, () => {}), true);
  assert.deepEqual(seen, [{ translationLanguage: "Urdu" }]);
  // The lyrics view itself cannot send it: only phones say their language.
  const sent = [];
  const transport = createLyricsViewTransport({ send: (channel, packet) => sent.push([channel, packet]) });
  assert.equal(transport.receive({ type: "settings:translation", translationLanguage: "Urdu" }), false);
  transport.broadcastSettings({ phoneTranslationLanguage: "Urdu" });
  assert.deepEqual(sent, [["lyrics-view:settings", { phoneTranslationLanguage: "Urdu" }]]);

  const main = read("src/index.js");
  assert.match(main, /transport\.on\("translationSettingsChanged"/);
  assert.match(main, /phoneTranslationLanguage,\n/, "the view gets the language with the current song");
  assert.match(main, /transport !== lyricsViewTransport && request\.translationLanguage/, "older phones say it when they translate");
  assert.match(read("src/preload.js"), /onSettings\(callback\)/);
});

test("the view's shared code joins syllables and picks songs to translate, as the phone does", () => {
  const context = {};
  vm.runInNewContext(read("src/lyrics-view/lyrics-shared.js"), context);
  const shared = context.KineSyncLyricsShared;
  assert.ok(shared.TRANSLATION_LANGUAGES.includes("Hindi"));
  const s = (text, startTime, endTime, isPartOfWord) => ({ text, startTime, endTime, isPartOfWord });
  const lyrics = [{ lineStartTime: 0, lineEndTime: 420, syllables: [s("a", 0, 140, true), s("b", 140, 280, true), s("c", 280, 420, false)] }];
  assert.deepEqual(Array.from(shared.joinShortSyllablesInLyrics(lyrics, 450)[0].syllables, (x) => x.text), ["abc"], "a word shorter than the threshold is whole");
  assert.equal(shared.joinShortSyllablesInLyrics(lyrics, 150), lyrics, "a longer word keeps its syllables");
  assert.equal(shared.joinShortSyllablesInLyrics(lyrics, 0), lyrics);
  const hindi = Array.from({ length: 6 }, (_, i) => ({ lineStartTime: i * 1000, lineEndTime: i * 1000 + 900, syllables: [{ text: "तेरे बिना ज़िंदगी से कोई शिकवा तो नहीं", startTime: i * 1000, endTime: i * 1000 + 900 }] }));
  assert.equal(shared.shouldAutoTranslate(hindi, "hindi-urdu", "English"), true);
  assert.equal(shared.shouldAutoTranslate(hindi, "off", "English"), false);
});

test("the Options menu drives the view and the Spicy frame", () => {
  const view = read("src/lyrics-view/lyrics-view.js");
  assert.match(view, /shared\.joinShortSyllablesInLyrics\(original, \{ wordMs: options\.joinMs, syllableMs: options\.joinSyllableMs \}\)/, "joined syllables reach the renderer");
  assert.match(view, /translationWholeLine: options\.wholeLine/);
  assert.match(view, /translationLanguage: translationLanguage\(\)/, "translations are asked in the chosen language");
  assert.doesNotMatch(view, /translationLanguage: "English"/, "no fixed English any more");
  assert.match(view, /options\.language === "phone" \? phoneLanguage \|\| "English"/);
  assert.match(view, /setTimeout\(autoTranslateNow, AUTO_TRANSLATE_SETTLE_MS\)/);
  assert.match(view, /autoTried\.has\(trackId\)/, "each song is tried once");
  const spicy = read("src/lyrics-view/spicy-frame.html");
  assert.match(spicy, /classList\.toggle\('ks-whole-line-translations', message\.translationWholeLine === true\)/);
  assert.match(spicy, /html\.ks-whole-line-translations #SpicyLyricsPage[^{]*\.line\.Active \.ks-translation \{/);
  assert.match(read("src/lyrics-view/lyrics-view.css"), /\.lv-options \{/);
});

test("desktop Sync Studio joins short syllables and can keep compound words", () => {
  const panel = read("src/sync-studio/advanced-panel.js");
  assert.match(panel, /A\.joinShortSyllablesIn\(p, sc, rule, options\)/);
  assert.match(panel, /data-field="joinSyllableMs"/, "the syllable rule has its field");
  assert.match(panel, /check\("keepCompounds"/);
  // As sync-studio.test.js loads it: the page's own globals.
  new Function(read("src/sync-studio/sync-studio-shared.js"))();
  const A = globalThis.KineSyncStudio.advanced;
  const u = (text, start, end, joinNext) => ({ text, start, end, ...(joinNext ? { joinNext: true } : {}) });
  const project = { version: 1, title: "t", artist: "a", updatedAt: 0, lines: [{ id: "a", background: false, start: 0, end: 600, words: [u("some", 0, 90, true), u("th", 90, 130, true), u("ing", 130, 300), u("flat", 400, 500, true), u("line", 500, 600)] }] };
  assert.deepEqual(A.joinShortSyllablesIn(project, null, 350, { keepCompounds: true }).project.lines[0].words.map((w) => w.text), ["some", "thing", "flat", "line"]);
  assert.deepEqual(A.joinShortSyllablesIn(project, null, 350).project.lines[0].words.map((w) => w.text), ["something", "flatline"]);
  // "Or a syllable under": the 50 ms "line" joins flat·line; "something" has no syllable that short.
  const uneven = { ...project, lines: [{ ...project.lines[0], words: [u("some", 0, 100, true), u("thing", 100, 300), u("flat", 400, 550, true), u("line", 550, 600)] }] };
  assert.deepEqual(A.joinShortSyllablesIn(uneven, null, { syllableMs: 60 }).project.lines[0].words.map((w) => w.text), ["some", "thing", "flatline"]);
});
