// ==UserScript==
// @name           Command bar: search open tabs
// @description    Arc-style: in the command bar (the + button / Ctrl+T), what you type
//                 is also matched against your open tabs - their titles and addresses,
//                 in every window. Matching tabs are listed straight under the first
//                 row as "Switch to Tab". If a tab is a clear match (its title or site
//                 starts with what you typed), it becomes the first row, so pressing
//                 Enter switches to it instead of searching. The tab you're on isn't
//                 listed. The normal address bar (clicking it or Ctrl+L) isn't changed.
// ==/UserScript==

(function () {
  const NAME = "DiaCommandBarOpenTabs";
  // Most tabs listed (the first-row match included)
  const MAX_TABS = 4;
  // Shortest typed text that can make a tab the first row
  const MIN_FIRST_ROW_LENGTH = 2;

  const { ProvidersManager } = ChromeUtils.importESModule(
    "moz-src:///browser/components/urlbar/UrlbarProvidersManager.sys.mjs"
  );
  const { UrlbarProvider, UrlbarUtils } = ChromeUtils.importESModule(
    "moz-src:///browser/components/urlbar/UrlbarUtils.sys.mjs"
  );
  const { UrlbarResult } = ChromeUtils.importESModule(
    "chrome://browser/content/urlbar/UrlbarResult.mjs"
  );
  const { UrlbarShared } = ChromeUtils.importESModule(
    "chrome://browser/content/urlbar/UrlbarShared.mjs"
  );
  const { BrowserWindowTracker } = ChromeUtils.importESModule(
    "resource:///modules/BrowserWindowTracker.sys.mjs"
  );
  const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
    "resource://gre/modules/PrivateBrowsingUtils.sys.mjs"
  );

  const manager = ProvidersManager.getInstanceForSap("urlbar");

  // ---------- Finding tabs ----------
  const SKIP = /^about:(blank|newtab|home|privatebrowsing)$/;

  // How well a tab matches: 3 title starts with it, 2 a word in the title or the
  // site starts with it, 1 everything typed appears somewhere, 0 no match.
  function score(query, words, title, url, host) {
    const t = title.toLowerCase();
    const h = host.toLowerCase().replace(/^www\./, "");
    const u = url.toLowerCase();
    if (!words.every(w => t.includes(w) || u.includes(w))) return 0;
    if (t.startsWith(query)) return 3;
    const wordStart = new RegExp(`(^|[^\\p{L}\\p{N}])${RegExp.escape?.(query) ?? query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u");
    if (h.startsWith(query) || wordStart.test(t)) return 2;
    return 1;
  }

  function findTabs(queryContext) {
    const query = queryContext.trimmedLowerCaseSearchString;
    const words = query.split(/\s+/).filter(Boolean);
    const found = [];
    for (const win of BrowserWindowTracker.orderedWindows) {
      if (win.closed || !win.gBrowser) continue;
      // Private windows only see private tabs, and the other way round
      if (PrivateBrowsingUtils.isWindowPrivate(win) != !!queryContext.isPrivate) continue;
      const selected = win.gBrowser.selectedTab;
      for (const tab of win.gBrowser.tabs) {
        if (tab === selected || tab.closing) continue;
        let url = "";
        let host = "";
        try {
          const uri = tab.linkedBrowser.currentURI;
          url = uri.spec;
          host = uri.host || "";
        } catch (e) {}
        if (!url || SKIP.test(url)) continue;
        const s = score(query, words, tab.label || "", url, host);
        if (s > 0) {
          found.push({
            tab,
            url,
            title: tab.label || url,
            icon: tab.image || "",
            userContextId: tab.userContextId || 0,
            score: s,
            lastAccessed: tab.lastAccessed || 0,
          });
        }
      }
    }
    // Best matches first, then the most recently used
    found.sort((a, b) => b.score - a.score || b.lastAccessed - a.lastAccessed);
    return found.slice(0, MAX_TABS);
  }

  function makeResult(match, options) {
    const payload = { url: match.url, title: match.title };
    if (match.icon) payload.icon = match.icon;
    if (match.userContextId) {
      try {
        payload.userContext = UrlbarUtils.getUserContextData(match.userContextId);
      } catch (e) {}
    }
    return new UrlbarResult({
      type: UrlbarShared.RESULT_TYPE.TAB_SWITCH,
      source: UrlbarShared.RESULT_SOURCE.TABS,
      payload,
      ...options,
    });
  }

  // ---------- The provider ----------
  class DiaOpenTabsProvider extends UrlbarProvider {
    get name() {
      return NAME;
    }

    // HEURISTIC: Firefox asks it before filling the first row
    get type() {
      return UrlbarShared.PROVIDER_TYPE.HEURISTIC;
    }

    async isActive(queryContext) {
      if (!queryContext.trimmedSearchString || queryContext.searchMode) return false;
      // Only while the command bar is open (the address bar on its own is unchanged)
      const win = BrowserWindowTracker.getTopWindow();
      return !!win?.document.documentElement.hasAttribute("commandbar-open");
    }

    startQuery(queryContext, addCallback) {
      let matches;
      try {
        matches = findTabs(queryContext);
      } catch (e) {
        console.error("[command bar tabs]", e);
        return;
      }
      if (!matches.length) return;

      // A clear match takes the first row, so Enter switches to it
      let index = 1;
      const best = matches[0];
      // (unless it's a command, which takes that row: command_bar_commands.uc.js)
      const isCommand = BrowserWindowTracker.getTopWindow()?.diaCommandBar?.isCommand(
        queryContext.trimmedSearchString
      );
      if (
        !isCommand &&
        best.score >= 2 &&
        queryContext.trimmedSearchString.length >= MIN_FIRST_ROW_LENGTH &&
        queryContext.allowAutofill !== false
      ) {
        addCallback(
          this,
          makeResult(best, {
            heuristic: true,
            // Ranked ahead of Firefox's own first-row candidates
            group: UrlbarShared.RESULT_GROUP.HEURISTIC_TEST,
          })
        );
        matches = matches.slice(1);
      }

      // The rest straight under the first row
      for (const match of matches) {
        addCallback(this, makeResult(match, { suggestedIndex: index++ }));
      }
    }
  }

  // ---------- One provider for all windows ----------
  // The provider belongs to whichever window registered it. When that window closes,
  // it's removed and another open window registers a new one.
  const TOPIC = "dia-command-bar-tabs-reregister";

  function register() {
    if (manager.providers.some(p => p.name == NAME)) return false;
    const provider = new DiaOpenTabsProvider();
    manager.registerProvider(provider);
    window.addEventListener(
      "unload",
      () => {
        try {
          manager.unregisterProvider(provider);
        } catch (e) {}
        Services.obs.notifyObservers(null, TOPIC);
      },
      { once: true }
    );
    return true;
  }

  const observer = () => {
    try {
      register();
    } catch (e) {
      console.error("[command bar tabs]", e);
    }
  };
  Services.obs.addObserver(observer, TOPIC);
  window.addEventListener("unload", () => Services.obs.removeObserver(observer, TOPIC), {
    once: true,
  });

  try {
    register();
  } catch (e) {
    console.error("[command bar tabs] couldn't add open tabs to the command bar:", e);
  }
})();
