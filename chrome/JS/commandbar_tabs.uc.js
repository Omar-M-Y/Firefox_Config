// ==UserScript==
// @name           Command bar: search open tabs
// @description    Arc-style: in the command bar (the + button / Ctrl+T), what you type
//                 is also matched against your open tabs - their titles and addresses,
//                 in every window. Matching tabs are listed straight under the first
//                 row as "Switch to Tab". If a tab is a clear match (its title or site
//                 starts with what you typed), it becomes the first row, so pressing
//                 Enter switches to it instead of searching. The tab you're on isn't
//                 listed. The normal address bar (clicking it) isn't changed.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { addResultSource, webSearchRow } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const NAME = "DiaCommandBarOpenTabs";
  // Most tabs listed (the first-row match included)
  const MAX_TABS = 4;
  // Shortest typed text that can make a tab the first row
  const MIN_FIRST_ROW_LENGTH = 2;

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

  // ---------- Finding tabs ----------
  const SKIP = /^about:(blank|newtab|home|privatebrowsing)$/;
  const topWindow = () => BrowserWindowTracker.getTopWindow({ allowPopups: true });

  // How well a tab matches: 3 title starts with it, 2 a word in the title or the
  // site starts with it, 1 everything typed appears somewhere, 0 no match.
  function score(query, words, wordStart, title, url, host) {
    const t = title.toLowerCase();
    const h = host.toLowerCase().replace(/^www\./, "");
    const u = url.toLowerCase();
    if (!words.every(w => t.includes(w) || u.includes(w) || h.includes(w))) return 0;
    if (t.startsWith(query)) return 3;
    if (h.startsWith(query) || wordStart.test(t)) return 2;
    return 1;
  }

  function findTabs(queryContext, topWin) {
    const query = queryContext.trimmedLowerCaseSearchString;
    const words = query.split(/\s+/).filter(Boolean);
    const escaped = RegExp.escape?.(query) ?? query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordStart = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}`, "u");
    const activeSelected = topWin?.gBrowser?.selectedTab ?? null;
    const found = [];
    for (const win of BrowserWindowTracker.orderedWindows) {
      if (win.closed || !win.gBrowser) continue;
      // Private windows only see private tabs, and the other way round
      if (PrivateBrowsingUtils.isWindowPrivate(win) != !!queryContext.isPrivate) continue;
      for (const tab of win.gBrowser.tabs) {
        if (tab === activeSelected || tab.closing) continue;
        let url = "";
        let displayUrl = "";
        let host = "";
        try {
          const uri = tab.linkedBrowser.currentURI;
          url = uri.spec;
          displayUrl = uri.displaySpec || url;
          host = uri.displayHost || uri.host || "";
        } catch (e) {}
        if (!url || SKIP.test(url)) continue;
        const s = score(query, words, wordStart, tab.label || "", displayUrl, host);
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
      const win = topWindow();
      return !!win?.document.documentElement.hasAttribute("commandbar-open");
    }

    startQuery(queryContext, addCallback) {
      const win = topWindow();
      let matches;
      try {
        matches = findTabs(queryContext, win);
      } catch (e) {
        console.error("[command bar tabs]", e);
        return;
      }
      if (!matches.length) return;

      // A clear match takes the first row, so Enter switches to it
      let index = 1;
      const best = matches[0];
      const raw = queryContext.trimmedSearchString;
      const looksLikeUrl = !/\s/.test(raw) && (/[./]/.test(raw) || /^[a-z][a-z0-9+.-]*:/i.test(raw));
      const editMode = win?.diaOpensInNewTab && !win.diaOpensInNewTab();
      // (unless it's a command, a site search, a URL/domain, or Ctrl+L edit mode)
      const taken =
        win?.diaCommandBar?.isCommand(raw) ||
        win?.diaSiteSearch?.(queryContext.searchString);
      if (
        !taken &&
        !looksLikeUrl &&
        !editMode &&
        best.score >= 2 &&
        raw.length >= MIN_FIRST_ROW_LENGTH &&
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
        const webSearch = webSearchRow(queryContext, index);
        if (webSearch) {
          addCallback(this, webSearch);
          index++;
        }
      }

      // The rest straight under the first row
      for (const match of matches) {
        addCallback(this, makeResult(match, { suggestedIndex: index++ }));
      }
    }
  }

  addResultSource(NAME, () => new DiaOpenTabsProvider());
})();
