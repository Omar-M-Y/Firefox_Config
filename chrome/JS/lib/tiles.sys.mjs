// The sites behind the command bar's tiles, and the list under them. Shared by all
// windows; the tiles themselves are drawn by commandbar_tiles.uc.js.
//
// Everything comes from Firefox's own history on this computer and stays there.

import { PlacesUtils } from "resource://gre/modules/PlacesUtils.sys.mjs";
import { readList } from "chrome://userscripts/content/lib/helpers.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  BrowserWindowTracker: "resource:///modules/BrowserWindowTracker.sys.mjs",
  ProvidersManager: "moz-src:///browser/components/urlbar/UrlbarProvidersManager.sys.mjs",
  UrlbarProviderOpenTabs: "moz-src:///browser/components/urlbar/UrlbarProviderOpenTabs.sys.mjs",
  UrlbarResult: "chrome://browser/content/urlbar/UrlbarResult.mjs",
  UrlbarShared: "chrome://browser/content/urlbar/UrlbarShared.mjs",
  UrlbarUtils: "moz-src:///browser/components/urlbar/UrlbarUtils.sys.mjs",
});

const MAX_TILES = 8;
const MIN_TILES = 4; // fewer than this: no tiles, just Firefox's own list
const MAX_LIST = 6;
const PINNED = "dia.tiles.pinned"; // sites kept first, in order
const HIDDEN = "dia.tiles.hidden"; // sites taken off the tiles

// Sign-in and consent stops on the way to a site, not places you go
const PASSING = /^(accounts?|login|signin|auth\d*|sso|oauth|consent|idp)\./;
// Pages of search results
const RESULTS = /^https?:\/\/[^/]+\/(search|results|s)\b.*[?&](q|query|k|search_query|searchTerm)=/i;
// Trivial subdomain prefixes that represent the same site (en.wikipedia.org, old.reddit.com, m.facebook.com)
const TRIVIAL_SUB = /^(www\d*|m|mobile|old|new|[a-z]{2}(-[a-z]{2})?)$/i;

const read = pref => readList(pref).filter(host => typeof host == "string");
const write = (pref, list) =>
  list.length ? Services.prefs.setStringPref(pref, JSON.stringify(list)) : Services.prefs.clearUserPref(pref);

const cleanTitle = title => (title || "").replace(/^\(\d+\+?\)\s*/, "").trim();

const capitalize = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// "youtube.com" -> "YouTube": the site's own spelling if one of its titles has it
function siteName(host, titles) {
  if (host == "mail.google.com") return "Gmail";
  const hostname = host.replace(/:\d+$/, "");
  const port = host.slice(hostname.length);
  let core = hostname, base = hostname;
  try {
    base = Services.eTLD.getBaseDomainFromHost(hostname);
    core = base.slice(0, base.length - Services.eTLD.getPublicSuffixFromHost(hostname).length - 1) || hostname;
  } catch (e) {} // an IP address or "localhost"
  const sub = hostname != base && hostname.endsWith(`.${base}`)
    ? hostname.slice(0, hostname.length - base.length - 1)
    : "";
  const squash = s => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const findSpelling = wanted => {
    for (const title of titles) {
      for (const part of title.split(/\s+[-–—|·:•]\s+|[|:]\s*/)) {
        if (part.length <= 24 && squash(part) == wanted) return part.trim();
      }
      const word = title.split(/\s+/).find(w => squash(w) == wanted);
      if (word) return word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    }
    return null;
  };
  let name;
  if (base == "google.com" && sub) {
    const subCore = sub.split(".")[0];
    name = findSpelling(squash(subCore)) || capitalize(subCore);
  } else if (sub && !TRIVIAL_SUB.test(sub)) {
    const subPart = sub.split(".")[0];
    // Distinct product subdomains (music.youtube.com, mail.proton.me, developer.mozilla.org)
    name =
      findSpelling(squash(core + subPart)) ||
      findSpelling(squash(subPart + core)) ||
      `${findSpelling(squash(core)) || capitalize(core)} ${capitalize(subPart)}`;
  } else {
    name = findSpelling(squash(core)) || capitalize(core);
  }
  return port ? `${name}${port}` : name;
}

let cache = null; // { tiles: [{ host, url, name, icon, pinned }], list: [{ url, title, icon }] }
let loading = null;

