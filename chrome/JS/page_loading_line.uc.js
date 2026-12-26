// ==UserScript==
// @name           Loading line
// @description    A thin line along the top of the page card while the page you're
//                 looking at loads, like Arc and Dia. It follows the real progress
//                 where Firefox reports it and creeps forward on its own otherwise, then
//                 fills up and fades when the page is ready. Switching to a tab that's
//                 still loading shows its line. In a split view each side has its own,
//                 under its own toolbar. Styles: styles/page/loading-line.css.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const tabbox = document.getElementById("tabbrowser-tabbox");
  const panels = document.getElementById("tabbrowser-tabpanels");
  if (!tabbox || !panels) return;
  const { html, onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const { STATE_START, STATE_STOP, STATE_IS_NETWORK } = Ci.nsIWebProgressListener;
  const JUST_STARTED = 0.08;
  const progress = new WeakMap(); // browser -> how far it has loaded (0-1), only while it loads

  // ---------- The lines ----------

  function makeLine(parent, id) {
    const bar = html("div", { class: "dia-loading-line", ...(id && { id }) });
    parent.append(bar);
    return { bar, browser: null, hideTimer: 0 }; // browser: the one it's showing
  }

  const mainLine = makeLine(tabbox, "dia-loading-bar"); // one page on screen
  const sideLines = new Map(); // a split view's panel -> its line

  const isSplit = () => panels.hasAttribute("splitview");

  // Which line shows which page now
  function match() {
    const wanted = new Map([[mainLine, isSplit() ? null : gBrowser.selectedBrowser]]);
    for (const [panel, line] of sideLines) {
      if (panel.isConnected) wanted.set(line, null);
      else sideLines.delete(panel);
    }
    if (isSplit()) {
      for (const panel of panels.querySelectorAll(":scope > .split-view-panel.split-view-panel-active")) {
        if (!sideLines.has(panel)) sideLines.set(panel, makeLine(panel));
        wanted.set(sideLines.get(panel), panel.querySelector("browser"));
      }
    }
    for (const [line, browser] of wanted) {
      if (line.browser == browser) continue;
      line.browser = browser;
      hide(line);
    }
    return [...wanted.keys()].filter(line => line.browser);
  }

  function draw(line) {
    line.bar.style.setProperty("--dia-loading", Math.min(1, progress.get(line.browser) ?? 0));
  }

  function hide(line) {
    clearTimeout(line.hideTimer);
    line.bar.removeAttribute("loading");
    line.bar.removeAttribute("done");
    line.bar.style.setProperty("--dia-loading", 0);
  }

  // Shows every page on screen that's loading, and keeps the lines moving
  let creep = 0;
  function update() {
    const loading = match().filter(line => progress.has(line.browser));
    for (const line of loading) {
      clearTimeout(line.hideTimer);
      line.bar.removeAttribute("done");
      line.bar.setAttribute("loading", "");
      draw(line);
    }
    if (!loading.length) {
      clearInterval(creep);
      creep = 0;
    }
    else creep ||= setInterval(moveOn, 250);
  }

  // Creep forward, slowing down on the way, so a line never sits still
  function moveOn() {
    for (const { browser } of match()) {
      const p = progress.get(browser);
      if (p != null) progress.set(browser, p + Math.max(0, 0.9 - p) * 0.06);
    }
    update();
  }

  // ---------- What the pages do ----------

  function start(browser) {
    progress.set(browser, JUST_STARTED);
    update();
  }

  function finish(browser) {
    progress.delete(browser);
    const line = match().find(line => line.browser == browser);
    if (line?.bar.hasAttribute("loading")) {
      line.bar.style.setProperty("--dia-loading", 1);
      line.bar.setAttribute("done", "");
      clearTimeout(line.hideTimer);
      line.hideTimer = setTimeout(() => hide(line), 450);
    }
    update();
  }

  function clear(browser) {
    if (!browser || !progress.has(browser)) return;
    progress.delete(browser);
    const line = match().find(line => line.browser == browser);
    if (line) hide(line);
    update();
  }

  const progressListener = {
    onStateChange(browser, webProgress, request, flags) {
      if (!webProgress?.isTopLevel || !(flags & STATE_IS_NETWORK)) return;
      if (flags & STATE_START) start(browser);
      else if (flags & STATE_STOP) finish(browser);
    },
    onProgressChange(browser, webProgress, request, curSelf, maxSelf, curTotal, maxTotal) {
      if (!webProgress?.isTopLevel || !(maxTotal > 0) || !progress.has(browser)) return;
      progress.set(browser, Math.max(progress.get(browser), (curTotal / maxTotal) * 0.95));
      update();
    },
  };
  gBrowser.addTabsProgressListener(progressListener);

  const onDiscarded = event => clear(event.target?.linkedBrowser);
  const onCrashed = event => clear(event.target);

  // Another tab, or a split view opened, closed or changed: the lines of what's on screen now
  gBrowser.tabContainer.addEventListener("TabSelect", update);
  gBrowser.tabContainer.addEventListener("TabBrowserDiscarded", onDiscarded);
  panels.addEventListener("oop-browser-crashed", onCrashed);
  for (const type of ["TabSplitViewActivate", "TabSplitViewDeactivate"]) window.addEventListener(type, update);
  const panelObserver = new MutationObserver(update);
  panelObserver.observe(panels, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["splitview", "class"],
  });

  onClose(() => {
    clearInterval(creep);
    clearTimeout(mainLine.hideTimer);
    for (const line of sideLines.values()) clearTimeout(line.hideTimer);
    panelObserver.disconnect();
    gBrowser.tabContainer.removeEventListener("TabBrowserDiscarded", onDiscarded);
    panels.removeEventListener("oop-browser-crashed", onCrashed);
    try { gBrowser.removeTabsProgressListener(progressListener); } catch (e) {}
  });
})();
