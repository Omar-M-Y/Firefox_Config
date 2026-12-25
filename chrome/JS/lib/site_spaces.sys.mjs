// Sites that always open in one space ("Always open github.com in Work"). Used by
// tabs_spaces.uc.js, and by window_mini.uc.js for Little Firefox.
// The list is the "dia.spaces.sites" setting: [{ site: "github.com", id: <space> }, ...]

import { readList } from "chrome://userscripts/content/lib/helpers.sys.mjs";

/**
 * A page that starts loading in a tab: the tab and its browser, the address, and how to open
 * it again in another space. null when it has to be left alone: it isn't a tab of this window,
 * or it's a redirect, a form or a pop-up (signing in through another site would break).
 */
export function pageStarting(channel, window) {
  const info = channel.loadInfo;
  if (info?.externalContentPolicyType != Ci.nsIContentPolicy.TYPE_DOCUMENT || info.redirectChain.length) return null;
  const browser = info.targetBrowsingContext?.embedderElement;
  if (browser?.ownerDocument != window.document || browser.browsingContext.opener) return null;
  if (channel.QueryInterface(Ci.nsIHttpChannel).requestMethod != "GET") return null;
  const tab = window.gBrowser.getTabForBrowser(browser);
  if (!tab) return null;
  return {
    tab,
    browser,
    uri: channel.URI,
    optionsFor: id => ({
      userContextId: id,
      triggeringPrincipal: principalIn(id, info.triggeringPrincipal),
      referrerInfo: channel.referrerInfo,
      skipAnimation: true,
    }),
  };
}

/** The page that asked for the load, as the same page in another space. */
export function principalIn(id, principal) {
  if (!principal?.isContentPrincipal) return principal ?? Services.scriptSecurityManager.getSystemPrincipal();
  return Services.scriptSecurityManager.principalWithOA(principal, { ...principal.originAttributes, userContextId: id });
}

/** The space of a site ("github.com") on the list, or null. */
export function spaceForSite(site) {
  return (site && readList("dia.spaces.sites").find(entry => entry.site == site)?.id) ?? null;
}
