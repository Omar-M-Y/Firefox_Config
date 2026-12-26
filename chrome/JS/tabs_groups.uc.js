// ==UserScript==
// @name           Dia tab groups
// @description    Tab groups, Dia style (the look is in styles/tabs/groups.css): a tinted chip
//                 with the group's name, followed by all of the group's tabs, tinted in
//                 the same colour.
//                 New tabs join the group you're in: while you're on a tab in a group,
//                 a new tab (+, Ctrl+T, the command bar) goes into that group, at its end.
//                 Dragging a tab in or out of a group works as usual, and clicking the
//                 chip folds or unfolds the group (Firefox's own).
//                 Setting: "dia.groups.new-tabs-join" (false to have new tabs open
//                 outside groups).
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { whenReady, onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const PREF = "dia.groups.new-tabs-join";

  // The group of the tab you were on when a new tab was asked for. Set by +, Ctrl+T and
  // the command bar (which go through BrowserCommands.openTab), and used for the next
  // tab that opens.
  let joinGroup = null;
  let joinTimer = 0;
  let clearTimer = 0;
  let rehookTimer = 0;

  function forget() {
    joinGroup = null;
    clearTimeout(joinTimer);
    clearTimeout(clearTimer);
  }

  function remember() {
    forget();
    if (!Services.prefs.getBoolPref(PREF, true)) return;
    const tab = gBrowser.selectedTab;
    if (!tab?.group || tab.pinned) return;
    joinGroup = tab.group;
    // The command bar may stay open a while (you're typing), so this lasts a few minutes
    joinTimer = setTimeout(() => (joinGroup = null), 5 * 60 * 1000);
  }
  // Hooked right away and re-checked after start-up in case commandbar.uc.js wraps it later
  function hook() {
    if (!window.BrowserCommands?.openTab || BrowserCommands.openTab.__diaGroups) return;
    const openTab = BrowserCommands.openTab;
    BrowserCommands.openTab = function (...args) {
      if (document.documentElement.hasAttribute("commandbar-open")) forget();
      else remember();
      return openTab.apply(this, args);
    };
    BrowserCommands.openTab.__diaGroups = true;
  }
  whenReady(() => {
    hook();
    rehookTimer = setTimeout(hook, 500);
  });

  // The command bar closed without opening anything: forget it
  const observer = new MutationObserver(() => {
    if (!document.documentElement.hasAttribute("commandbar-open")) {
      clearTimeout(clearTimer);
      clearTimer = setTimeout(() => (joinGroup = null), 400);
    }
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["commandbar-open"] });

  onClose(() => {
    forget();
    clearTimeout(rehookTimer);
    observer.disconnect();
  });

  // Moved to a tab outside the group in the meantime: forget it
  gBrowser.tabContainer.addEventListener("TabSelect", () => {
    if (joinGroup && gBrowser.selectedTab.group != joinGroup) forget();
  });

  function sameSpace(a, b) {
    if (!a || !b) return false;
    if (window.diaSpaces?.idOf) return window.diaSpaces.idOf(a) == window.diaSpaces.idOf(b);
    return a.userContextId == b.userContextId;
  }

  gBrowser.tabContainer.addEventListener("TabOpen", e => {
    const tab = e.target;
    const group = joinGroup;
    if (!group) return;
    if (e.detail?.fromExternal || e.detail?.adoptedBy) return;
    const barOpen = document.documentElement.hasAttribute("commandbar-open");
    if (barOpen && tab.openerTab && tab.openerTab != gBrowser.selectedTab) return;
    if (!group.isConnected) {
      forget();
      return;
    }
    if (tab.group || tab.pinned) return;
    if (!sameSpace(tab, group.tabs[0])) {
      if (!barOpen) forget();
      return; // it opened in another space
    }
    if (!barOpen) forget();
    try {
      group.addTabs([tab]);
    } catch (err) {
      console.error("[Dia tab groups]", err);
    }
  });
})();
