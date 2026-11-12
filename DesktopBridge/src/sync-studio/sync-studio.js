"use strict";

/*
 * Sync Studio's window. Everything that decides a timing is the phone app's
 * own code, bundled into sync-studio-shared.js (window.KineSyncStudio): the
 * engine's edits, the undo history and the session controller (Start / Commit
 * / End, "Last G: End", "Hold: End", moving between lines, rewinding). This
 * file only gives that controller the song (Spotify through the bridge, or an
 * audio file), keeps drafts and settings in this window's storage, draws the
 * lines and maps the keyboard.
 */
(() => {
  const K = window.KineSyncStudio;
  const api = window.bridgeSyncStudio;
  const $ = (id) => document.getElementById(id);
  if (!K || !api) return;

  // ---- Drafts and settings (this window's storage; the phone keeps its own) ----

  const DRAFTS_KEY = "kinesync_sync_studio_drafts_v2";
  const SETTINGS_KEY = "kinesync_sync_studio_settings_v1";
  const MAX_DRAFTS = 5;
  const readJson = (key) => {
    try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
  };
  const writeJson = (key, value) => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: the session still works */ }
  };
  const validDraft = (draft) => draft && draft.version === 1 && Array.isArray(draft.lines) && draft.lines.length > 0;
  let draftCount = 0;
  const withDraftId = (project) => (project.id ? project : { ...project, id: `d${Date.now().toString(36)}${(draftCount++).toString(36)}` });
  let drafts = (Array.isArray(readJson(DRAFTS_KEY)) ? readJson(DRAFTS_KEY) : []).filter(validDraft).map(withDraftId).slice(0, MAX_DRAFTS);
  const saveDrafts = () => writeJson(DRAFTS_KEY, drafts);
  const rememberDraft = (project) => {
    const saved = withDraftId(project);
    drafts = [saved, ...drafts.filter((draft) => draft.id !== saved.id)].slice(0, MAX_DRAFTS);
    saveDrafts();
  };
  const discardDraft = (id) => {
    drafts = drafts.filter((draft) => draft.id !== id);
    saveDrafts();
  };

  // Slide mode is a touch gesture: the desktop always taps.
  let settings = { ...K.normalizeSyncStudioSettings(readJson(SETTINGS_KEY)), wordMethod: "tap" };
  const updateSettings = (patch) => {
    settings = { ...settings, ...patch, wordMethod: "tap" };
    writeJson(SETTINGS_KEY, settings);
    render();
  };

  // ---- The song: Spotify through the bridge, or an audio file ----

  /** Spotify's position, from the same playback packets the lyrics view gets. */
  const spotify = { position: 0, at: 0, playing: false, durationMs: 0, track: null, seekHold: null };
  /** After a seek, Spotify may report the old position for a moment: keep the seek. */
  const SEEK_HOLD_MS = 2500;
  const RESYNC_MS = 300;
  const spotifyPosition = () => {
    const position = spotify.position + (spotify.playing ? Date.now() - spotify.at : 0);
    return Math.max(0, spotify.durationMs > 0 ? Math.min(position, spotify.durationMs) : position);
  };
  const applyPlayback = (packet) => {
    if (!packet) return;
    const capturedAt = Number(packet.timestamp || packet.capturedAtMs || 0) || Date.now();
    const next = Math.max(0, Number(packet.positionMs || 0)) + (packet.isPlaying ? Math.max(0, Date.now() - capturedAt) : 0);
    const trackChanged = String(packet.trackId || "") !== String(spotify.track?.trackId || "");
    spotify.track = packet;
    spotify.durationMs = Math.max(0, Number(packet.durationMs || 0));
    const hold = spotify.seekHold;
    if (hold && !trackChanged && Date.now() - hold.at < SEEK_HOLD_MS && Math.abs(next - spotifyPosition()) > 1200) return;
    spotify.seekHold = null;
    if (trackChanged || Boolean(packet.isPlaying) !== spotify.playing || Math.abs(next - spotifyPosition()) > RESYNC_MS) {
      spotify.position = next;
      spotify.at = Date.now();
      spotify.playing = Boolean(packet.isPlaying);
    }
    if (trackChanged) renderStart();
    renderMatch();
  };

  const audio = new Audio();
  audio.preservesPitch = true;
  /** An audio file playing instead of Spotify: exact timing, and it can be slowed down. */
  let local = null;

  const player = {
    position: () => (local ? audio.currentTime * 1000 : spotifyPosition()),
    seek(positionMs) {
      const target = Math.max(0, Math.round(positionMs));
      if (local) { audio.currentTime = target / 1000; return; }
      api.command({ type: "playback:seek", positionMs: target });
      spotify.position = target;
      spotify.at = Date.now();
      spotify.seekHold = { at: Date.now() };
    },
    play() {
      if (local) { if (audio.paused) void audio.play().catch(() => {}); return; }
      if (!spotify.playing) {
        api.command({ type: "playback:playPause" });
        spotify.position = spotifyPosition();
        spotify.at = Date.now();
        spotify.playing = true;
      }
    },
    isPlaying: () => (local ? !audio.paused : spotify.playing),
    toggle() {
      if (local) { if (audio.paused) void audio.play().catch(() => {}); else audio.pause(); return; }
      spotify.position = spotifyPosition();
      spotify.at = Date.now();
      spotify.playing = !spotify.playing;
      api.command({ type: "playback:playPause" });
    },
    durationMs: () => (local ? (Number.isFinite(audio.duration) ? audio.duration * 1000 : 0) : spotify.durationMs),
  };

  const openAudioFile = (file) => {
    if (!file) return;
    closeAudioFile();
    // Spotify stops, so only the file is heard.
    if (spotify.playing) player.toggle();
    local = { name: file.name, url: URL.createObjectURL(file) };
    audio.src = local.url;
    audio.playbackRate = 1;
    $("rate").value = "1";
    render();
  };
  const closeAudioFile = () => {
    if (!local) return;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    URL.revokeObjectURL(local.url);
    local = null;
    render();
  };

  // ---- The session: the app's own controller ----

  const history = K.createStudioHistory({ save: rememberDraft });
  let pendingScroll = null;
  const controller = K.createStudioController({
    history,
    player,
    settings: () => settings,
    onShowRow: (index) => { pendingScroll = index; },
  });
  history.subscribe(() => render());
  controller.subscribe(() => render());

  const project = () => history.project();
  const songTrack = () => {
    const playing = spotify.track;
    return playing ? { id: playing.trackId, title: playing.title, spotifyTrackId: playing.spotifyTrackId } : null;
  };

  const openProject = (next) => {
    const opened = withDraftId(next);
    controller.openProject(opened, { wasDraft: drafts.some((draft) => draft.id === opened.id) });
    pendingScroll = controller.getState().cursor;
  };

  const leave = (keep) => {
    const result = history.close({ keep });
    if (result && result.remember) rememberDraft(result.remember);
    else if (result && result.discard) discardDraft(result.discard);
    closeAudioFile();
    controller.setMode("edit");
    render();
  };

  // ---- Drawing ----

  const escape = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const clock = (ms, tenths = false) => {
    if (!Number.isFinite(ms) || ms < 0) ms = 0;
    const minutes = Math.floor(ms / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    const rest = tenths ? `.${Math.floor((ms % 1000) / 100)}` : "";
    return `${minutes}:${String(seconds).padStart(2, "0")}${rest}`;
  };
  const stamp = (ms) => (ms == null ? "" : `${clock(ms)}.${String(Math.floor((ms % 1000) / 10)).padStart(2, "0")}`);

  /**
   * One line's units as spans. Tap mode marks the unit being sung (blue), the
   * one Start or Commit starts next (underlined) and the picked one (gold);
   * `at` (the preview) lights units by the song position instead.
   */
  const unitsHtml = (line, { marks = false, focus = null, at = null } = {}) => {
    if (line.instrumental) return "♪ Instrumental";
    const next = marks && focus == null ? K.nextUntimedWord(line) : -1;
    return line.words.map((word, i) => {
      const singing = word.start != null && word.end == null;
      let kind = "";
      if (at != null) kind = word.start != null && word.start <= at ? "lit" : "";
      else if (marks && i === focus) kind = "picked";
      else if (marks && singing) kind = "singing";
      else if (i === next) kind = "next";
      else if (word.start != null && word.end != null) kind = "done";
      const separator = K.unitSeparator(line, i);
      return `<span class="unit ${kind}" data-unit="${i}">${escape(word.text.trim())}</span>${separator === "·" ? '<span class="unit sep">·</span>' : escape(separator)}`;
    }).join("");
  };

  const lineClasses = (line, i, cursor, playing) => ["line",
    i === cursor ? "current" : "", i === playing ? "playing" : "",
    line.background ? "adlib" : "", line.instrumental ? "instrumental" : "",
    line.flagged ? "flagged" : "", line.oppositeAligned ? "duet" : ""].filter(Boolean).join(" ");

  let lastLinesKey = "";
  const renderLines = (current, state) => {
    const preview = state.mode === "preview";
    const at = preview ? player.position() : null;
    const playing = preview ? K.lineAtTime(current, at) : -1;
    const key = preview ? `p${playing}:${current.lines[playing]?.words.filter((word) => word.start != null && word.start <= at).length ?? 0}` : "";
    // The preview redraws only when the playing line or its lit words change.
    if (preview && key === lastLinesKey && renderLines.project === current) return;
    lastLinesKey = key;
    renderLines.project = current;
    $("lines").innerHTML = current.lines.map((line, i) => `<div class="${lineClasses(line, i, preview ? -1 : state.cursor, playing)}" data-index="${i}">
      <span class="line-time">${line.instrumental ? stamp(line.start) : stamp(K.rowStart(line))}</span>
      <span class="line-text">${unitsHtml(line, { marks: !preview && i === state.cursor && state.stage === "words", focus: state.focus, at: preview && i === playing ? at : null })}</span>
    </div>`).join("");
    const scrollTo = preview ? playing : pendingScroll;
    if (scrollTo != null && scrollTo >= 0) {
      $("lines").querySelector(`[data-index="${scrollTo}"]`)?.scrollIntoView({ block: "center", behavior: preview ? "smooth" : "auto" });
    }
    pendingScroll = null;
  };

  /** What the pad says about the highlighted line (the phone's hints). */
  const tapHint = (line, focus) => {
    const word = (i) => `“${line.words[i].text.trim()}”`;
    if (focus != null && line.words[focus]) {
      const picked = line.words[focus];
      return picked.start != null && picked.end == null
        ? `Fixing ${word(focus)}: Commit or End when it ends. Click it to let go.`
        : `Fixing ${word(focus)}: Start when it starts. Click it to let go.`;
    }
    const next = K.nextUntimedWord(line);
    const open = K.openUnit(line);
    const done = line.words.length > 0 && next < 0 && line.words.at(-1)?.end != null;
    if (done) return "Already synced. Start or Commit syncs it again from the first word.";
    if (open >= 0) {
      if (next >= 0) return `Singing ${word(open)}: Commit when ${word(next)} starts (it is underlined), End if there is a pause first.`;
      return settings.lastCommitEnds
        ? `Singing ${word(open)}, the last word: End or Commit when it ends.`
        : `Singing ${word(open)}, the last word: End when it ends, or Commit if the next line starts right away.`;
    }
    return next < 0 ? "End when the line ends." : `Start (or Commit) when ${word(next)} starts.`;
  };

  const renderPad = (current, state) => {
    const line = current.lines[state.cursor];
    const preview = state.mode === "preview";
    $("pad").hidden = preview;
    $("preview-pad").hidden = !preview;
    if (preview || !line) return;
    const words = state.stage === "words";
    const instrumental = words && line.instrumental;
    $("pad-line").className = ["pad-line", line.background ? "adlib" : "", line.instrumental ? "instrumental" : ""].filter(Boolean).join(" ");
    $("pad-line").innerHTML = unitsHtml(line, { marks: words, focus: state.focus });
    $("word-keys").hidden = !words || instrumental;
    $("instrumental-keys").hidden = !instrumental;
    $("line-keys").hidden = words;
    $("word-tools").hidden = !words;
    $("line-tools").hidden = words;
    $("paste-line").disabled = !state.clip;
    $("hint").textContent = !words
      ? (line.background ? "Ad-libs get their timing in Words. Pick a main line, then press F when it starts and H when the singing pauses."
        : "Press F when this line starts. H marks a pause after the line being sung.")
      : instrumental ? "Press F when the instrumental break starts." : tapHint(line, state.focus);
    $("legend").textContent = words
      ? `F Start · G Commit · H End${settings.holdEnds ? " (or hold F / G)" : ""} · R restart line · ↑ ↓ lines · K play · ← → 2 s · P preview · Ctrl+Z undo`
      : "F line starts · H pause · ↑ ↓ lines · K play · ← → 2 s · Ctrl+C / X / V lines · Ctrl+Z undo";
  };

  const renderMatch = () => {
    const current = project();
    if (!current) return;
    const match = local ? { ok: true, playing: local.name } : K.songMatches(current, songTrack());
    const node = $("song-match");
    node.textContent = local ? `Syncing against ${local.name}`
      : match.ok ? (match.playing ? `Spotify is playing it` : "") : match.playing ? `Spotify is playing “${match.playing}”, not this song` : "Play this song on Spotify, or open an audio file of it";
    node.classList.toggle("song-match-warning", !match.ok);
  };

  const renderSettings = () => {
    $("set-last-commit").textContent = `Last G: ${settings.lastCommitEnds ? "End" : "Carry"}`;
    $("set-last-commit").setAttribute("aria-pressed", String(settings.lastCommitEnds));
    $("set-hold").textContent = `Hold: ${settings.holdEnds ? "End" : "Off"}`;
    $("set-hold").setAttribute("aria-pressed", String(settings.holdEnds));
    $("set-rewind").textContent = `Rewind: ${settings.autoRewind ? "On" : "Off"}`;
    $("set-rewind").setAttribute("aria-pressed", String(settings.autoRewind));
    if (document.activeElement !== $("set-offset")) $("set-offset").value = String(settings.tapOffsetMs);
    $("set-lead-in").value = String(settings.leadInMs);
    $("syllable-language").value = settings.syllableLanguage;
  };

  let renderQueued = false;
  function render() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      const current = project();
      const state = controller.getState();
      $("start").hidden = Boolean(current);
      $("editor").hidden = !current;
      if (!current) { renderStart(); return; }
      $("song-title").textContent = [current.title || "Untitled", current.artist].filter(Boolean).join(" · ");
      $("undo").disabled = !history.canUndo();
      $("redo").disabled = !history.canRedo();
      for (const button of $("stage").querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.stage === state.stage));
      $("stage").hidden = state.mode === "preview";
      $("preview").setAttribute("aria-pressed", String(state.mode === "preview"));
      $("audio-name").textContent = local ? local.name : "Spotify";
      $("rate").hidden = !local;
      $("use-spotify").hidden = !local;
      $("open-audio").textContent = local ? "Another file…" : "Audio file…";
      renderSettings();
      renderMatch();
      renderLines(current, state);
      renderPad(current, state);
      const notice = $("notice");
      notice.hidden = !state.notice;
      notice.textContent = state.notice;
    });
  }

  // The song clock: time, seek bar, and the preview's lit words.
  let seeking = false;
  const frame = () => {
    const current = project();
    if (current) {
      const position = player.position();
      const duration = player.durationMs() || current.durationMs || 0;
      $("elapsed").textContent = clock(position, true);
      $("duration").textContent = clock(duration);
      if (!seeking) $("seek").value = String(duration > 0 ? Math.round((position / duration) * 1000) : 0);
      $("play-icon").innerHTML = player.isPlaying() ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z" />' : '<path d="M8 5v14l11-7z" />';
      if (controller.getState().mode === "preview") renderLines(current, controller.getState());
    }
    requestAnimationFrame(frame);
  };

  // Notices clear themselves.
  let noticeTimer = 0;
  let shownNotice = "";
  controller.subscribe(() => {
    const { notice } = controller.getState();
    if (notice === shownNotice) return;
    shownNotice = notice;
    clearTimeout(noticeTimer);
    if (notice) noticeTimer = setTimeout(() => controller.setNotice(""), 3500);
  });
  const say = (text) => controller.setNotice(text);

  // ---- The start screen ----

  let currentLyrics = null;
  function renderStart() {
    const playing = spotify.track;
    $("current-song").textContent = playing?.title ? [playing.title, playing.artist].filter(Boolean).join(" · ") : "Waiting for Spotify…";
    const lyrics = currentLyrics && String(currentLyrics.trackId || "") === String(playing?.trackId || "") ? currentLyrics.lyrics || [] : [];
    $("current-lyrics").textContent = lyrics.length
      ? `${lyrics.length} lines of lyrics loaded. Syncing them keeps their text, and lines already timed show their timing.`
      : playing?.title ? "No lyrics are loaded for this song. Paste them below." : "";
    $("start-current").disabled = !lyrics.length;
    if (!$("paste-title").value && playing?.title) $("paste-title").placeholder = playing.title;
    if (!$("paste-artist").value && playing?.artist) $("paste-artist").placeholder = playing.artist;
    $("start-paste").disabled = !$("paste-text").value.trim();
    $("drafts-card").hidden = !drafts.length;
    $("drafts").innerHTML = drafts.map((draft) => {
      const stats = K.progress(draft);
      return `<li class="draft" data-id="${escape(draft.id)}">
        <div class="draft-text"><p class="song-name">${escape(draft.title || "Untitled")}</p>
          <p class="muted">${escape([draft.artist, `${stats.wordTimed} of ${stats.lines} lines word-synced`].filter(Boolean).join(" · "))}</p></div>
        <button type="button" class="chip" data-action="discard">Remove</button>
        <button type="button" class="chip accent" data-action="open">Continue</button>
      </li>`;
    }).join("");
  }

  const metaOfPlaying = () => {
    const playing = spotify.track || {};
    const spotifyTrackId = /^[A-Za-z0-9]{22}$/.test(String(playing.spotifyTrackId || "")) ? playing.spotifyTrackId
      : /^[A-Za-z0-9]{22}$/.test(String(playing.trackId || "")) ? playing.trackId : undefined;
    return { title: String(playing.title || ""), artist: String(playing.artist || ""), album: String(playing.album || "") || undefined,
      spotifyTrackId, trackId: playing.trackId ? String(playing.trackId) : undefined, durationMs: Number(playing.durationMs) || undefined };
  };

  $("start-current").addEventListener("click", () => {
    const lyrics = currentLyrics?.lyrics || [];
    if (!lyrics.length) return;
    openProject(K.projectFromLyrics(lyrics, metaOfPlaying()));
  });
  $("paste-text").addEventListener("input", () => { $("start-paste").disabled = !$("paste-text").value.trim(); });
  $("start-paste").addEventListener("click", () => {
    const text = $("paste-text").value;
    if (!text.trim()) return;
    const playing = metaOfPlaying();
    const title = $("paste-title").value.trim();
    const artist = $("paste-artist").value.trim();
    // Typed a different song: it is not the one playing.
    const typed = (title && title !== playing.title) || (artist && artist !== playing.artist);
    const meta = typed ? { title: title || playing.title, artist: artist || playing.artist } : playing;
    openProject(K.projectFromPlainText(text, meta));
    $("paste-text").value = "";
  });
  $("drafts").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    const id = button?.closest(".draft")?.dataset.id;
    const draft = drafts.find((entry) => entry.id === id);
    if (!draft) return;
    if (button.dataset.action === "open") openProject(draft);
    else { discardDraft(id); renderStart(); }
  });

  // ---- The editor's buttons ----

  const leaveDialog = $("leave-dialog");
  $("back").addEventListener("click", () => {
    if (history.isDirty()) leaveDialog.showModal();
    else leave(true);
  });
  $("leave-cancel").addEventListener("click", () => leaveDialog.close());
  $("leave-discard").addEventListener("click", () => { leaveDialog.close(); leave(false); });
  $("leave-keep").addEventListener("click", () => { leaveDialog.close(); leave(true); });

  $("undo").addEventListener("click", () => history.undo());
  $("redo").addEventListener("click", () => history.redo());
  $("stage").addEventListener("click", (event) => {
    const stage = event.target.closest("button[data-stage]")?.dataset.stage;
    const current = project();
    if (!stage || !current) return;
    controller.setStage(stage);
    const target = K.nextIndexToSync(current, -1, stage);
    if (target >= 0) { controller.moveCursor(target); pendingScroll = target; }
    render();
  });

  /** The local file plays at normal speed in the preview, and syncing gets its speed back. */
  let editRate = null;
  const openPreview = () => {
    editRate = local ? audio.playbackRate : null;
    if (local) audio.playbackRate = 1;
    controller.setMode("preview");
    lastLinesKey = "";
  };
  const backToEdit = () => {
    controller.backToEdit();
    if (editRate != null && local) audio.playbackRate = editRate;
    editRate = null;
  };
  $("preview").addEventListener("click", () => (controller.getState().mode === "preview" ? backToEdit() : openPreview()));
  $("back-to-edit").addEventListener("click", backToEdit);
  /** Preview fixes: move the line being sung (or its first word), and hear it again. */
  $("preview-pad").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-nudge]");
    const current = project();
    if (!button || !current) return;
    const row = K.lineAtTime(current, player.position());
    if (row < 0) return;
    const ms = Number(button.dataset.ms);
    history.apply((p) => (button.dataset.nudge === "line" ? K.shiftLine(p, row, ms) : K.nudgeFirstWord(p, row, ms)));
    controller.goTo(row, true);
    lastLinesKey = "";
  });

  $("save").addEventListener("click", async () => {
    const current = project();
    if (!current) return;
    const lyrics = K.lyricsFromProject(current);
    if (!lyrics.length) { say("Nothing to save yet: sync at least one line first."); return; }
    const track = { id: current.trackId, title: current.title || "Untitled", artist: current.artist, album: current.album,
      durationMs: current.durationMs || 0, spotifyTrackId: current.spotifyTrackId };
    const result = await api.saveToVault(track, lyrics).catch((error) => ({ ok: false, error: String(error?.message || error) }));
    if (!result?.ok) { say(result?.error || "Could not save to the vault."); return; }
    // What is in the vault is now the version leaving can go back to.
    history.markSaved();
    say(result.switched ? "Saved to your vault. KineSync now plays your sync for this song." : "Saved to your vault. Vault sync takes it to your phone.");
  });

  $("export").addEventListener("change", async (event) => {
    const choice = event.target.value;
    event.target.value = "";
    const current = project();
    if (!choice || !current) return;
    const lyrics = K.lyricsFromProject(current);
    if (!lyrics.length) { say("Nothing to export yet: sync at least one line first."); return; }
    const track = { title: current.title, artist: current.artist, album: current.album, durationMs: current.durationMs || 0, spotifyTrackId: current.spotifyTrackId };
    const options = choice === "ttml" ? { format: "ttml", lyrics, track }
      : { format: "lrc", track, body: K.lyricsToLrc(lyrics, { timing: choice.slice(4), adLibs: "lines", title: current.title, artist: current.artist, album: current.album, durationMs: current.durationMs }) };
    const result = await api.exportFile(options).catch((error) => ({ ok: false, error: String(error?.message || error) }));
    if (result?.ok) say(`Exported to ${result.filePath}`);
    else if (!result?.canceled) say(result?.error || "Could not export.");
  });

  $("set-last-commit").addEventListener("click", () => updateSettings({ lastCommitEnds: !settings.lastCommitEnds }));
  $("set-hold").addEventListener("click", () => updateSettings({ holdEnds: !settings.holdEnds }));
  $("set-rewind").addEventListener("click", () => updateSettings({ autoRewind: !settings.autoRewind }));
  $("set-offset").addEventListener("change", (event) => {
    const value = Math.max(-1000, Math.min(1000, Math.round(Number(event.target.value) || 0)));
    updateSettings({ tapOffsetMs: value });
  });
  $("set-lead-in").addEventListener("change", (event) => updateSettings({ leadInMs: Number(event.target.value) }));
  $("syllable-language").innerHTML = K.SYLLABLE_LANGUAGES.map((entry) => `<option value="${escape(entry.id)}">${escape(entry.label)}</option>`).join("");
  $("syllable-language").addEventListener("change", (event) => updateSettings({ syllableLanguage: event.target.value }));
  $("guess-syllables").addEventListener("click", () => {
    let words = 0;
    history.apply((p) => { const result = K.guessSongSyllables(p, settings.syllableLanguage); words = result.words; return result.project; });
    say(words ? `Split ${words} word${words === 1 ? "" : "s"} into syllables. Undo puts them back.` : "No words to split: they are one syllable each, or already split.");
  });

  // The song.
  $("play").addEventListener("click", () => player.toggle());
  $("seek").addEventListener("input", () => { seeking = true; });
  $("seek").addEventListener("change", (event) => {
    seeking = false;
    const duration = player.durationMs() || project()?.durationMs || 0;
    if (duration > 0) player.seek((Number(event.target.value) / 1000) * duration);
  });
  $("open-audio").addEventListener("click", () => $("audio-file").click());
  $("audio-file").addEventListener("change", (event) => { openAudioFile(event.target.files?.[0]); event.target.value = ""; });
  $("use-spotify").addEventListener("click", closeAudioFile);
  $("rate").addEventListener("change", (event) => { if (local) audio.playbackRate = Number(event.target.value) || 1; });

  // The lines: click one to go to it.
  $("lines").addEventListener("click", (event) => {
    const row = event.target.closest(".line");
    if (!row || controller.getState().mode === "preview") return;
    controller.goTo(Number(row.dataset.index));
  });
  // The pad: click a unit to fix just it.
  $("pad-line").addEventListener("click", (event) => {
    const unit = event.target.closest(".unit[data-unit]");
    if (!unit || controller.getState().stage !== "words") return;
    controller.pickUnit(Number(unit.dataset.unit));
  });

  // ---- Keys: the three tap keys, by keyboard or by mouse ----

  /** The key whose press "Hold: End" is waiting on: only its own release lets go. */
  let heldKey = null;
  const press = (key) => {
    const state = controller.getState();
    const current = project();
    if (!current || state.mode !== "edit") return;
    const line = current.lines[state.cursor];
    if (state.stage === "lines") {
      if (key === "f") controller.tapLineStart();
      else if (key === "h") controller.tapPause();
      return;
    }
    if (line?.instrumental) { if (key === "f" || key === "g") controller.tapInstrumental(); return; }
    if (key === "f") { controller.tapStartKey(); heldKey = "f"; }
    else if (key === "g") { controller.tapCommitKey(); heldKey = "g"; }
    else if (key === "h") controller.tapEndKey();
    flashKey(key, true);
  };
  const release = (key) => {
    flashKey(key, false);
    if (key !== heldKey) return;
    heldKey = null;
    controller.releaseKey();
  };
  const flashKey = (key, down) => document.querySelector(`.key[data-key="${key}"]`)?.classList.toggle("down", down);

  for (const button of document.querySelectorAll(".key[data-key]")) {
    const key = button.dataset.key;
    button.addEventListener("pointerdown", (event) => { event.preventDefault(); button.setPointerCapture?.(event.pointerId); press(key); });
    button.addEventListener("pointerup", () => release(key));
    button.addEventListener("pointercancel", () => release(key));
  }
  $("tap-line").addEventListener("click", () => controller.tapLineStart());
  $("tap-pause").addEventListener("click", () => controller.tapPause());
  $("tap-instrumental").addEventListener("click", () => controller.tapInstrumental());
  $("restart-line").addEventListener("click", () => controller.restartTapLine());
  const stepLine = (by) => {
    const current = project();
    if (!current) return;
    const target = Math.max(0, Math.min(current.lines.length - 1, controller.getState().cursor + by));
    controller.goTo(target);
    pendingScroll = target;
  };
  $("previous-line").addEventListener("click", () => stepLine(-1));
  $("next-line").addEventListener("click", () => stepLine(1));
  $("copy-line").addEventListener("click", () => controller.copyLine());
  $("cut-line").addEventListener("click", () => controller.cutLine());
  $("paste-line").addEventListener("click", () => controller.pasteLine());

  const typing = (target) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
    && !(target instanceof HTMLInputElement && (target.type === "range" || target.type === "button"));

  // The keys are for tapping: a clicked button or a picked option gives the focus back,
  // so F, G, H and Space never go to it.
  document.addEventListener("click", (event) => {
    const button = event.target.closest?.("button");
    if (button && !button.closest("dialog")) button.blur();
  });
  document.addEventListener("change", (event) => {
    if (event.target instanceof HTMLSelectElement) event.target.blur();
  });
  $("set-offset").addEventListener("keydown", (event) => { if (event.key === "Enter") event.target.blur(); });

  document.addEventListener("keydown", (event) => {
    if (!project() || leaveDialog.open || typing(event.target)) return;
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    const state = controller.getState();
    let handled = true;
    if (command && key === "z") { if (event.shiftKey) history.redo(); else history.undo(); }
    else if (command && key === "y") history.redo();
    else if (command && state.stage === "lines" && state.mode === "edit" && !window.getSelection()?.toString() && ["c", "x", "v"].includes(key)) {
      if (key === "c") controller.copyLine(); else if (key === "x") controller.cutLine(); else controller.pasteLine();
    }
    else if (command || event.altKey) handled = false;
    // Holding a key down repeats it: one press is one tap.
    else if (event.repeat && ["f", "g", "h", " "].includes(key)) handled = true;
    else if (key === "f" || key === "g" || key === "h") press(key);
    else if (key === " " && state.stage === "words" && project().lines[state.cursor]?.instrumental) controller.tapInstrumental();
    else if (key === " " && state.stage === "lines") controller.tapLineStart();
    else if (key === "r" && state.stage === "words" && state.mode === "edit") controller.restartTapLine();
    else if (key === "k") player.toggle();
    else if (key === "arrowleft" || key === "arrowright") player.seek(player.position() + (key === "arrowleft" ? -1 : 1) * (event.shiftKey ? 5000 : 2000));
    else if ((key === "arrowup" || key === "arrowdown") && state.mode === "edit") stepLine(key === "arrowup" ? -1 : 1);
    else if (key === "p") { if (state.mode === "preview") backToEdit(); else openPreview(); }
    else if (key === "escape" && state.mode === "preview") backToEdit();
    else if (key === "escape" && state.focus != null) controller.dropFocus();
    else handled = false;
    if (handled) event.preventDefault();
  });
  document.addEventListener("keyup", (event) => {
    const key = event.key.toLowerCase();
    if (key === "f" || key === "g" || key === "h") release(key);
  });
  // Leaving the window mid-hold: no release will come, so nothing is ended.
  window.addEventListener("blur", () => {
    heldKey = null;
    for (const key of ["f", "g", "h"]) flashKey(key, false);
  });

  // ---- Start ----

  api.onPlayback(applyPlayback);
  api.onLyrics((packet) => { currentLyrics = packet; renderStart(); });
  void api.getCurrent().then((current) => {
    if (current?.playback) applyPlayback(current.playback);
    if (current?.lyrics) currentLyrics = current.lyrics;
    renderStart();
  }).catch(() => renderStart());
  audio.addEventListener("ended", render);
  render();
  requestAnimationFrame(frame);
})();
