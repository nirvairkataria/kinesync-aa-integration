/* global __dirname */
// Tap-to-seek in the Spotify browser: the target must be measured against the
// progress control's own scale, not an unrelated local media clock.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../lib/spotify-browser.ts'), 'utf8');
const marker = 'export const installBrowserControlScript = String.raw`';
const start = source.indexOf(marker) + marker.length;
const script = source.slice(start, source.indexOf('`;', start));

class FakeInput {
  constructor(attributes) {
    this.type = 'range';
    this.disabled = false;
    this.attributes = attributes;
    this.min = attributes.min ?? '';
    this.max = attributes.max ?? '';
    this.step = attributes.step ?? '';
    this._value = '0';
    this.events = [];
  }
  getAttribute(name) { return this.attributes[name] ?? null; }
  dispatchEvent(event) { this.events.push(event.type); return true; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 300, height: 4 }; }
}
Object.defineProperty(FakeInput.prototype, 'value', {
  get() { return this._value; },
  set(value) { this._value = String(value); },
  configurable: true,
});

function run({ slider, media }) {
  const posted = [];
  const empty = { querySelector: () => null, querySelectorAll: () => [] };
  const progressRoot = { textContent: '0:30 3:23', parentElement: null, querySelector: () => slider, querySelectorAll: () => [] };
  const progressBase = { parentElement: progressRoot, textContent: '', querySelector: () => null, querySelectorAll: () => [] };
  const document = {
    ...empty,
    body: {},
    visibilityState: 'visible',
    addEventListener() {},
    querySelector: (selector) => (selector.includes('playback-progressbar') || selector.includes('Change progress') ? progressBase : null),
  };
  const win = {
    ReactNativeWebView: { postMessage: (raw) => posted.push(JSON.parse(raw)) },
    setTimeout: () => 0,
    clearTimeout() {},
    __spotifyBrowserLabKnownMedia: media,
  };
  class MutationObserver { observe() {} }
  const previous = { HTMLInputElement: globalThis.HTMLInputElement };
  globalThis.HTMLInputElement = FakeInput;
  try {
    new Function('window', 'document', 'navigator', 'performance', 'MutationObserver', 'Date', script)(
      win, document, { mediaSession: null }, { now: () => 1000 }, MutationObserver, Date,
    );
    win.__spotifyBrowserControl({ type: 'seek', positionMs: 60_000 });
  } finally {
    globalThis.HTMLInputElement = previous.HTMLInputElement;
  }
  return posted;
}

// The phone-only player follows the Spotify app through Spotify Connect. The
// web player's own media element can describe something else entirely (here a
// stale 5-second clip). Seeking to 1:00 must not land at the end of the song.
const staleClip = { currentTime: 3, duration: 5, paused: false, ended: false, playbackRate: 1, readyState: 4 };
const msSlider = new FakeInput({ min: '0', max: '203520', step: '5', 'aria-valuemax': '203520' });
run({ slider: msSlider, media: [staleClip] });
assert.equal(Number(msSlider.value), 60_000, `seek to 1:00 on a millisecond-scale slider (got ${msSlider.value})`);
assert.deepEqual(msSlider.events.slice(0, 2), ['input', 'change']);

// A seconds-scale slider (max = 203) maps 60 s to value 60.
const secondsSlider = new FakeInput({ min: '0', max: '203', step: '1', 'aria-valuemax': '203' });
run({ slider: secondsSlider, media: [staleClip] });
assert.equal(Number(secondsSlider.value), 60, `seek to 1:00 on a seconds-scale slider (got ${secondsSlider.value})`);

// Past the end clamps to the end instead of failing.
const endSlider = new FakeInput({ min: '0', max: '203520', step: '5', 'aria-valuemax': '203520' });
const before = endSlider.value;
run({ slider: endSlider, media: [] });
assert.notEqual(endSlider.value, before);

console.log('Spotify browser seek checks passed.');
