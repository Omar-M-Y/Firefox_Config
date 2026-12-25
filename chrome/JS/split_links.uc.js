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

  window.diaSplit = {
    canJoin: tab =>
      Services.prefs.getBoolPref("browser.tabs.splitView.enabled", true) &&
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

  // ---------- The right-click menu ----------
  // (one menu for every window, so it's changed once)
  const { nsContextMenu } = ChromeUtils.importESModule("chrome://browser/content/nsContextMenu.sys.mjs");
  const proto = nsContextMenu.prototype;
  if (proto.__diaSplitLinks) return;

  // The tab the link is in; in a Glance card, the one behind it
  const tabOf = menu =>
    menu.window.gBrowser?.getTabForBrowser(menu.browser) ?? menu.window.gBrowser?.selectedTab;

  const { initOpenItems, openLinkInSplitView } = proto;
  proto.initOpenItems = function (...args) {
    initOpenItems.apply(this, args);
    try {
      const isLink = this.onSaveableLink || this.onPlainTextLink;
      this.showItem("context-openlinkinsplitview", isLink && !!this.window.diaSplit?.canJoin(tabOf(this)));
    } catch (e) {
      console.error("[Split links] couldn't check the menu:", e);
    }
  };

  proto.openLinkInSplitView = function (...args) {
    const win = this.window;
    const tab = tabOf(this);
    // Not in a split, and in an ordinary tab: Firefox does it
    if (!win.diaSplit || (!tab?.splitview && tab?.linkedBrowser == this.browser)) {
      return openLinkInSplitView.apply(this, args);
    }
    const parameters = this._openLinkInParameters({
      userContextId: tab.userContextId,
      ...this._getGlobalHistoryOptions(),
      inBackground: true,
      resolveOnNewTabCreated: browser => {
        const linkTab = win.gBrowser.getTabForBrowser(browser);
        if (linkTab) win.diaSplit.join(tab, linkTab);
      },
    });
    return win.openLinkIn(this.linkURL, "tab", parameters);
  };
  proto.__diaSplitLinks = true;
})();