async function load() {
  const nothing = { tiles: [], list: [] };
  if (!Services.prefs.getBoolPref("browser.urlbar.suggest.history", true)) return nothing;
  const db = await PlacesUtils.promiseDBConnection();
  const rows = await db.executeCached(
    `SELECT url, title, frecency FROM moz_places
     WHERE hidden = 0 AND visit_count > 0 AND frecency > 0
     ORDER BY frecency DESC LIMIT 400`
  );
  const sites = new Map();
  const pages = [];
  for (const row of rows) {
    const url = row.getResultByName("url");
    const uri = URL.parse(url);
    if (!uri || !/^https?:$/.test(uri.protocol)) continue;
    const host = uri.host.replace(/^www\./, "");
    if (PASSING.test(host)) continue;
    const title = cleanTitle(row.getResultByName("title"));
    const frecency = row.getResultByName("frecency");
    let site = sites.get(host);
    if (!site) {
      // the highest page's own address gives the scheme, "www." and port
      sites.set(host, (site = { host, url: uri.origin + "/", page: url, score: 0, titles: [] }));
    }
    site.score += frecency;
    if (title) site.titles.push(title);
    pages.push({ url, title, host, root: uri.pathname == "/" && !uri.search });
  }

  const hidden = new Set(read(HIDDEN));
  const pinned = read(PINNED).filter(h => !hidden.has(h));
  const order = [
    ...pinned.map(h => sites.get(h) ?? { host: h, url: `https://${h}/`, page: `https://${h}/`, titles: [] }),
    ...[...sites.values()]
      .filter(s => !hidden.has(s.host) && !pinned.includes(s.host))
      .sort((a, b) => b.score - a.score),
  ];
  const tiles = [];
  const names = new Set();
  for (const s of order) {
    if (tiles.length == MAX_TILES) break;
    const name = siteName(s.host, s.titles);
    // en.wikipedia.org after wikipedia.org: the same site again
    if (names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    tiles.push({ host: s.host, url: s.url, page: s.page, name, icon: `page-icon:${s.page}`, pinned: pinned.includes(s.host) });
  }
  if (tiles.length < MIN_TILES) return nothing;

  // The list: the pages you use most, one per site, without the tiles themselves
  const onTiles = new Set(tiles.map(t => t.host));
  const tilePages = new Set(tiles.map(t => t.page)); // "Inbox - Gmail" is the Gmail tile
  const used = new Set();
  const titles = new Set();
  const list = [];
  for (const page of pages) {
    if (list.length == MAX_LIST) break;
    if (!page.title || used.has(page.host) || titles.has(page.title) || RESULTS.test(page.url)) continue;
    if (tilePages.has(page.url)) continue;
    if (page.root && (onTiles.has(page.host) || hidden.has(page.host))) continue;
    used.add(page.host);
    titles.add(page.title);
    list.push({ url: page.url, title: page.title, icon: `page-icon:${page.url}` });
  }
  // Firefox closes the bar's list when it's empty, and the tiles sit in it
  return list.length ? { tiles, list } : nothing;
}

export const DiaTiles = {
  get current() {
    return cache;
  },

  refresh() {
    loading ??= load()
      .then(found => (cache = found))
      .catch(e => {
        console.error("[command bar tiles] couldn't read your most used sites:", e);
        return (cache ??= { tiles: [], list: [] });
      })
      .finally(() => (loading = null));
    return loading;
  },

  // Changes made from a tile's menu
  async pin(host, on) {
    const list = read(PINNED).filter(h => h != host);
    if (on) list.push(host);
    write(PINNED, list);
    await loading;
    return this.refresh();
  },
  async hide(host) {
    write(PINNED, read(PINNED).filter(h => h != host));
    write(HIDDEN, [...new Set([...read(HIDDEN), host])]);
    await loading;
    return this.refresh();
  },
  get hiddenCount() {
    return read(HIDDEN).length;
  },
  async restoreHidden() {
    write(HIDDEN, []);
    await loading;
    return this.refresh();
  },
};

// ---------- The list under the tiles ----------
// Firefox fills the empty bar from its "top sites", which are what the tiles show. While
// the command bar has tiles, this gives it the list above instead. (Recent searches come
// from another part of Firefox and stay as they are.)
function replaceTopSites() {
  const provider = lazy.ProvidersManager.getInstanceForSap("urlbar").providers.find(
    p => p.name == "UrlbarProviderTopSites"
  );
  if (!provider || provider.__diaTiles) return;
  provider.__diaTiles = true;
  const original = provider.startQuery;
  provider.startQuery = async function (queryContext, addCallback) {
    const root = lazy.BrowserWindowTracker.getTopWindow({ allowPopups: true })?.document.documentElement;
    if (!root?.hasAttribute("commandbar-open")) return original.call(this, queryContext, addCallback);
    const instance = (this.queryInstance = {});
    const { tiles, list } = cache ?? (await DiaTiles.refresh());
    if (!tiles.length) return original.call(this, queryContext, addCallback);
    if (instance != this.queryInstance) return undefined; // another search has started
    const { RESULT_TYPE, RESULT_SOURCE } = lazy.UrlbarShared;
    let open = new Map();
    try {
      open = lazy.UrlbarProviderOpenTabs.getOpenTabUrls(queryContext.isPrivate);
    } catch (e) {}
    for (const page of list) {
      if (page.url == queryContext.currentPage) continue;
      const payload = { url: page.url, title: page.title, icon: page.icon };
      const [tab] = open.get(page.url) ?? [];
      if (Array.isArray(tab) && tab[0]) {
        try {
          payload.userContext = lazy.UrlbarUtils.getUserContextData(tab[0]);
        } catch (e) {}
      }
      addCallback(this, new lazy.UrlbarResult({
        type: tab ? RESULT_TYPE.TAB_SWITCH : RESULT_TYPE.URL,
        source: tab ? RESULT_SOURCE.TABS : RESULT_SOURCE.HISTORY,
        payload,
      }));
    }
    return undefined;
  };
}

try {
  replaceTopSites();
} catch (e) {
  console.error("[command bar tiles] couldn't change the list under the tiles:", e);
}
