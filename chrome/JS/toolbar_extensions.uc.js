// ==UserScript==
// @name           Extensions drawer
// @description    Keeps the toolbar clean like Dia: every extension's icon lives in one
//                 drawer, Firefox's extensions (puzzle) button, which is always shown.
//                 Each extension is moved into the drawer once, the first time it's
//                 seen; if you pin one back to the toolbar afterwards (right-click it in
//                 the drawer > Pin to Toolbar), it stays there. The drawer's look is in
//                 styles/panels/extensions.css.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { readList, whenReady, onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const SEEN = "dia.drawer.seen"; // extensions already moved once, as a JSON list
  const { CustomizableUI } = window;
  if (!CustomizableUI) return;

  // The drawer button never hides itself
  Services.prefs.setBoolPref("extensions.unifiedExtensions.button.always_visible", true);

  const seen = () => new Set(readList(SEEN));

  const isExtension = id => /-browser-action$/.test(id);
  const MOVE_FROM = [CustomizableUI.AREA_NAVBAR, CustomizableUI.AREA_TABSTRIP, CustomizableUI.AREA_BOOKMARKS];

  function tidy(prune = false) {
    const done = seen();
    let changed = false;
    const present = new Set();
    for (const area of CustomizableUI.areas) {
      for (const id of CustomizableUI.getWidgetIdsInArea(area)) {
        if (!isExtension(id)) continue;
        present.add(id);
        if (MOVE_FROM.includes(area) && !done.has(id)) {
          CustomizableUI.addWidgetToArea(id, CustomizableUI.AREA_ADDONS);
          done.add(id);
          changed = true;
        } else if (!done.has(id)) {
          // Remember extensions already in the drawer, menubar, overflow panel, etc.
          done.add(id);
          changed = true;
        }
      }
    }
    if (prune) {
      for (const id of [...done]) {
        if (!present.has(id) && !CustomizableUI.getWidget(id)) {
          done.delete(id);
          changed = true;
        }
      }
    }
    if (changed) Services.prefs.setStringPref(SEEN, JSON.stringify([...done]));
  }

  // (Each window runs this; after the first, there is nothing left to move.)
  const start = (prune = false) => {
    try {
      tidy(prune);
    } catch (e) {
      console.error("[Extensions drawer]", e);
    }
  };
  // Extensions add their buttons a moment after start-up
  whenReady(() => setTimeout(() => start(true), 1500));

  // An extension installed later: record it right away when placed in the drawer so
  // pinning it to the toolbar sticks on the first try; move it if it went onto a toolbar
  const listener = {
    onWidgetAdded(id, area) {
      if (!isExtension(id)) return;
      const done = seen();
      if (area == CustomizableUI.AREA_ADDONS) {
        if (!done.has(id)) {
          done.add(id);
          Services.prefs.setStringPref(SEEN, JSON.stringify([...done]));
        }
        return;
      }
      if (!done.has(id)) setTimeout(() => start(false), 0);
    },
  };
  CustomizableUI.addListener(listener);
  onClose(() => CustomizableUI.removeListener(listener));
})();
