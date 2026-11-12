const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createLyricsPopout, visibleBounds, POPOUT_MIN_WIDTH, POPOUT_MIN_HEIGHT } = require('../src/lyricsPopout');

const src = (file) => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');
const display = { workArea: { x: 0, y: 0, width: 1920, height: 1080 } };

class FakeWindow extends EventEmitter {
  static created = [];
  constructor(options) {
    super();
    this.options = options;
    this.bounds = { x: options.x ?? 100, y: options.y ?? 100, width: options.width, height: options.height };
    this.destroyed = false;
    this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, send() {} });
    FakeWindow.created.push(this);
  }
  loadFile(file) { this.loaded = file; }
  isDestroyed() { return this.destroyed; }
  isMinimized() { return false; }
  getBounds() { return this.bounds; }
  show() {} focus() { this.focused = true; } restore() {}
  close() { this.emit('close'); this.destroyed = true; this.emit('closed'); }
}

function popout(root, changes = []) {
  return createLyricsPopout({ BrowserWindow: FakeWindow, screen: { getAllDisplays: () => [display] }, userDataPath: root,
    preloadPath: 'preload.js', htmlPath: 'lyrics-popout.html', iconPath: 'icon.png', onChange: (open) => changes.push(open) });
}

test('the pop-out can be made very small, has no frame, and keeps the main window\'s security settings', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesync-popout-'));
  try {
    const changes = [];
    const lyrics = popout(root, changes);
    const window = lyrics.open();
    assert.equal(window.options.minWidth, POPOUT_MIN_WIDTH);
    assert.equal(window.options.minHeight, POPOUT_MIN_HEIGHT);
    assert.ok(POPOUT_MIN_WIDTH <= 220 && POPOUT_MIN_HEIGHT <= 120, 'small enough for a line or two of lyrics');
    assert.equal(window.options.frame, false);
    assert.deepEqual([window.options.webPreferences.contextIsolation, window.options.webPreferences.sandbox, window.options.webPreferences.nodeIntegration], [true, true, false]);
    assert.equal(window.loaded, 'lyrics-popout.html');
    assert.equal(lyrics.open(), window, 'opening again brings the same window forward');
    assert.equal(window.focused, true);
    assert.deepEqual(changes, [true]);
    // Moved and resized: remembered for next time.
    window.bounds = { x: 300, y: 200, width: 260, height: 140 };
    window.emit('resized');
    window.close();
    assert.deepEqual(changes, [true, false]);
    assert.equal(lyrics.isOpen(), false);
    const reopened = popout(root).open();
    assert.deepEqual([reopened.options.x, reopened.options.y, reopened.options.width, reopened.options.height], [300, 200, 260, 140]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the pop-out opens again with the bridge only if it was open when the bridge quit', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesync-popout-'));
  try {
    FakeWindow.created.length = 0;
    const byHand = popout(root);
    byHand.open().close();
    popout(root).restore();
    assert.equal(FakeWindow.created.length, 1, 'closed by hand: stays closed');
    const quit = popout(root);
    quit.open();
    quit.quitting();
    quit.close();
    popout(root).restore();
    assert.equal(FakeWindow.created.length, 3, 'open when the bridge quit: opens again');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('saved bounds are used only while they are on a screen', () => {
  assert.deepEqual(visibleBounds({ x: 10, y: 10, width: 100, height: 50 }, [display]), { x: 10, y: 10, width: POPOUT_MIN_WIDTH, height: POPOUT_MIN_HEIGHT });
  assert.equal(visibleBounds({ x: 5000, y: 10, width: 400, height: 400 }, [display]), null, 'an unplugged monitor');
  assert.equal(visibleBounds({ x: 'a' }, [display]), null);
  assert.equal(visibleBounds(null, [display]), null);
});

test('the pop-out page has the main window\'s lyrics view, without Focus, and with its own window buttons', () => {
  const ids = (html, from, to) => new Set(Array.from(html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from))).matchAll(/id="([^"]+)"/g), (m) => m[1]));
  const main = ids(src('index.html'), '<section id="lyrics-view"', '</section>');
  const pop = ids(src('lyrics-popout.html'), '<section id="lyrics-view"', '</section>');
  for (const id of main) {
    if (id === 'lv-focus' || id === 'lv-popout') continue;
    assert.ok(pop.has(id), `lyrics-popout.html is missing #${id}`);
  }
  for (const id of ['lv-dock-back', 'lv-close', 'lv-minimize', 'lv-fullscreen']) assert.ok(pop.has(id), id);
  assert.ok(!pop.has('lv-focus') && !pop.has('lv-popout'));
  assert.ok(main.has('lv-popout'), 'the main window has Pop out');
  const page = src('lyrics-popout.html');
  assert.match(page, /<body class="lyrics-popout lyrics-mode">/);
  for (const script of ['lyrics-view/lyrics-shared.js', 'lyrics-view/kawarp.js', 'lyrics-view/lyrics-view.js']) assert.ok(page.includes(`src="${script}"`), script);
  const css = src('lyrics-view/lyrics-popout.css');
  assert.match(css, /-webkit-app-region: drag/, 'the frameless window is dragged by its header');
  assert.match(css, /@media \(max-height: 180px\), \(max-width: 300px\)/, 'a tiny window shows the lyrics alone');
  assert.match(css, /\.lyrics-view\.lv-idle \.lv-window-buttons \{\s+opacity: 0;/, 'the window buttons fade while the cursor is away');
});

test('the main process sends lyrics to the pop-out and takes its commands', () => {
  const index = src('index.js');
  assert.match(index, /lyricsPopout\.webContents\(\)\?\.send\(channel, packet\)/);
  assert.match(index, /event\.sender !== mainWindow\.webContents && event\.sender !== lyricsPopout\.webContents\(\)/);
  assert.match(index, /BrowserWindow\.fromWebContents\(event\.sender\)/, 'Pin on top pins the window that asked');
  assert.match(index, /"lyrics-view:window:minimize", \(event\) => \{\s+const popout = lyricsPopout\.window\(\);\s+if \(!popout \|\| event\.sender !== popout\.webContents\) return false;/, 'only the pop-out minimizes itself');
  assert.match(index, /popout\.setFullScreen\(Boolean\(on\)\)/);
  const view = src('lyrics-view/lyrics-view.js');
  const css = src('lyrics-view/lyrics-popout.css');
  assert.match(view, /const popout = document\.body\.classList\.contains\("lyrics-popout"\)/);
  assert.ok(!/prefs\.fontScale = 0\.85/.test(view), 'the pop-out no longer starts with smaller text');
  assert.match(view, /const FONT_KEY = "kinesync\.lyricsView\.fontScale";/, 'one text size for both windows');
  assert.match(view, /window\.addEventListener\("storage", \(event\) => \{\s+if \(event\.key !== FONT_KEY\) return;/, 'A− and A+ in one window resize the other');
  assert.match(view, /const MIN_FONT_SCALE = 0\.8;\s+const MAX_FONT_SCALE = 2\.6;/);
  assert.match(view, /fontScaleRange: \[MIN_FONT_SCALE, MAX_FONT_SCALE\]/, 'the AMLL style gets the desktop range too');
  for (const frame of ['amll-frame.html', 'spicy-frame.html']) {
    const html = src(`lyrics-view/${frame}`);
    assert.match(html, /--ks-font-scale: var\(--ks-desktop-font-scale\) !important;/, `${frame} uses the size asked for, within the range`);
    assert.match(html, /document\.documentElement\.style\.setProperty\('--ks-desktop-font-scale', scale\);\s+\}\s+if \(!window\.KineSyncLyrics\) return;\s+window\.KineSyncLyrics\.receive\(message\);/, `${frame} sets the size before the renderer measures`);
    assert.match(html, /if \(resized && document\.querySelector\('\.kinesync-amll-player'\)\) \{/, `${frame} lays AMLL lines out again after a new size`);
  }
  // The header is the main window's size: no smaller artwork, title or artist in the pop-out.
  for (const rule of [/^\.lyrics-popout \.lv-art-wrap \{/m, /^\.lyrics-popout \.lv-title \{/m, /^\.lyrics-popout \.lv-artist \{/m, /^\.lyrics-popout \.lv-album \{/m]) {
    assert.ok(!rule.test(css), `${rule} is gone`);
  }
  assert.match(css, /\.lv-tools > :not\(#lv-smaller\):not\(#lv-larger\)/, 'a tiny window keeps text size (and the window buttons, which are outside the tools)');
});
