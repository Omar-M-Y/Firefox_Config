// ==UserScript==
// @name           Scroll the address bar to switch tabs
// @description    Scrolling the mouse wheel (or two-finger scrolling) over the address
//                 bar switches tabs: up/forward goes right to the next tab, down goes
//                 left to the previous one, wrapping round at the ends. It does nothing while the address bar's
//                 suggestions or the command bar are open, so scrolling those still works.
// ==/UserScript==

(function () {
  const urlbar = document.getElementById("urlbar");
  if (!urlbar || !window.gBrowser) return;

  // How far to scroll for one tab (pixels). Touchpads send many small steps, so
  // they're added up until they reach this.
  const STEP_PIXELS = 60;
  // Shortest time between two tab switches, so a fast flick doesn't race through
  const MIN_GAP_MS = 90;

  let total = 0;
  let lastSwitch = 0;
  let resetTimer = null;

  urlbar.addEventListener(
    "wheel",
    event => {
      // Leave scrolling alone in the suggestions list / command bar, with modifiers,
      // or when scrolling horizontally through focused address text
      if (
        gURLBar.view?.isOpen ||
        urlbar.hasAttribute("commandbar") ||
        event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
        (urlbar.hasAttribute("focused") && !event.deltaY && event.deltaX)
      ) {
        return;
      }

      const raw = event.deltaY || event.deltaX;
      if (!raw) return;

      event.preventDefault();

      const now = performance.now();
      if (now - lastSwitch < MIN_GAP_MS) {
        total = 0;
        return;
      }

      // Lines or pages (most mouse wheels) count as a full step each
      const delta =
        event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
          ? raw
          : Math.sign(raw) * STEP_PIXELS;

      // Reset accumulated scroll if direction reverses
      if (total && Math.sign(delta) !== Math.sign(total)) total = 0;
      total += delta;

      // Forget a half-finished scroll after a short pause
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => (total = 0), 250);

      if (Math.abs(total) < STEP_PIXELS) return;

      // Scrolling up/forward (negative) goes right to the next tab; down goes left
      const direction = total < 0 ? 1 : -1;
      total = 0;
      lastSwitch = now;
      // true: wrap round from the last tab to the first and back
      gBrowser.tabContainer.advanceSelectedTab(direction, true);
    },
    { passive: false }
  );
})();
