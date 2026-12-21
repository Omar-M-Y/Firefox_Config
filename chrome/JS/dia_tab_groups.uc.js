// ==UserScript==
// @name           Dia tab groups
// @description    Tab groups, Dia style (the look is in dia_groups.css): a tinted chip
//                 with the group's name, followed by all of the group's tabs, tinted in
//                 the same colour.
//                 New tabs join the group you're in: while you're on a tab in a group,
//                 a new tab (+, Ctrl+T, the command bar) goes into that group, at its end.
//                 Dragging a tab in or out of a group works as usual, and clicking the
//                 chip folds or unfolds the group (Firefox's own).
//                 Setting: "dia.groups.new-tabs-join" (false to have new tabs open
//                 outside groups). Delete this file and dia_groups.css to undo.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const PREF = "dia.groups.new-tabs-join";

  // The group of the tab you were on when a new tab was asked for. Set by +, Ctrl+T and
  // the command bar (which go through BrowserCommands.openTab), and used for the next
  // tab that opens.
  let joinGroup = null;
  let joinTimer = 0;
  function remember() {
    joinGroup = null;
    if (!Services.prefs.getBoolPref(PREF, true)) return;
    const tab = gBrowser.selectedTab;
    if (!tab?.group || tab.pinned) return;
    joinGroup = tab.group;
    clearTimeout(joinTimer);
    // The command bar may stay open a while (you're typing), so this lasts a few minutes
    joinTimer = setTimeout(() => (joinGroup = null), 5 * 60 * 1000);
  }
  // Hooked in after start-up, so it wraps the command bar (command_bar.uc.js) too
  function hook() {
    if (!window.BrowserCommands?.openTab || BrowserCommands.openTab.__diaGroups) return;
    const openTab = BrowserCommands.openTab;
    BrowserCommands.openTab = function (...args) {
      remember();
      return openTab.apply(this, args);
    };
    BrowserCommands.openTab.__diaGroups = true;
  }
  if (gBrowserInit.delayedStartupFinished) setTimeout(hook, 500);
  else {
    const obs = subject => {
      if (subject == window || subject?.document == document) {
        Services.obs.removeObserver(obs, "browser-delayed-startup-finished");
        setTimeout(hook, 500);
      }
    };
    Services.obs.addObserver(obs, "browser-delayed-startup-finished");
  }

  // The command bar closed without opening anything: forget it
  new MutationObserver(() => {
    if (!document.documentElement.hasAttribute("commandbar-open")) setTimeout(() => (joinGroup = null), 400);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["commandbar-open"] });

  // Moved to a tab outside the group in the meantime: forget it
  gBrowser.tabContainer.addEventListener("TabSelect", () => {
    if (joinGroup && gBrowser.selectedTab.group != joinGroup) joinGroup = null;
  });

  gBrowser.tabContainer.addEventListener("TabOpen", e => {
    const tab = e.target;
    const group = joinGroup;
    if (!group) return;
    joinGroup = null;
    if (tab.group || tab.pinned || !group.isConnected) return;
    try {
      group.addTabs([tab]);
    } catch (err) {
      console.error("[Dia tab groups]", err);
    }
  });
})();
