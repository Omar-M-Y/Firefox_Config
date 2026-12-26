// ==UserScript==
// @name           Small animations
// @description    The bookmark star pops when you save the page you're on, and the two
//                 sides of a new split view settle in. A new tab also pops up when there
//                 are so many that the tab bar scrolls (the usual pop is in
//                 styles/tabs/open-close.css). The speed of everything is in
//                 styles/settings.css.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { motionSpeed, cssTime, cssValue, onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const speed = () => (window.gReduceMotion ? 0 : motionSpeed());
  const curve = name => cssValue(name) || "ease-out";

  // ---------- Bookmark star ----------
  // Only when a bookmark is added, not each time you come to a page that has one
  const added = events => {
    const here = gBrowser.currentURI?.spec;
    const star = document.getElementById("star-button");
    const time = 280 * speed();
    if (!star || !time || !events.some(event => event.url == here)) return;
    star.animate([{ scale: 0.6 }, { scale: 1 }], { duration: time, easing: curve("--spring-snappy") });
  };
  PlacesObservers.addListener(["bookmark-added"], added);
  onClose(() => PlacesObservers.removeListener(["bookmark-added"], added));

  // ---------- A new tab in a tab bar that scrolls ----------
  // Firefox shows it at once there, without the opening that the styles animate
  let opened = [];
  gBrowser.tabContainer.addEventListener("TabOpen", event => {
    if (!gBrowser.tabContainer.overflowing || event.target.pinned) return;
    opened.push(event.target);
    if (opened.length > 1) return;
    requestAnimationFrame(() => {
      const tabs = opened;
      opened = [];
      if (tabs.length > 1 || !speed()) return; // many at once: a window being restored
      tabs[0].querySelector(".tab-stack")?.animate(
        { scale: [cssValue("--dia-tab-pop-from") || 0.7, 1] },
        { duration: cssTime("--dia-tab-open-time"), easing: curve("--dia-tab-bounce") }
      );
    });
  });

  // ---------- New split view ----------
  // The sides grow the last bit into place. Only a picture of them is scaled, their size
  // doesn't change: that would make the pages rearrange themselves. The page you were
  // already on doesn't fade, or it would blink.
  gBrowser.tabContainer.addEventListener("SplitViewCreated", event => {
    const splitView = event.target;
    const already = gBrowser.selectedTab.linkedPanel;
    requestAnimationFrame(() => {
      if (!speed()) return;
      if (
        splitView &&
        (!splitView.isConnected ||
          (!splitView.contains?.(gBrowser.selectedTab) && !splitView.tabs?.includes?.(gBrowser.selectedTab)))
      ) {
        return;
      }
      for (const side of gBrowser.tabpanels.querySelectorAll(".split-view-panel.split-view-panel-active")) {
        side.animate({ scale: [0.985, 1] }, { duration: 280 * speed(), easing: curve("--spring-snappy") });
        if (side.id != already) {
          side.animate({ opacity: [0, 1] }, { duration: 220 * speed(), easing: curve("--ease-micro") });
        }
      }
    });
  });
})();
