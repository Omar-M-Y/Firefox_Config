// ==UserScript==
// @name           Command bar: search a site
// @description    Type a site's short word, a space and what you're looking for in the
//                 command bar (+ / Ctrl+T / Ctrl+L), and Enter goes straight to that site's
//                 results: "yt cats" searches YouTube for cats. With nothing after the
//                 space, Enter opens the site. A normal web search for the same words is
//                 the row under it.
//                 The sites are the list right below.
// ==/UserScript==

(function () {
  // ==================== Your sites ====================
  // To add one: search for something on the site, copy the address of the results, and put
  // %s where your word is in it. Use short words that you'd never start a normal search
  // with ("am" would catch "am I ..."). Restart Firefox after a change (about:support >
  // Clear startup cache).
  const SITES = [
    { words: ["yt"],   name: "YouTube",       search: "https://www.youtube.com/results?search_query=%s" },
    { words: ["gh"],   name: "GitHub",        search: "https://github.com/search?q=%s&type=repositories" },
    { words: ["amz"],  name: "Amazon",        search: "https://www.amazon.co.uk/s?k=%s" },
    { words: ["eb"],   name: "eBay",          search: "https://www.ebay.co.uk/sch/i.html?_nkw=%s" },
    { words: ["rd"],   name: "Reddit",        search: "https://www.reddit.com/search/?q=%s" },
    { words: ["wiki"], name: "Wikipedia",     search: "https://en.wikipedia.org/w/index.php?search=%s" },
    { words: ["maps"], name: "Google Maps",   search: "https://www.google.com/maps/search/?api=1&query=%s", home: "https://www.google.com/maps" },
    { words: ["img"],  name: "Google Images", search: "https://www.google.com/search?udm=2&q=%s", home: "https://images.google.com/" },
  ];

  // ==================== How it works ====================

  if (!window.gBrowser) return;
  const { addResultSource, webSearchRow } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  const { UrlbarProvider } = ChromeUtils.importESModule(
    "moz-src:///browser/components/urlbar/UrlbarUtils.sys.mjs"
  );
  const { UrlbarResult } = ChromeUtils.importESModule("chrome://browser/content/urlbar/UrlbarResult.mjs");
  const { UrlbarShared } = ChromeUtils.importESModule("chrome://browser/content/urlbar/UrlbarShared.mjs");
  const { BrowserWindowTracker } = ChromeUtils.importESModule("resource:///modules/BrowserWindowTracker.sys.mjs");

  const NAME = "DiaCommandBarSites";

  /**
   * "yt cats" -> { title: "Search YouTube for “cats”", url, icon }, or null when it doesn't
   * start with one of the words. commandbar_tabs.uc.js asks this too, so an open tab
   * doesn't take the first row.
   */
  window.diaSiteSearch = function (text) {
    const [, word, rest] = text.match(/^\s*(\S+)\s(.*)$/s) ?? [];
    const site = word && SITES.find(site => site.words.includes(word.toLowerCase()));
    if (!site) return null;
    let home = site.home;
    if (!home) {
      try {
        home = new URL("/", site.search).href;
      } catch (e) {
        return null;
      }
    }
    const query = rest.trim();
    return {
      title: query ? `Search ${site.name} for “${query}”` : `Open ${site.name}`,
      url: query ? site.search.replaceAll("%s", () => encodeURIComponent(query)) : home,
      icon: `page-icon:${home}`, // the site's own, once you've been there
      query,
    };
  };

  class DiaSitesProvider extends UrlbarProvider {
    get name() {
      return NAME;
    }

    // HEURISTIC: Firefox asks it before filling the first row
    get type() {
      return UrlbarShared.PROVIDER_TYPE.HEURISTIC;
    }

    #find(queryContext) {
      const win = BrowserWindowTracker.getTopWindow({ allowPopups: true });
      if (queryContext.searchMode || !win?.document.documentElement.hasAttribute("commandbar-open")) return null;
      const found = win.diaSiteSearch?.(queryContext.searchString);
      return found ? { win, found } : null;
    }

    async isActive(queryContext) {
      return !!this.#find(queryContext);
    }

    startQuery(queryContext, addCallback) {
      const hit = this.#find(queryContext);
      if (!hit) return;
      const { win, found } = hit;
      const { title, url, icon, query } = found;
      const isCmd = !query && !!win.diaCommandBar?.isCommand?.(queryContext.trimmedSearchString);
      addCallback(this, new UrlbarResult({
        type: UrlbarShared.RESULT_TYPE.URL,
        source: UrlbarShared.RESULT_SOURCE.OTHER_LOCAL,
        ...(isCmd
          ? { suggestedIndex: 1 }
          : {
              heuristic: true,
              // Ranked ahead of Firefox's own first-row candidates
              group: UrlbarShared.RESULT_GROUP.HEURISTIC_TEST,
            }),
        payload: { title, url, icon },
      }));
      if (!isCmd) {
        const webSearch = query && webSearchRow(queryContext, 1);
        if (webSearch) addCallback(this, webSearch);
      }
    }
  }

  addResultSource(NAME, () => new DiaSitesProvider());
})();
