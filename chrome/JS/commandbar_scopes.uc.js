// ==UserScript==
// @name           Command bar: search only tabs, bookmarks, history or actions
// @description    Arc-style shortcuts in the command bar (+ / Ctrl+T / Ctrl+L):
//                   @t or @tabs        only your open tabs
//                   @b or @bookmarks   only bookmarks
//                   @h or @history     only history
//                   @a or @actions     only Firefox actions (settings, clear history ...)
//                 followed by a space. While the bar is empty, chips at its right do the
//                 same with a click. Backspace on an empty bar goes back to searching
//                 everything. Uses Firefox's own search modes (the same as typing
//                 % * ^ > and a space). Styled in styles/command-bar/.
// ==/UserScript==

(function () {
  const { xul, onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  if (typeof gURLBar == "undefined") return;

  const { UrlbarShared } = ChromeUtils.importESModule("chrome://browser/content/urlbar/UrlbarShared.mjs");
  const SOURCE = UrlbarShared.RESULT_SOURCE;

  const SCOPES = [
    { label: "Tabs", words: ["t", "tab", "tabs"], source: SOURCE.TABS },
    { label: "Bookmarks", words: ["b", "bm", "bookmark", "bookmarks"], source: SOURCE.BOOKMARKS },
    { label: "History", words: ["h", "history"], source: SOURCE.HISTORY },
    { label: "Actions", words: ["a", "action", "actions"], source: SOURCE.ACTIONS },
  ];

  // Firefox 162 builds the address bar's insides after this script runs, so events are
  // listened to on the bar itself and the chips are added when the command bar opens.
  const urlbar = document.getElementById("urlbar");
  if (!urlbar) return;
  window.__diaCommandBarScopes = true; // for update_check.uc.js
  const inCommandBar = () => document.documentElement.hasAttribute("commandbar-open");

  function enter(scope, rest = "") {
    gURLBar.searchMode = { source: scope.source, entry: "typed", isPreview: false };
    gURLBar.value = rest;
    gURLBar.focus();
    gURLBar.startQuery({ allowAutofill: false, event: null });
    markEmpty();
  }

  // Typing "@t " (etc.) switches to that scope
  urlbar.addEventListener("input", () => {
    if (!inCommandBar() || gURLBar.searchMode) return;
    const match = /^@([a-z]+)\s(.*)$/i.exec(gURLBar.value);
    if (!match) return;
    const word = match[1].toLowerCase();
    const scope = SCOPES.find(s => s.words.includes(word));
    if (scope) enter(scope, match[2]);
  });

  // ---------- Chips ----------

  function addChips() {
    const container = urlbar.querySelector(".urlbar-input-container");
    if (!container || container.querySelector("#dia-cb-scopes")) return;

    const chips = xul("hbox", { id: "dia-cb-scopes", align: "center" });
    for (const scope of SCOPES) {
      const chip = xul("label", {
        class: "dia-cb-scope",
        value: scope.label,
        tooltiptext: `Search only ${scope.label.toLowerCase()} (or type @${scope.words[0]} and a space)`,
      });
      // mousedown, not click: keeps the focus in the bar, so the command bar stays open
      chip.addEventListener("mousedown", event => {
        if (event.button != 0) return;
        event.preventDefault();
        event.stopPropagation();
        enter(scope, gURLBar.userTypedValue ?? "");
      });
      chips.append(chip);
    }
    container.append(chips);
  }

  // [dia-empty] on the address bar, so the chips can hide once you type or arrow into results
  function markEmpty() {
    urlbar.toggleAttribute("dia-empty", !gURLBar.value);
  }
  urlbar.addEventListener("input", markEmpty);
  urlbar.addEventListener("keydown", event => {
    if (event.key == "ArrowDown" || event.key == "ArrowUp") setTimeout(markEmpty, 0);
  });

  let selectionObserver = null;
  function watchSelection() {
    if (selectionObserver || !gURLBar.inputField) return;
    selectionObserver = new MutationObserver(markEmpty);
    selectionObserver.observe(gURLBar.inputField, {
      attributes: true,
      attributeFilter: ["aria-activedescendant"],
    });
  }

  const openObserver = new MutationObserver(() => {
    if (inCommandBar()) {
      try { addChips(); } catch (e) { console.error("[command bar scopes] couldn't add the chips:", e); }
      watchSelection();
    }
    markEmpty();
  });
  openObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["commandbar-open"] });
  onClose(() => {
    openObserver.disconnect();
    selectionObserver?.disconnect();
  });
})();
