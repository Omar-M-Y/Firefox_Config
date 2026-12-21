// ==UserScript==
// @name           Extensions drawer
// @description    Keeps the toolbar clean like Dia: every extension's icon lives in one
//                 drawer, Firefox's extensions (puzzle) button, which is always shown.
//                 Each extension is moved into the drawer once, the first time it's
//                 seen; if you pin one back to the toolbar afterwards (right-click it in
//                 the drawer > Pin to Toolbar), it stays there. The drawer's look is in
//                 dia_drawer.css.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;

  const SEEN = "dia.drawer.seen"; // extensions already moved once, as a JSON list
  const { CustomizableUI } = window;
  if (!CustomizableUI) return;

  // The drawer button never hides itself
  Services.prefs.setBoolPref("extensions.unifiedExtensions.button.always_visible", true);

  function seen() {
    try {
      return new Set(JSON.parse(Services.prefs.getStringPref(SEEN, "[]")));
    } catch (e) {
      return new Set();
    }
  }

  const isExtension = id => /-browser-action$/.test(id);

  function tidy() {
    const done = seen();
    let changed = false;
    for (const area of [CustomizableUI.AREA_NAVBAR, CustomizableUI.AREA_TABSTRIP, CustomizableUI.AREA_BOOKMARKS]) {
      for (const id of CustomizableUI.getWidgetIdsInArea(area)) {
        if (!isExtension(id) || done.has(id)) continue;
        CustomizableUI.addWidgetToArea(id, CustomizableUI.AREA_ADDONS);
        done.add(id);
        changed = true;
      }
    }
    // Remember the ones already in the drawer too, so pinning them later sticks
    for (const id of CustomizableUI.getWidgetIdsInArea(CustomizableUI.AREA_ADDONS)) {
      if (isExtension(id) && !done.has(id)) {
        done.add(id);
        changed = true;
      }
    }
    if (changed) Services.prefs.setStringPref(SEEN, JSON.stringify([...done]));
  }

  // (Each window runs this; after the first, there is nothing left to move.)
  const start = () => {
    try {
      tidy();
    } catch (e) {
      console.error("[Extensions drawer]", e);
    }
  };
  // Extensions add their buttons a moment after start-up
  if (window.gBrowserInit?.delayedStartupFinished) setTimeout(start, 0);
  else {
    const observer = subject => {
      if (subject === window || subject?.document === document) {
        Services.obs.removeObserver(observer, "browser-delayed-startup-finished");
        setTimeout(start, 1500);
      }
    };
    Services.obs.addObserver(observer, "browser-delayed-startup-finished");
  }

  // An extension installed later that puts itself on the toolbar
  const listener = {
    onWidgetAdded(id, area) {
      if (isExtension(id) && area != CustomizableUI.AREA_ADDONS && !seen().has(id)) setTimeout(start, 0);
    },
  };
  CustomizableUI.addListener(listener);
  window.addEventListener("unload", () => CustomizableUI.removeListener(listener), { once: true });
})();
