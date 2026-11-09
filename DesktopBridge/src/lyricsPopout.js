"use strict";

const fs = require("node:fs");
const path = require("node:path");

/** The pop-out can be made this small: a line or two of lyrics. */
const POPOUT_MIN_WIDTH = 220;
const POPOUT_MIN_HEIGHT = 120;
const POPOUT_DEFAULT = { width: 420, height: 560 };
const STATE_FILE = "lyrics-popout.json";

/** Saved bounds are used only while they still show on a screen (a monitor may have been unplugged). */
function visibleBounds(bounds, displays) {
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return null;
  const onScreen = displays.some(({ workArea: area }) =>
    bounds.x < area.x + area.width - 40 && bounds.x + bounds.width > area.x + 40 &&
    bounds.y < area.y + area.height - 20 && bounds.y + bounds.height > area.y);
  return onScreen ? {
    x: Math.round(bounds.x), y: Math.round(bounds.y),
    width: Math.max(POPOUT_MIN_WIDTH, Math.round(bounds.width)), height: Math.max(POPOUT_MIN_HEIGHT, Math.round(bounds.height)),
  } : null;
}

/**
 * The lyrics in their own window (lyrics-popout.html): frameless, resizable
 * down to 220 × 120, remembering where it was and whether it was open when
 * the bridge last quit. It gets the same lyrics and playback packets as the
 * main window's lyrics view.
 */
function createLyricsPopout({ BrowserWindow, screen, userDataPath, preloadPath, htmlPath, iconPath, onChange = () => {} }) {
  const stateFile = path.join(userDataPath, STATE_FILE);
  let window = null;
  let quitting = false;

  const readState = () => {
    try { return JSON.parse(fs.readFileSync(stateFile, "utf8")) || {}; } catch { return {}; }
  };
  const writeState = (change) => {
    try { fs.writeFileSync(stateFile, JSON.stringify({ ...readState(), ...change })); } catch { /* only a convenience */ }
  };

  const open = () => {
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      return window;
    }
    const saved = visibleBounds(readState().bounds, screen ? screen.getAllDisplays() : []);
    window = new BrowserWindow({
      ...(saved || POPOUT_DEFAULT),
      minWidth: POPOUT_MIN_WIDTH,
      minHeight: POPOUT_MIN_HEIGHT,
      frame: false,
      backgroundColor: "#0A0B11",
      title: "Lyrics",
      icon: iconPath,
      webPreferences: {
        preload: preloadPath,
        backgroundThrottling: false,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event, url) => {
      if (!String(url || "").startsWith("file://")) event.preventDefault();
    });
    const remember = () => {
      // The size to come back to: not a minimized or full screen one.
      if (window && !window.isDestroyed() && !window.isMinimized() && !window.isFullScreen?.()) writeState({ bounds: window.getBounds() });
    };
    window.on("resized", remember);
    window.on("moved", remember);
    // The page's full screen button follows the window, however full screen changes.
    const tellFullScreen = (on) => { if (window && !window.isDestroyed()) window.webContents.send("lyrics-view:window:fullscreen-changed", on); };
    window.on("enter-full-screen", () => tellFullScreen(true));
    window.on("leave-full-screen", () => tellFullScreen(false));
    window.on("close", () => {
      remember();
      // Closed by hand: it stays closed. Closed by quitting: it opens again next time.
      if (!quitting) writeState({ open: false });
    });
    window.on("closed", () => {
      window = null;
      onChange(false);
    });
    window.loadFile(htmlPath);
    writeState({ open: true });
    onChange(true);
    return window;
  };

  return {
    open,
    close() {
      if (window && !window.isDestroyed()) window.close();
    },
    isOpen: () => Boolean(window && !window.isDestroyed()),
    /** The pop-out's page, if open (to send it lyrics and playback). */
    webContents: () => (window && !window.isDestroyed() ? window.webContents : null),
    window: () => (window && !window.isDestroyed() ? window : null),
    /** Opens it again if it was open when the bridge last quit. */
    restore() {
      if (readState().open) open();
    },
    /** The app is quitting: closing now does not count as closing it by hand. */
    quitting() {
      quitting = true;
    },
  };
}

module.exports = { createLyricsPopout, visibleBounds, POPOUT_MIN_WIDTH, POPOUT_MIN_HEIGHT };
