// ==UserScript==
// @name           Zoom message
// @description    Zooming a page (Ctrl with + or -, or the mouse wheel) shows how far at the
//                 top of the page for a moment, like "110%", with a button that puts it
//                 back. It waits while the mouse is on it.
//                 Only when you zoom: not when a page opens at the size you left it. The
//                 PDF viewer and reading mode have a zoom of their own.
//                 Its look: styles/page/message.css
// ==/UserScript==

(function () {
  const { FullZoom, ZoomManager } = window;
  if (!window.gBrowser || !FullZoom) return;
  const { html, topMessages, shortcutLabel } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  const { ZoomUI } = ChromeUtils.importESModule("resource:///modules/ZoomUI.sys.mjs");

  const SHOW_MS = 2000;
  let timer = 0;
  let shownBrowser = null;

  const percent = html("span", "dia-zoom-percent");
  const resetButton = html("button", {
    title: shortcutLabel("Ctrl+0"),
    onmousedown: event => event.preventDefault(), // the page keeps the cursor
    onclick: () => {
      if (shownBrowser && shownBrowser != gBrowser.selectedBrowser) FullZoom.reset(shownBrowser);
      else FullZoom.resetFromURLBar();
    },
  }, "Reset");
  const message = html("div", {
    id: "dia-zoom",
    class: "dia-toast",
    role: "status",
    onmouseenter: () => clearTimeout(timer),
    onmouseleave: () => hideSoon(),
  }, percent, resetButton);

  function hideSoon() {
    clearTimeout(timer);
    if (message.matches(":hover")) return;
    timer = setTimeout(hide, SHOW_MS);
  }

  function hide() {
    clearTimeout(timer);
    message.removeAttribute("show");
  }

  async function show(browser) {
    const normal = await ZoomUI.getGlobalValue(); // Settings > default zoom
    if (!browser?.isConnected) return;
    const selected = gBrowser.selectedBrowser;
    const tab = gBrowser.getTabForBrowser(browser);
    const inActiveSplit = !!tab?.splitview && tab.splitview === gBrowser.selectedTab?.splitview;
    if (browser != selected && !inActiveSplit) return;
    shownBrowser = browser;
    const zoom = Math.round(ZoomManager.getZoomForBrowser(browser) * 100);
    percent.textContent = `${zoom}%`;
    resetButton.hidden = zoom == Math.round(normal * 100);
    const messages = topMessages();
    if (browser != selected) {
      const page = browser.getBoundingClientRect();
      if (page?.height) {
        const middle = page.left + page.width / 2;
        let top = page.top + 16;
        const findBar = browser.closest(".browserContainer")?.querySelector(":scope > findbar:not([hidden])");
        if (findBar) {
          const bar = findBar.getBoundingClientRect();
          if (bar.top < page.top + page.height / 2 && bar.left < middle + 110) {
            top = Math.max(top, bar.bottom + 8);
          }
        }
        messages.style.left = middle + "px";
        messages.style.top = top + "px";
      }
    }
    if (!message.isConnected) messages.append(message);
    message.setAttribute("show", "");
    hideSoon();
  }

  // The four ways you can change it all come through here. (Listening for the zoom itself
  // would also catch Firefox putting a site back to the size you left it.)
  for (const name of ["enlarge", "reduce", "reset", "setZoom"]) {
    const original = FullZoom[name];
    FullZoom[name] = function (...args) {
      const result = original.apply(this, args);
      const browser = (name == "setZoom" ? args[1] : args[0]) ?? gBrowser.selectedBrowser;
      const ownZoom = !browser || browser.currentURI?.spec?.startsWith("about:reader") || this._isPDFViewer(browser);
      if (!ownZoom) {
        Promise.resolve(name == "reset" ? result : null)
          .then(() => show(browser))
          .catch(e => console.error("[Zoom message]", e));
      }
      return result;
    };
  }

  // Another tab: gone. The other side of a split: that side's zoom, as the message moves there
  gBrowser.tabContainer.addEventListener("TabSelect", event => {
    const { splitview } = gBrowser.selectedTab;
    const sameSplit = !!splitview && splitview == event.detail?.previousTab?.splitview;
    if (sameSplit && message.hasAttribute("show")) {
      show(gBrowser.selectedBrowser).catch(e => console.error("[Zoom message]", e));
    } else {
      hide();
    }
  });
  window.__diaZoom = true; // for update_check.uc.js
})();
