// ==UserScript==
// @name           Links in split view
// @description    Right-click a link > "Open Link in Split View" (Firefox's own) also works
//                 when you're already in a split: the link takes the other side, and the
//                 page that was there stays as a normal tab. Glance has a button for it
//                 too (page_glance.uc.js).
//                 Pinned tabs can't be in a split, so it isn't offered there.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { isMini } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  // Patches nsContextMenu.prototype once in a shared module (lib/split_links.sys.mjs)
  ChromeUtils.importESModule("chrome://userscripts/content/lib/split_links.sys.mjs");

  window.diaSplit = {
    canJoin: tab =>
      Services.prefs.getBoolPref("browser.tabs.splitView.enabled", true) &&
      !isMini &&
      window.toolbar.visible && // (not a mini window)
      !!tab && !tab.pinned && !tab.hidden,

    /** Puts linkTab beside tab, or in place of its other side when it's in a split. */
    join(tab, linkTab) {
      const other = tab.splitview?.tabs.find(t => t != tab);
      // (split_toolbars.uc.js keeps the tab that is replaced)
      if (other) tab.splitview.replaceTab(other, linkTab);
      else gBrowser.addTabSplitView([tab, linkTab], { insertBefore: tab });
      gBrowser.selectedTab = linkTab;
    },
  };
})();
