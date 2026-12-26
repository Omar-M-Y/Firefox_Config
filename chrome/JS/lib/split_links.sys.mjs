// Links in split view: patches Firefox's link right-click menu once for all windows.
// Used by split_links.uc.js. Lives in a module so the hook outlives any single window
// without pinning Window 1's compartment.

import { nsContextMenu } from "chrome://browser/content/nsContextMenu.sys.mjs";

const proto = nsContextMenu.prototype;

if (!proto.__diaSplitLinks) {
  // The tab the link is in; in a Glance card, the tab Glance was opened from
  const tabOf = menu => {
    const win = menu.window;
    if (menu.browser && menu.browser === win.diaGlance?.browser) {
      return win.diaGlance.sourceTab ?? win.gBrowser?.selectedTab ?? null;
    }
    return win.gBrowser?.getTabForBrowser(menu.browser) ?? win.gBrowser?.selectedTab ?? null;
  };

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
    if (!tab || !win.diaSplit || (!tab.splitview && tab.linkedBrowser == this.browser)) {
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
}
