// ==UserScript==
// @name           Loading line
// @description    A thin line along the top of the page card while the page you're
//                 looking at loads, like Arc and Dia. It follows the real progress
//                 where Firefox reports it and creeps forward on its own otherwise, then
//                 fills up and fades when the page is ready. Switching to a tab that's
//                 still loading shows its line. Styles: styles/page/loading-line.css.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const tabbox = document.getElementById("tabbrowser-tabbox");
  if (!tabbox) return;
  const { html } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const bar = html("div", { id: "dia-loading-bar" });
  tabbox.append(bar);

  const { STATE_START, STATE_STOP, STATE_IS_NETWORK } = Ci.nsIWebProgressListener;
  const progress = new WeakMap(); // browser -> how far it has loaded (0-1)
  let creep = null;
  let hideTimer = null;

  function set(p) {
    bar.style.setProperty("--dia-loading", Math.max(0, Math.min(1, p)));
  }

  function start(browser) {
    progress.set(browser, 0.08);
    if (browser == gBrowser.selectedBrowser) show(browser);
  }

  function show(browser) {
    clearTimeout(hideTimer);
    clearInterval(creep);
    bar.removeAttribute("done");
    bar.setAttribute("loading", "");
    set(progress.get(browser) ?? 0.08);
    // Creep forward, slowing down as it goes, so it never sits still
    creep = setInterval(() => {
      const p = progress.get(browser) ?? 0;
      const next = p + (0.9 - p) * 0.06;
      progress.set(browser, next);
      if (browser == gBrowser.selectedBrowser) set(next);
    }, 250);
  }

  function finish(browser) {
    progress.delete(browser);
    if (browser != gBrowser.selectedBrowser) return;
    clearInterval(creep);
    if (!bar.hasAttribute("loading")) return;
    set(1);
    bar.setAttribute("done", "");
    hideTimer = setTimeout(() => {
      bar.removeAttribute("loading");
      bar.removeAttribute("done");
      set(0);
    }, 450);
  }

  function hideNow() {
    clearInterval(creep);
    clearTimeout(hideTimer);
    bar.removeAttribute("loading");
    bar.removeAttribute("done");
    set(0);
  }

  // Only the page you're looking at (Firefox gives these for the selected tab)
  gBrowser.addProgressListener({
    QueryInterface: ChromeUtils.generateQI(["nsIWebProgressListener", "nsISupportsWeakReference"]),
    onStateChange(webProgress, request, flags) {
      if (!webProgress?.isTopLevel || !(flags & STATE_IS_NETWORK)) return;
      const browser = gBrowser.selectedBrowser;
      if (flags & STATE_START) start(browser);
      else if (flags & STATE_STOP) finish(browser);
    },
    onProgressChange(webProgress, request, curSelf, maxSelf, curTotal, maxTotal) {
      if (!webProgress?.isTopLevel || !(maxTotal > 0)) return;
      const browser = gBrowser.selectedBrowser;
      const p = Math.max(progress.get(browser) ?? 0, (curTotal / maxTotal) * 0.95);
      progress.set(browser, p);
      if (bar.hasAttribute("loading") && !bar.hasAttribute("done")) set(p);
    },
    onLocationChange() {},
    onStatusChange() {},
    onSecurityChange() {},
    onContentBlockingEvent() {},
  });

  // Switching tabs: show the new tab's own loading, or nothing
  gBrowser.tabContainer.addEventListener("TabSelect", () => {
    const tab = gBrowser.selectedTab;
    if (tab.hasAttribute("busy")) show(tab.linkedBrowser);
    else hideNow();
  });
})();
