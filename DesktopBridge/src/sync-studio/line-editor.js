"use strict";

/*
 * Sync Studio's line editor, as on the phone (hold a line there): the line
 * menu, editing its text, its start and end, each word's spelling and timing,
 * and splitting words into syllables. Every edit is the app's own engine
 * function (window.KineSyncStudio), applied as one undo step through the
 * project history; this file is only the desktop's dialog around them.
 *
 * sync-studio.js creates it with the session it edits:
 *   window.KineSyncStudioLineEditor.create({ K, history, controller, player, say, settings, updateSettings, escape })
 */
(() => {
  const NUDGES = [-250, -100, 100, 250];
  const nudgeLabel = (ms) => `${ms < 0 ? "−" : "+"}${(Math.abs(ms) / 1000).toFixed(2)}`;
  /** m:ss.cc, as the phone shows and reads times. */
  const formatTime = (ms) => {
    if (ms == null || !Number.isFinite(ms)) return "–";
    const total = Math.max(0, ms) / 1000;
    const minutes = Math.floor(total / 60);
    return `${minutes}:${(total - minutes * 60).toFixed(2).padStart(5, "0")}`;
  };

  function create({ K, history, controller, player, say, settings, updateSettings, escape }) {
    const dialog = document.getElementById("line-dialog");
    const body = document.getElementById("line-dialog-body");
    /** What is open: the view, the line, and the view's own place (picked word, syllable cursor). */
    let view = null;
    /** "Words": link start and end, kept while the window is open (as on the phone). */
    let linked = false;
    let rangeTimer = 0;

    const project = () => history.project();
    const row = () => (view ? project()?.lines[view.index] : null);
    const apply = (edit) => history.apply(edit);

    /** "Hear it": play exactly a stretch of the song, then pause. */
    const playRange = (start, end) => {
      clearTimeout(rangeTimer);
      player.seek(start);
      player.play();
      rangeTimer = setTimeout(() => { if (player.isPlaying()) player.toggle(); }, Math.max(200, end - start + 150));
    };

    const button = (action, label, { cls = "chip", disabled = false, title = "", data = "" } = {}) =>
      `<button type="button" class="${cls}" data-action="${action}" ${data} ${disabled ? "disabled" : ""} ${title ? `title="${escape(title)}"` : ""}>${label}</button>`;
    const item = (action, label, extra = "") => `<button type="button" class="menu-item${extra}" data-action="${action}">${label}</button>`;

    /** A time: nudges either side, and the time itself, which can be typed (like 1:23.45). */
    const timeField = (field, label, value) => `<div class="time-field">
      <span class="time-label">${label}</span>
      <div class="time-row">
        ${NUDGES.slice(0, 2).map((ms) => button("nudge", nudgeLabel(ms), { disabled: value == null, data: `data-field="${field}" data-ms="${ms}"` })).join("")}
        <input type="text" class="time-input" data-field="${field}" value="${escape(value == null ? "" : formatTime(value))}" placeholder="1:23.45" aria-label="${label}" />
        ${NUDGES.slice(2).map((ms) => button("nudge", nudgeLabel(ms), { disabled: value == null, data: `data-field="${field}" data-ms="${ms}"` })).join("")}
      </div>
    </div>`;

    const title = (line) => (line.instrumental ? "♪ Instrumental" : escape(K.lineText(line)));

    // ---- The views ----

    const renderMenu = (line, index) => {
      const instrumental = Boolean(line.instrumental);
      const stage = controller.getState().stage;
      return `<h2>${title(line)}</h2>
        <div class="row-left">${button("shift", "Line −50 ms", { data: 'data-ms="-50"' })}${button("shift", "Line +50 ms", { data: 'data-ms="50"' })}</div>
        <div class="menu">
          ${item("edit-text", instrumental ? "Turn into a lyric line" : "Edit text")}
          ${K.canBeDuet(line) ? item("duet", line.oppositeAligned ? "Back to the main singer" : "Duet: sung by the other singer") : ""}
          ${instrumental ? "" : item("adlib", line.background ? "Make it a main line" : "Make it an ad-lib (small, background)")}
          ${stage === "lines" || instrumental || !line.words.length ? item("timing", "Adjust timing") : item("words", "Adjust words (timing, spelling)")}
          ${!instrumental && line.words.length ? item("syllables", "Split syllables") : ""}
          ${item("add-line", "Add a line below")}
          ${item("add-adlib", "Add an ad-lib below")}
          ${item("add-instrumental", "Add an instrumental break below")}
          ${line.flagged ? item("unflag", "Clear the fix mark") : ""}
          ${instrumental ? "" : item("redo-words", "Redo this line's words")}
          ${item("delete", "Delete line", " danger")}
        </div>
        <div class="row">${button("close", "Done", { cls: "button primary" })}</div>`;
    };

    const renderText = () => {
      const line = view.insert ? null : row();
      const heading = view.insert === "line" ? "New line below" : view.insert === "adlib" ? "New ad-lib below" : line?.instrumental ? "Turn into a lyric line" : "Edit text";
      return `<h2>${heading}</h2>
        <input type="text" id="line-text" class="wide" value="${escape(line && !line.instrumental ? K.lineText(line) : "")}" placeholder="The lyric line" />
        <p class="muted small">${view.insert ? "It starts untimed, ready to sync." : "Changing the words keeps the line's start. Its words are synced again (Undo brings them back)."}</p>
        <div class="row">${button("back", "Cancel", { cls: "button" })}${button("save-text", "Save", { cls: "button primary" })}</div>`;
    };

    const renderTiming = (line) => {
      const start = K.rowStart(line);
      const end = line.end ?? line.words.at(-1)?.end ?? null;
      const wordSynced = line.words.some((word) => word.start != null);
      return `<h2>${title(line)}</h2>
        ${timeField("line-start", "Starts", start)}
        ${line.instrumental ? "" : timeField("line-end", "Ends", end)}
        <p class="muted small">${wordSynced ? "This line is word-synced: a new start moves the whole line, keeping its word rhythm." : "Nudge a time, or type one (like 2:08.00) and press Enter."}</p>
        <div class="row">${button("hear-line", "▶ Hear it", { cls: "button", disabled: start == null })}${button("back", "Back", { cls: "button" })}${button("close", "Done", { cls: "button primary" })}</div>`;
    };

    const renderWords = (line) => {
      const picked = Math.min(view.unit ?? 0, line.words.length - 1);
      const word = line.words[picked];
      const pills = K.wordGroups(line).map((group) => `<span class="word-pill">${line.words.slice(group.from, group.to + 1).map((entry, k) => {
        const i = group.from + k;
        return `${k > 0 ? '<span class="sep">·</span>' : ""}<button type="button" class="pick${i === picked ? " picked" : ""}${entry.start == null ? " untimed" : ""}" data-action="pick-unit" data-unit="${i}">${escape(entry.text.trim())}</button>`;
      }).join("")}</span>`).join("");
      return `<h2>Adjust words</h2>
        <div class="pills">${pills}</div>
        <div class="time-field">
          <span class="time-label">Word</span>
          <input type="text" id="word-text" class="wide" value="${escape(word.text.trim())}" aria-label="Word spelling" />
        </div>
        ${timeField("word-start", "Starts", word.start)}
        ${timeField("word-end", "Ends", word.end)}
        <label class="check"><input type="checkbox" id="word-linked" ${linked ? "checked" : ""} /> Link start and end (the word keeps its length)</label>
        <p class="muted small">Type a time (like 1:23.45) and press Enter. Fixing the spelling keeps the timing.</p>
        <div class="row">${button("hear-word", "▶ Hear it", { cls: "button", disabled: word.start == null })}${button("back", "Back", { cls: "button" })}${button("close", "Done", { cls: "button primary" })}</div>`;
    };

    const renderSyllables = (line) => {
      const groups = K.wordGroups(line);
      const g = Math.min(view.group ?? 0, groups.length - 1);
      const group = groups[g];
      const units = line.words.slice(group.from, group.to + 1).map((word) => K.characters(word.text));
      const letters = units.flat();
      const splits = new Set();
      units.reduce((sum, unit, k) => { if (k < units.length - 1) splits.add(sum + unit.length); return sum + unit.length; }, 0);
      const canSplit = letters.length > 1;
      const at = Math.max(1, Math.min(letters.length - 1, view.caret ?? 1));
      view.caret = at;
      const words = groups.map((entry, i) => {
        const text = line.words.slice(entry.from, entry.to + 1).map((word, k) => word.text.trimEnd() + (k < entry.to - entry.from ? K.unitSeparator(line, entry.from + k) : "")).join("");
        return `<button type="button" class="pick${i === g ? " picked" : ""}" data-action="pick-group" data-group="${i}">${escape(text)}</button>`;
      }).join("");
      const letterHtml = letters.map((letter, k) => `${k > 0 ? `<span class="gap${splits.has(k) ? " split" : ""}${canSplit && at === k ? " caret" : ""}">${splits.has(k) ? "·" : ""}</span>` : ""}<button type="button" class="letter" data-action="caret" data-at="${Math.min(letters.length - 1, k + 1)}">${escape(letter)}</button>`).join("");
      const languages = K.SYLLABLE_LANGUAGES.map((entry) => `<option value="${escape(entry.id)}"${entry.id === settings().syllableLanguage ? " selected" : ""}>${escape(entry.label)}</option>`).join("");
      return `<h2>Split syllables</h2>
        <div class="pills">${words}</div>
        <div class="letters">${letterHtml}</div>
        <div class="row-center">
          ${button("caret-left", "‹", { cls: "button", disabled: !canSplit, title: "Move left (←)" })}
          ${button("toggle-split", splits.has(at) ? "Remove split" : "Split here", { cls: "button primary", disabled: !canSplit, title: "Enter" })}
          ${button("caret-right", "›", { cls: "button", disabled: !canSplit, title: "Move right (→)" })}
        </div>
        <div class="row-left">${button("join-word", `Remove all splits${group.to > group.from ? ` (${group.to - group.from})` : ""}`, { disabled: group.to === group.from })}</div>
        <p class="muted small">Click a letter (or use ← →) to put the cursor after it, then split. Each part is synced on its own and still exported as one word. A synced word keeps its time, shared between the parts.</p>
        <div class="row-left">
          <label class="field">Guess in <select id="syllable-guess-language">${languages}</select></label>
          ${button("guess-line", "Guess this line")}${button("guess-song", "Whole song")}
        </div>
        <div class="row">${button("back", "Back", { cls: "button" })}${button("close", "Done", { cls: "button primary" })}</div>`;
    };

    function render() {
      if (!view || !dialog.open) return;
      const line = row();
      if (!view.insert && !line) { close(); return; }
      const views = { menu: renderMenu, text: renderText, timing: renderTiming, words: renderWords, syllables: renderSyllables };
      const focused = document.activeElement?.id;
      body.innerHTML = views[view.name](line, view.index);
      // Keep typing where it was (a re-render after an edit elsewhere), and
      // keep the keys (the syllable cursor) in the dialog.
      if (focused && focused !== "word-text" && focused !== "line-text") document.getElementById(focused)?.focus();
      if (!dialog.contains(document.activeElement)) body.focus();
    }
    history.subscribe(() => render());

    const open = (index, name = "menu") => {
      const line = project()?.lines[index];
      if (!line) return;
      if (name === "syllables") {
        const first = K.wordGroups(line).findIndex((group) => group.to > group.from || K.characters(line.words[group.from].text).length > 1);
        view = { name, index, group: Math.max(0, first), caret: 1 };
      } else view = { name, index, unit: 0 };
      if (!dialog.open) dialog.showModal();
      render();
      if (name === "text") document.getElementById("line-text")?.focus();
    };
    function close() {
      view = null;
      if (dialog.open) dialog.close();
    }
    const show = (name, extra = {}) => {
      view = { ...view, name, ...extra };
      render();
      if (name === "text") { const input = document.getElementById("line-text"); input?.focus(); input?.select(); }
    };

    // ---- Edits ----

    const setTime = (field, value) => {
      const index = view.index;
      const line = row();
      if (!line) return;
      if (field === "line-start") apply((p) => K.setLineTiming(p, index, { start: value }));
      else if (field === "line-end") apply((p) => K.setLineTiming(p, index, { end: value }));
      else {
        const unit = view.unit ?? 0;
        const word = line.words[unit];
        const edge = field === "word-start" ? "start" : "end";
        // Linked: a new start or end moves the whole word by the difference.
        if (linked && value != null && word[edge] != null) apply((p) => K.shiftWords(p, index, [unit], value - word[edge]));
        else apply((p) => K.setWordTiming(p, index, unit, { [edge]: value }));
      }
    };
    const currentTime = (field) => {
      const line = row();
      if (!line) return null;
      if (field === "line-start") return K.rowStart(line);
      if (field === "line-end") return line.end ?? line.words.at(-1)?.end ?? null;
      const word = line.words[view.unit ?? 0];
      return field === "word-start" ? word.start : word.end;
    };

    const saveSpelling = (text) => {
      const line = row();
      const unit = view?.unit ?? 0;
      const word = line?.words[unit];
      const clean = String(text || "").replace(/\s+/g, " ").trim();
      if (!word || !clean || clean === word.text.trim()) return;
      const index = view.index;
      const others = K.sameTextLines(project(), index);
      const everywhere = others.length > 0 && window.confirm(`“${word.text.trim()}” → “${clean}”. This line appears ${others.length} more ${others.length === 1 ? "time" : "times"}. Fix it there too?`);
      apply((p) => K.setWordTextEverywhere(p, index, unit, clean, everywhere ? others : []));
    };

    const saveText = () => {
      const text = String(document.getElementById("line-text")?.value || "").trim();
      const index = view.index;
      if (view.insert) {
        if (!text) return;
        const background = view.insert === "adlib";
        apply((p) => K.insertLineAfter(p, index, text, background));
        say(background ? "Ad-lib added below, untimed." : "Line added below, untimed.");
        close();
        return;
      }
      if (!text) return;
      apply((p) => K.setLineText(p, index, text));
      show("menu");
    };

    const actions = {
      close,
      back: () => show("menu"),
      shift: (target) => apply((p) => K.shiftLine(p, view.index, Number(target.dataset.ms))),
      "edit-text": () => show("text", { insert: null }),
      duet: () => apply((p) => K.setDuet(p, [view.index], !row().oppositeAligned)),
      adlib: () => apply((p) => K.setBackground(p, view.index, !row().background)),
      timing: () => show("timing"),
      words: () => show("words", { unit: 0 }),
      syllables: () => open(view.index, "syllables"),
      "add-line": () => show("text", { insert: "line" }),
      "add-adlib": () => show("text", { insert: "adlib" }),
      "add-instrumental": () => { apply((p) => K.insertInstrumentalAfter(p, view.index)); say("Instrumental break added below."); close(); },
      unflag: () => apply((p) => K.setFlagged(p, view.index, false)),
      "redo-words": () => { const index = view.index; apply((p) => K.clearLineWords(p, index)); close(); controller.setStage("words"); controller.goTo(index, true); },
      delete: () => { const index = view.index; close(); apply((p) => K.deleteLine(p, index)); say("Line deleted. Undo brings it back."); },
      "save-text": saveText,
      nudge: (target) => {
        const value = currentTime(target.dataset.field);
        if (value != null) setTime(target.dataset.field, Math.max(0, value + Number(target.dataset.ms)));
      },
      "hear-line": () => {
        const line = row();
        const start = K.rowStart(line);
        if (start != null) playRange(start, line.end ?? line.words.at(-1)?.end ?? start + 4000);
      },
      "hear-word": () => {
        const line = row();
        const unit = view.unit ?? 0;
        const word = line.words[unit];
        if (word.start == null) return;
        // An open end runs to the next word's start, or the line's end.
        playRange(word.start, Math.max(word.start + 100, word.end ?? line.words[unit + 1]?.start ?? line.end ?? word.start + 1000));
      },
      "pick-unit": (target) => {
        // Picking another word saves a spelling still being typed.
        const input = document.getElementById("word-text");
        if (input) saveSpelling(input.value);
        view.unit = Number(target.dataset.unit);
        render();
      },
      "pick-group": (target) => {
        view.group = Number(target.dataset.group);
        const line = row();
        const group = K.wordGroups(line)[view.group];
        view.caret = Math.max(1, K.characters(line.words[group.from].text).length);
        render();
      },
      caret: (target) => { view.caret = Number(target.dataset.at); render(); },
      "caret-left": () => { view.caret = Math.max(1, (view.caret ?? 1) - 1); render(); },
      "caret-right": () => { view.caret = (view.caret ?? 1) + 1; render(); },
      "toggle-split": () => {
        const group = K.wordGroups(row())[view.group ?? 0];
        const at = view.caret;
        apply((p) => K.toggleSplit(p, view.index, group, at));
      },
      "join-word": () => {
        const group = K.wordGroups(row())[view.group ?? 0];
        apply((p) => K.joinWordGroup(p, view.index, group));
        view.caret = 1;
        render();
      },
      "guess-line": () => apply((p) => K.guessLineSyllables(p, view.index, settings().syllableLanguage).project),
      "guess-song": () => {
        let words = 0;
        apply((p) => { const result = K.guessSongSyllables(p, settings().syllableLanguage); words = result.words; return result.project; });
        say(words ? `Split ${words} word${words === 1 ? "" : "s"} into syllables. Fix any here.` : "No words to split: they are one syllable each, or already split.");
      },
    };

    body.addEventListener("click", (event) => {
      const target = event.target.closest("[data-action]");
      if (!target || !view || target.disabled) return;
      actions[target.dataset.action]?.(target);
    });
    body.addEventListener("change", (event) => {
      const target = event.target;
      if (target.id === "word-linked") linked = target.checked;
      else if (target.id === "syllable-guess-language") updateSettings({ syllableLanguage: target.value });
      else if (target.id === "word-text") saveSpelling(target.value);
      else if (target.classList.contains("time-input")) {
        const value = K.parseTimeInput(target.value);
        if (value != null) setTime(target.dataset.field, value);
        else render();
      }
    });
    body.addEventListener("keydown", (event) => {
      const target = event.target;
      if (event.key === "Enter" && target.id === "line-text") { event.preventDefault(); saveText(); return; }
      if (event.key === "Enter" && (target.id === "word-text" || target.classList?.contains("time-input"))) { event.preventDefault(); target.blur(); return; }
      if (target.tagName === "INPUT" || target.tagName === "SELECT") return;
      // The syllable cursor by keyboard.
      if (view?.name === "syllables") {
        if (event.key === "ArrowLeft") { event.preventDefault(); actions["caret-left"](); }
        else if (event.key === "ArrowRight") { event.preventDefault(); actions["caret-right"](); }
        else if (event.key === "Enter") { event.preventDefault(); actions["toggle-split"](); }
      }
    });
    // Closing with Esc or a click outside: a spelling being typed is saved.
    dialog.addEventListener("close", () => { view = null; });
    dialog.addEventListener("click", (event) => { if (event.target === dialog) close(); });
    dialog.addEventListener("cancel", () => {
      const input = document.getElementById("word-text");
      if (input && view?.name === "words") saveSpelling(input.value);
    });

    return { open, close, isOpen: () => dialog.open };
  }

  window.KineSyncStudioLineEditor = { create, formatTime };
})();
