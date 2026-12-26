/**
 * The desktop lyrics view. The lyrics are drawn by the app's own web renderers
 * (spicy-frame.html and amll-frame.html, generated from ExpoLyrics), in an
 * iframe that gets the same messages the app's WebView gets. Lyrics, playback
 * and commands go through the bridge exactly as they do for the phone.
 */
(function () {
  "use strict";

  const api = window.bridgeLyricsView;
  const shared = window.KineSyncLyricsShared;
  const view = document.getElementById("lyrics-view");
  if (!api || !shared || !view) return;

  const $ = (id) => document.getElementById(id);
  const frame = $("lv-frame");
  // The lyrics in their own window (lyrics-popout.html) instead of a page of the bridge window.
  const popout = document.body.classList.contains("lyrics-popout");
  const navLink = $("nav-lyrics");
  // The pop-out keeps its own style, text size and pin, so a small window can have small text.
  const PREFS_KEY = popout ? "kinesync.lyricsView.popout" : "kinesync.lyricsView";
  const FRAMES = { spicy: "lyrics-view/spicy-frame.html", amll: "lyrics-view/amll-frame.html" };
  // A new anchor only restarts the renderer's clock when it moves this far from where it is.
  const RESYNC_THRESHOLD_MS = 250;
  // After a seek from this view, Spotify reports the old position for a moment.
  // Hold the new position until it catches up (or this long passes).
  const SEEK_HOLD_MS = 3000;
  const SEEK_SETTLED_MS = 1500;
  // Controls fade out this long after the cursor leaves the window.
  const IDLE_HIDE_MS = 400;

  // The detector sends artwork as an https/data URL or as bare base64 (see index.html's normalizeBridgeArtworkUri).
  const normalizeArtwork = (value) => {
    const trimmed = String(value || "").trim();
    if (!trimmed) return "";
    if (/^https?:\/\//i.test(trimmed) || /^data:image\//i.test(trimmed)) return trimmed;
    const compact = trimmed.replace(/\s+/g, "");
    if (compact.length < 256 || !/^[A-Za-z0-9+/=]+$/.test(compact)) return "";
    const mime = compact.startsWith("iVBORw0KGgo") ? "image/png" : compact.startsWith("UklGR") ? "image/webp" : "image/jpeg";
    return `data:${mime};base64,${compact}`;
  };

  // A desktop window is wider than a phone: the lyrics start a little larger than in the app.
  const DEFAULT_PREFS = { style: "spicy", fontScale: 1.25, translate: true, pinned: false, focus: false, open: false };
  const readPrefs = () => {
    try {
      return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  };
  const prefs = readPrefs();
  // The pop-out is always showing; Focus belongs to the main window.
  if (popout) Object.assign(prefs, { open: true, focus: false });

  // One text size for the main window and the pop-out: A− and A+ in either
  // change both. It starts as the main window's own size from before.
  const FONT_KEY = "kinesync.lyricsView.fontScale";
  const MIN_FONT_SCALE = 0.8;
  const MAX_FONT_SCALE = 2.6;
  const clampFontScale = (scale) => Math.round(Math.max(MIN_FONT_SCALE, Math.min(MAX_FONT_SCALE, Number(scale) || DEFAULT_PREFS.fontScale)) * 100) / 100;
  const readFontScale = () => {
    try {
      const shared = localStorage.getItem(FONT_KEY);
      if (shared != null) return clampFontScale(shared);
      return clampFontScale(JSON.parse(localStorage.getItem("kinesync.lyricsView") || "{}").fontScale);
    } catch {
      return DEFAULT_PREFS.fontScale;
    }
  };
  prefs.fontScale = readFontScale();
  const savePrefs = () => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Preferences are a convenience; the view works without them.
    }
  };

  // ---- This fork's lyrics options (the Options menu): one set for the main window and the pop-out ----

  const OPTIONS_KEY = "kinesync.lyricsView.options";
  const PHONE_LANGUAGE_KEY = "kinesync.lyricsView.phoneTranslationLanguage";
  const DEFAULT_OPTIONS = { autoTranslate: "off", language: "phone", wholeLine: false, joinMs: 0, joinSyllableMs: 0 };
  const MAX_JOIN_MS = 2000;
  // Like the phone's "Translate automatically": wait for the lyrics to settle, then translate once per song.
  const AUTO_TRANSLATE_SETTLE_MS = 2000;
  const LANGUAGES = Array.isArray(shared.TRANSLATION_LANGUAGES) ? shared.TRANSLATION_LANGUAGES : ["English"];
  const clampJoin = (value) => {
    const ms = Math.round(Number(value));
    return Number.isFinite(ms) && ms > 0 ? Math.min(ms, MAX_JOIN_MS) : 0;
  };
  const readOptions = () => {
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(OPTIONS_KEY) || "{}") || {}; } catch { stored = {}; }
    const options = { ...DEFAULT_OPTIONS, ...stored };
    if (!["off", "hindi-urdu", "not-english"].includes(options.autoTranslate)) options.autoTranslate = "off";
    if (options.language !== "phone" && !LANGUAGES.includes(options.language)) options.language = "phone";
    options.wholeLine = options.wholeLine === true;
    options.joinMs = clampJoin(options.joinMs);
    options.joinSyllableMs = clampJoin(options.joinSyllableMs);
    return options;
  };
  let options = readOptions();
  const saveOptions = () => {
    try { localStorage.setItem(OPTIONS_KEY, JSON.stringify(options)); } catch { /* the options still apply here */ }
  };
  let phoneLanguage = (() => {
    try { return localStorage.getItem(PHONE_LANGUAGE_KEY) || ""; } catch { return ""; }
  })();
  /** The language translations are asked in: the phone's (as it last said), or the one picked here. */
  const translationLanguage = () => (options.language === "phone" ? phoneLanguage || "English" : options.language);

  const state = {
    open: false,
    ready: false,
    playback: null,
    lyrics: null,
    // Song clock: position at a wall-clock moment, moving while playing.
    anchorPositionMs: 0,
    anchorAt: 0,
    playing: false,
    durationMs: 0,
    trackId: "",
    autoFollow: true,
    resumeSignal: 0,
    seeking: false,
    // The detector only includes artwork when it changes, so keep the last one per song.
    artwork: "",
    seekHold: null,
  };

  const position = () => Math.max(0, Math.min(state.durationMs || Infinity,
    state.anchorPositionMs + (state.playing ? Date.now() - state.anchorAt : 0)));

  const formatTime = (ms) => {
    const total = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  };

  // ---- Talking to the renderer ----

  const send = (payload) => {
    if (state.ready && frame.contentWindow) frame.contentWindow.postMessage({ kinesyncLyricsHost: payload }, "*");
  };

  // Lyrics for another song (the last one, while the next one's are still
  // being found) are not shown: the view waits with an empty screen, as the app does.
  const currentLyrics = () => {
    const packet = state.lyrics;
    if (!packet) return null;
    const lyricsTrack = String(packet.trackId || "");
    return lyricsTrack && state.trackId && lyricsTrack !== state.trackId ? null : packet;
  };

  const sendLyrics = () => {
    const packet = currentLyrics();
    const original = Array.isArray(packet?.lyrics) ? packet.lyrics : [];
    // The "Join syllables" settings, as the phone shows them (display only). Line indices stay the same.
    const lyrics = (options.joinMs || options.joinSyllableMs) && typeof shared.joinShortSyllablesInLyrics === "function"
      ? shared.joinShortSyllablesInLyrics(original, { wordMs: options.joinMs, syllableMs: options.joinSyllableMs })
      : original;
    const source = String(packet?.source || "");
    const metadata = packet?.metadata || {};
    const exact = source.toLowerCase().includes("spicy-lyrics-syllable");
    const lines = prefs.style === "amll"
      ? lyrics.map((line) => shared.toAmllWebLine(line))
      : lyrics.map((line) => shared.toSpicyWebLine(line, exact));
    send({
      type: "setLyrics",
      lines,
      timingMode: shared.detectLyricsTimingMode(lyrics, source),
      emptyTitle: metadata.instrumental ? "This song is an instrumental" : "No synced lyrics yet",
      emptySub: packet?.statusMessage || (state.trackId ? `Source: ${source || "unavailable"}` : "Play a song in Spotify"),
      songwriters: metadata.credits?.songwriters || [],
      attribution: metadata.attribution,
      lastLyricEndTime: lyrics.length ? Number(lyrics[lyrics.length - 1]?.lineEndTime || 0) : 0,
      spicyLyricsStartTime: lyrics.find((line) => Number.isFinite(line.spicyLyricsStartTime))?.spicyLyricsStartTime,
    });
  };

  const sendOptions = () => {
    send({
      type: "options",
      showTranslatedText: prefs.translate,
      // This fork: the Spicy style lights each translation with its line (spicy-frame.html).
      translationWholeLine: options.wholeLine,
      tapToSeekEnabled: true,
      landscapeMode: false,
      fontScale: prefs.fontScale,
      // The AMLL style keeps the phone's narrower range unless told otherwise.
      fontScaleRange: [MIN_FONT_SCALE, MAX_FONT_SCALE],
      selectedKeys: {},
      autoFollowEnabled: state.autoFollow,
      resumeAutoFollowSignal: state.resumeSignal,
    });
  };

  const sendSync = (force = false) => {
    send({
      type: "sync",
      active: state.open && !document.hidden,
      positionMs: position(),
      previewPositionMs: null,
      isPlaying: state.open && !document.hidden && state.playing,
      durationMs: state.durationMs,
      force,
    });
  };

  const sendAll = () => {
    sendLyrics();
    sendOptions();
    sendSync(true);
  };

  // ---- Controls hide while the cursor is outside the window ----

  let idleTimer = 0;
  const showControls = () => {
    clearTimeout(idleTimer);
    view.classList.remove("lv-idle");
  };
  const hideControlsSoon = () => {
    clearTimeout(idleTimer);
    // Moving from the lyrics frame onto the page shows them again before this fires.
    idleTimer = setTimeout(() => view.classList.add("lv-idle"), IDLE_HIDE_MS);
  };
  // The lyrics run under the dock; it covers exactly its own height.
  const dock = view.querySelector(".lv-dock");
  new ResizeObserver(() => {
    // The pop-out hides its dock entirely when tiny: then the lyrics run to the bottom.
    if (dock.offsetHeight || popout) view.style.setProperty("--lv-dock-height", `${dock.offsetHeight}px`);
  }).observe(dock);
  document.addEventListener("mousemove", showControls);
  document.documentElement.addEventListener("mouseleave", hideControlsSoon);
  window.addEventListener("blur", () => {
    // Focus moved into the lyrics frame: the cursor is still over the window.
    if (document.activeElement !== frame) hideControlsSoon();
  });

  window.addEventListener("message", (event) => {
    if (event.source === frame.contentWindow && event.data?.kinesyncLyricsPointer) {
      if (event.data.kinesyncLyricsPointer === "leave") hideControlsSoon();
      else showControls();
      return;
    }
    if (event.source !== frame.contentWindow || typeof event.data?.kinesyncLyricsFrame !== "string") return;
    let message;
    try {
      message = JSON.parse(event.data.kinesyncLyricsFrame);
    } catch {
      return;
    }
    if (message.type === "ready") {
      if (!state.ready) {
        state.ready = true;
        sendAll();
      }
      return;
    }
    if (message.type === "autoFollowChange") {
      state.autoFollow = Boolean(message.enabled);
      $("lv-resume").hidden = state.autoFollow;
      return;
    }
    if (message.type === "linePress") {
      const line = currentLyrics()?.lyrics?.[Number(message.index)];
      if (line) seekTo(Number(line.lineStartTime) || 0);
      return;
    }
    if (message.type === "creditsPress") {
      const ms = Number(message.positionMs);
      if (Number.isFinite(ms) && ms >= 0) seekTo(ms);
    }
  });

  const loadFrame = () => {
    state.ready = false;
    frame.src = FRAMES[prefs.style] || FRAMES.spicy;
  };
  // Pages that never say "ready" still get their state once loaded.
  frame.addEventListener("load", () => {
    if (!state.ready) {
      state.ready = true;
      sendAll();
    }
  });

  // ---- Playback and lyrics from the bridge ----

  const backdrop = window.KineSyncKawarp?.createKawarp($("lv-backdrop-canvas"), $("lv-backdrop-fallback"));

  const applyPlayback = (packet) => {
    if (!packet) return;
    const trackChanged = String(packet.trackId || "") !== state.trackId;
    const capturedAt = Number(packet.timestamp || packet.capturedAtMs || 0) || Date.now();
    const nextPosition = Math.max(0, Number(packet.positionMs || 0)) + (packet.isPlaying ? Math.max(0, Date.now() - capturedAt) : 0);
    // Spotify still reporting the position from before a seek here: keep the seek.
    const hold = state.seekHold;
    if (hold && !trackChanged) {
      if (Date.now() - hold.at < SEEK_HOLD_MS && Math.abs(nextPosition - (hold.target + (Date.now() - hold.at))) > SEEK_SETTLED_MS) {
        const heldArtwork = typeof packet.artworkUrl === "string" ? normalizeArtwork(packet.artworkUrl) : "";
        if (heldArtwork && heldArtwork !== state.artwork) {
          state.artwork = heldArtwork;
          renderArtwork();
        }
        return;
      }
      state.seekHold = null;
    }
    const drift = Math.abs(nextPosition - position());
    const playChanged = Boolean(packet.isPlaying) !== state.playing;
    state.playback = packet;
    state.trackId = String(packet.trackId || "");
    state.durationMs = Math.max(0, Number(packet.durationMs || 0));
    if (trackChanged) state.artwork = "";
    const artwork = typeof packet.artworkUrl === "string" ? normalizeArtwork(packet.artworkUrl) : "";
    const artworkChanged = Boolean(artwork) && artwork !== state.artwork;
    if (artworkChanged) state.artwork = artwork;
    if (trackChanged || playChanged || drift > RESYNC_THRESHOLD_MS || !state.anchorAt) {
      state.anchorPositionMs = nextPosition;
      state.anchorAt = Date.now();
      state.playing = Boolean(packet.isPlaying);
      sendSync(trackChanged || drift > RESYNC_THRESHOLD_MS);
    }
    if (trackChanged) {
      renderTrack();
      sendLyrics();
      renderStatus();
      scheduleAutoTranslate();
    } else if (artworkChanged) renderArtwork();
    backdrop?.setPlaying(state.open && state.playing);
    renderPlayState();
  };

  const applyLyrics = (packet) => {
    if (!packet) return;
    state.lyrics = packet;
    sendLyrics();
    renderStatus();
    scheduleAutoTranslate();
  };

  // "Translate automatically", as on the phone (lib/auto-translate): once per song, in the window showing the lyrics.
  const autoTried = new Set();
  let autoTimer = 0;
  const hasTranslations = (packet) => Boolean(packet?.lyrics?.some((line) => line.translatedText || line.backgroundTranslatedText));
  const requestTranslation = () => {
    api.command({ type: "lyrics:refresh", immediateTranslation: true, translationLanguage: translationLanguage() });
  };
  const autoTranslateNow = () => {
    autoTimer = 0;
    const packet = currentLyrics();
    const trackId = state.trackId;
    if (!state.open || !trackId || autoTried.has(trackId) || options.autoTranslate === "off" || typeof shared.shouldAutoTranslate !== "function") return;
    if (!packet?.lyrics?.length || hasTranslations(packet)) return;
    if (!shared.shouldAutoTranslate(packet.lyrics, options.autoTranslate, translationLanguage())) return;
    autoTried.add(trackId);
    if (!prefs.translate) {
      prefs.translate = true;
      savePrefs();
      $("lv-translate").setAttribute("aria-pressed", "true");
      sendOptions();
    }
    requestTranslation();
  };
  function scheduleAutoTranslate() {
    clearTimeout(autoTimer);
    autoTimer = options.autoTranslate === "off" ? 0 : setTimeout(autoTranslateNow, AUTO_TRANSLATE_SETTLE_MS);
  }

  const renderTrack = () => {
    const packet = state.playback || {};
    $("lv-title").textContent = packet.title || "Waiting for Spotify...";
    $("lv-artist").textContent = packet.artist || "";
    $("lv-album").textContent = packet.album || "";
    renderArtwork();
    state.autoFollow = true;
    $("lv-resume").hidden = true;
  };

  const renderArtwork = () => {
    const art = $("lv-art");
    if (state.artwork) {
      art.src = state.artwork;
      art.hidden = false;
    } else {
      art.removeAttribute("src");
      art.hidden = true;
    }
    backdrop?.setArtwork(state.artwork);
  };

  const renderPlayState = () => {
    const playButton = $("lv-play");
    playButton.setAttribute("aria-label", state.playing ? "Pause" : "Play");
    $("lv-play-icon").innerHTML = state.playing
      ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z" />'
      : '<path d="M8 5v14l11-7z" />';
  };

  const renderStatus = () => {
    const packet = currentLyrics();
    const count = Array.isArray(packet?.lyrics) ? packet.lyrics.length : 0;
    $("lv-status").textContent = count ? `${packet.source || "lyrics"} · ${count} lines` : packet?.statusMessage || "";
    const translated = Boolean(packet?.lyrics?.some((line) => line.translatedText || line.backgroundTranslatedText));
    $("lv-translate").title = translated ? "Show translations" : "Translate these lyrics";
  };

  // Position text and the progress bar, a few times a second while open.
  let progressTimer = 0;
  const renderProgress = () => {
    const now = position();
    $("lv-elapsed").textContent = formatTime(now);
    $("lv-duration").textContent = formatTime(state.durationMs);
    if (!state.seeking) {
      const seek = $("lv-seek");
      const fraction = state.durationMs ? Math.min(1, now / state.durationMs) : 0;
      seek.value = String(Math.round(fraction * 1000));
      seek.style.setProperty("--lv-progress", `${fraction * 100}%`);
    }
  };
  const runProgress = () => {
    clearInterval(progressTimer);
    progressTimer = state.open && !document.hidden ? setInterval(renderProgress, 250) : 0;
    renderProgress();
  };

  // ---- Commands ----

  const seekTo = (ms) => {
    const target = Math.max(0, Math.floor(ms));
    api.command({ type: "playback:seek", positionMs: target });
    state.seekHold = { target, at: Date.now() };
    state.anchorPositionMs = target;
    state.anchorAt = Date.now();
    state.autoFollow = true;
    state.resumeSignal += 1;
    $("lv-resume").hidden = true;
    sendOptions();
    sendSync(true);
    renderProgress();
  };

  $("lv-play").addEventListener("click", () => api.command({ type: "playback:playPause" }));
  $("lv-next").addEventListener("click", () => api.command({ type: "playback:next" }));
  $("lv-previous").addEventListener("click", () => api.command({ type: "playback:previous" }));
  const seekInput = $("lv-seek");
  seekInput.addEventListener("input", () => {
    state.seeking = true;
    const fraction = Number(seekInput.value) / 1000;
    seekInput.style.setProperty("--lv-progress", `${fraction * 100}%`);
    $("lv-elapsed").textContent = formatTime(fraction * state.durationMs);
  });
  seekInput.addEventListener("change", () => {
    state.seeking = false;
    if (state.durationMs) seekTo((Number(seekInput.value) / 1000) * state.durationMs);
  });

  $("lv-resume").addEventListener("click", () => {
    state.autoFollow = true;
    state.resumeSignal += 1;
    $("lv-resume").hidden = true;
    sendOptions();
  });

  $("lv-source").addEventListener("change", (event) => {
    api.command({ type: "lyrics:refresh", preferredSource: event.target.value });
  });

  const styleButtons = Array.from(view.querySelectorAll("[data-style]"));
  const renderStyle = () => styleButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.style === prefs.style)));
  styleButtons.forEach((button) => button.addEventListener("click", () => {
    if (prefs.style === button.dataset.style) return;
    prefs.style = button.dataset.style;
    savePrefs();
    renderStyle();
    loadFrame();
  }));

  const translateButton = $("lv-translate");
  translateButton.addEventListener("click", () => {
    prefs.translate = !prefs.translate;
    savePrefs();
    translateButton.setAttribute("aria-pressed", String(prefs.translate));
    // Like the app's translate button: ask for translations when the lyrics have none yet.
    const translated = currentLyrics()?.lyrics?.some((line) => line.translatedText || line.backgroundTranslatedText);
    if (prefs.translate && !translated && state.trackId) requestTranslation();
    sendOptions();
  });

  const setFontScale = (scale) => {
    prefs.fontScale = clampFontScale(scale);
    try { localStorage.setItem(FONT_KEY, String(prefs.fontScale)); } catch { /* the size still changes here */ }
    savePrefs();
    sendOptions();
  };
  // Changed in the other window (the main window and the pop-out share their storage).
  window.addEventListener("storage", (event) => {
    if (event.key !== FONT_KEY) return;
    const next = readFontScale();
    if (next === prefs.fontScale) return;
    prefs.fontScale = next;
    sendOptions();
  });
  $("lv-smaller").addEventListener("click", () => setFontScale(prefs.fontScale - 0.1));
  $("lv-larger").addEventListener("click", () => setFontScale(prefs.fontScale + 0.1));

  const pinButton = $("lv-pin");
  const applyPin = async (pinned) => {
    try {
      prefs.pinned = Boolean(await api.setPinned(pinned));
    } catch {
      prefs.pinned = false;
    }
    savePrefs();
    pinButton.setAttribute("aria-pressed", String(prefs.pinned));
  };
  pinButton.addEventListener("click", () => void applyPin(!prefs.pinned));

  const focusButton = $("lv-focus");
  const setFocus = (focus) => {
    if (!focusButton) return;
    prefs.focus = Boolean(focus) && state.open;
    document.body.classList.toggle("lyrics-focus", prefs.focus);
    window.KineSyncWindowChrome?.setHidden(prefs.focus);
    focusButton.setAttribute("aria-pressed", String(prefs.focus));
    savePrefs();
  };
  focusButton?.addEventListener("click", () => setFocus(!prefs.focus));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && prefs.focus) setFocus(false);
  });

  // ---- The Options menu (this fork) ----

  const optionsButton = document.createElement("button");
  optionsButton.type = "button";
  optionsButton.className = "lv-chip";
  optionsButton.id = "lv-options";
  optionsButton.textContent = "Options";
  optionsButton.title = "Translation and syllable options";
  optionsButton.setAttribute("aria-expanded", "false");
  optionsButton.setAttribute("aria-controls", "lv-options-panel");
  translateButton.insertAdjacentElement("afterend", optionsButton);
  const panel = document.createElement("div");
  panel.id = "lv-options-panel";
  panel.className = "lv-options";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Lyrics options");
  const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  panel.innerHTML = `
    <label class="lv-option"><span>Translate automatically</span>
      <select id="lv-opt-auto" class="lv-select">
        <option value="off">Off</option><option value="hindi-urdu">Hindi and Urdu songs</option><option value="not-english">Songs not in English</option>
      </select></label>
    <label class="lv-option"><span>Translate into</span>
      <select id="lv-opt-language" class="lv-select"><option value="phone" id="lv-opt-language-phone"></option>
        ${LANGUAGES.map((language) => `<option value="${escapeHtml(language)}">${escapeHtml(language)}</option>`).join("")}
      </select></label>
    <label class="lv-option lv-option-check"><input type="checkbox" id="lv-opt-whole-line" /><span>Translations light up with their line (Spicy)</span></label>
    <label class="lv-option"><span>Join syllables less than</span>
      <span class="lv-option-row"><input type="number" id="lv-opt-join" class="lv-select" min="0" max="${MAX_JOIN_MS}" step="10" placeholder="Off" /> ms</span></label>
    <p class="lv-option-hint">A word sung in less than this is shown whole, so auto-split lrc.red words light up cleanly. Empty or 0 is off. Try 300.</p>
    <label class="lv-option"><span>Also join if a syllable is under</span>
      <span class="lv-option-row"><input type="number" id="lv-opt-join-syllable" class="lv-select" min="0" max="${MAX_JOIN_MS}" step="10" placeholder="Off" /> ms</span></label>
    <p class="lv-option-hint">Syllables shorter than this join a neighbour in their word, and longer ones stay (dis·gus·ting with two flashing syllables becomes disgus·ting). Empty or 0 is off. Try 120.</p>`;
  // Floats under the Options button, over the lyrics (its place is set when it opens).
  view.appendChild(panel);
  const autoSelect = panel.querySelector("#lv-opt-auto");
  const languageSelect = panel.querySelector("#lv-opt-language");
  const wholeLineBox = panel.querySelector("#lv-opt-whole-line");
  const joinInput = panel.querySelector("#lv-opt-join");
  const joinSyllableInput = panel.querySelector("#lv-opt-join-syllable");
  const renderOptions = () => {
    autoSelect.value = options.autoTranslate;
    panel.querySelector("#lv-opt-language-phone").textContent = `Same as the phone (${phoneLanguage || "not known yet, English"})`;
    languageSelect.value = options.language;
    wholeLineBox.checked = options.wholeLine;
    if (document.activeElement !== joinInput) joinInput.value = options.joinMs ? String(options.joinMs) : "";
    if (document.activeElement !== joinSyllableInput) joinSyllableInput.value = options.joinSyllableMs ? String(options.joinSyllableMs) : "";
  };
  const changeOptions = (next) => {
    const before = options;
    options = { ...options, ...next };
    saveOptions();
    renderOptions();
    if (before.wholeLine !== options.wholeLine) sendOptions();
    if (before.joinMs !== options.joinMs || before.joinSyllableMs !== options.joinSyllableMs) sendLyrics();
    if (before.autoTranslate !== options.autoTranslate || before.language !== options.language) scheduleAutoTranslate();
  };
  autoSelect.addEventListener("change", () => changeOptions({ autoTranslate: autoSelect.value }));
  languageSelect.addEventListener("change", () => changeOptions({ language: languageSelect.value }));
  wholeLineBox.addEventListener("change", () => changeOptions({ wholeLine: wholeLineBox.checked }));
  joinInput.addEventListener("change", () => changeOptions({ joinMs: clampJoin(joinInput.value) }));
  joinSyllableInput.addEventListener("change", () => changeOptions({ joinSyllableMs: clampJoin(joinSyllableInput.value) }));
  const showPanel = (show) => {
    panel.hidden = !show;
    optionsButton.setAttribute("aria-expanded", String(show));
    optionsButton.setAttribute("aria-pressed", String(show));
    if (!show) return;
    renderOptions();
    const button = optionsButton.getBoundingClientRect();
    panel.style.top = `${Math.round(button.bottom + 8)}px`;
    panel.style.right = `${Math.max(8, Math.round(window.innerWidth - button.right))}px`;
  };
  optionsButton.addEventListener("click", () => showPanel(panel.hidden));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) showPanel(false);
  });
  document.addEventListener("pointerdown", (event) => {
    if (!panel.hidden && !panel.contains(event.target) && event.target !== optionsButton) showPanel(false);
  });
  // Changed in the other window (the main window and the pop-out share their storage).
  window.addEventListener("storage", (event) => {
    if (event.key === OPTIONS_KEY) changeOptions(readOptions());
    if (event.key === PHONE_LANGUAGE_KEY) { phoneLanguage = event.newValue || ""; renderOptions(); }
  });
  const applySettings = (settings) => {
    const language = String(settings?.phoneTranslationLanguage || "");
    if (!language || language === phoneLanguage) return;
    phoneLanguage = language;
    try { localStorage.setItem(PHONE_LANGUAGE_KEY, language); } catch { /* still known in this window */ }
    renderOptions();
  };
  api.onSettings?.(applySettings);

  // ---- Showing and hiding the view ----

  const otherNavLinks = () => Array.from(document.querySelectorAll(".nav-link")).filter((link) => link !== navLink);

  const open = (show) => {
    state.open = Boolean(show);
    view.hidden = !state.open;
    document.body.classList.toggle("lyrics-mode", state.open);
    navLink?.classList.toggle("is-active", state.open);
    if (state.open) otherNavLinks().forEach((link) => link.classList.remove("is-active"));
    prefs.open = state.open;
    if (!state.open) setFocus(false);
    else savePrefs();
    if (state.open && !frame.src) loadFrame();
    backdrop?.setVisible(state.open);
    backdrop?.setPlaying(state.open && state.playing);
    sendSync(true);
    runProgress();
  };

  // ---- The pop-out window ----

  // Main window: while the lyrics are popped out, Lyrics brings that window forward instead.
  let poppedOut = false;
  const popOut = () => {
    if (state.open) open(false);
    void api.popOut?.();
  };
  $("lv-popout")?.addEventListener("click", popOut);
  if (!popout) {
    api.onPopoutChanged?.((isOpen) => {
      poppedOut = Boolean(isOpen);
      if (poppedOut && state.open) open(false);
    });
  }
  // Pop-out window: back to the main window's Lyrics page, or close.
  $("lv-dock-back")?.addEventListener("click", () => void api.closePopout?.({ showInWindow: true }));
  $("lv-close")?.addEventListener("click", () => void api.closePopout?.({ showInWindow: false }));
  // The frameless pop-out's own minimize and full screen buttons.
  $("lv-minimize")?.addEventListener("click", () => void api.minimizeWindow?.());
  const fullscreenButton = $("lv-fullscreen");
  const showFullScreen = (on) => {
    fullscreenButton?.setAttribute("aria-pressed", String(Boolean(on)));
    fullscreenButton?.setAttribute("aria-label", on ? "Leave full screen" : "Full screen");
    if (fullscreenButton) fullscreenButton.title = on ? "Leave full screen (Esc)" : "Full screen (Esc to leave)";
  };
  const setFullScreen = async (on) => {
    try { showFullScreen(await api.setFullScreen?.(on)); } catch { /* the button stays as it was */ }
  };
  fullscreenButton?.addEventListener("click", () => void setFullScreen(fullscreenButton.getAttribute("aria-pressed") !== "true"));
  if (popout) {
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && fullscreenButton?.getAttribute("aria-pressed") === "true") void setFullScreen(false);
    });
    // Full screen can also end outside the button (the system's own shortcut).
    api.onFullScreenChange?.(showFullScreen);
  }
  api.onShowInWindow?.(() => { if (!popout) open(true); });

  navLink?.addEventListener("click", () => {
    if (poppedOut) { popOut(); return; }
    open(true);
  });
  // Any other section leaves the lyrics (capture: before its own scroll handler runs).
  document.querySelector(".nav-list")?.addEventListener("click", (event) => {
    const link = event.target.closest?.(".nav-link");
    if (link && link !== navLink && state.open) open(false);
  }, true);
  document.addEventListener("visibilitychange", () => {
    backdrop?.setVisible(state.open && !document.hidden);
    sendSync(true);
    runProgress();
  });

  // A failed command (a seek Spotify refused, for example) and seek results show in the status line for a while.
  let lastCommandStatus = "";
  let commandNoticeTimer = 0;
  window.bridgeStatus?.onStatus((status) => {
    const message = String(status?.commandStatus || "");
    if (message === lastCommandStatus) return;
    lastCommandStatus = message;
    // Failures, and every seek result (so a seek that Spotify ignores is visible).
    if (!/failed|^seek/i.test(message)) return;
    clearTimeout(commandNoticeTimer);
    $("lv-status").textContent = message;
    commandNoticeTimer = setTimeout(renderStatus, 8000);
  });

  api.onPlayback(applyPlayback);
  api.onLyrics(applyLyrics);
  void api.getCurrent().then((current) => {
    applySettings(current);
    if (current?.playback) applyPlayback(current.playback);
    if (current?.lyrics) applyLyrics(current.lyrics);
  });

  renderStyle();
  renderPlayState();
  translateButton.setAttribute("aria-pressed", String(prefs.translate));
  if (prefs.pinned) void applyPin(true);
  if (popout) open(true);
  else if (prefs.open) {
    open(true);
    if (prefs.focus) setFocus(true);
  }
  // Main window: the lyrics may already be (or come back) in their own window.
  if (!popout) void api.isPoppedOut?.().then((isOpen) => { poppedOut = Boolean(isOpen); if (poppedOut && state.open) open(false); });
})();
