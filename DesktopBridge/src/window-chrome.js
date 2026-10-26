/**
 * The window's title strip. On Windows the page draws it next to the native
 * minimize, maximize and close buttons (the window uses an overlay title bar),
 * with a button for the app menu. The lyrics view's Focus hides the strip, the
 * menu and the window buttons until the cursor reaches the top of the window.
 */
(function () {
  "use strict";

  const api = window.bridgeWindow;
  const bar = document.getElementById("window-titlebar");
  const hotzone = document.getElementById("titlebar-hotzone");
  if (!api || !bar || !hotzone) return;

  // How far below the strip the cursor can go before it hides again.
  const PEEK_RELEASE_PX = 72;
  let chromeHidden = false;
  let peeking = false;

  if (api.customTitleBar) {
    document.body.classList.add("custom-titlebar");
    bar.hidden = false;
    document.getElementById("titlebar-menu")?.addEventListener("click", () => void api.openMenu());
  }

  const setPeek = (peek) => {
    if (!chromeHidden || peek === peeking) return;
    peeking = peek;
    document.body.classList.toggle("titlebar-peek", peek);
    void api.setChromeHidden(!peek);
  };

  hotzone.addEventListener("mouseenter", () => setPeek(true));
  document.addEventListener("mousemove", (event) => {
    if (peeking && event.clientY > PEEK_RELEASE_PX) setPeek(false);
  });
  // The cursor inside the lyrics frame (which reports it) is well below the top.
  window.addEventListener("message", (event) => {
    if (peeking && event.data?.kinesyncLyricsPointer === "move") setPeek(false);
  });
  document.documentElement.addEventListener("mouseleave", (event) => {
    // Leaving through the top edge goes over the window buttons: keep them.
    if (peeking && event.clientY > 4) setPeek(false);
  });

  window.KineSyncWindowChrome = {
    /** Focus on: hide the strip, menu and window buttons until the cursor reaches the top. */
    setHidden(hidden) {
      chromeHidden = Boolean(hidden);
      peeking = false;
      document.body.classList.remove("titlebar-peek");
      document.body.classList.toggle("chrome-hidden", chromeHidden);
      void api.setChromeHidden(chromeHidden);
    },
  };
})();
