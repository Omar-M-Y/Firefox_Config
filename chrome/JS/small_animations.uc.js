// ==UserScript==
// @name           Small animations
// @description    The bookmark star pops when you save the page you're on, and the two
//                 sides of a new split view settle in. The other small animations, and the
//                 speed of everything, are in styles/settings.css.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { motionSpeed, cssValue, onClose } = ChromeUtils.importESModule(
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

  // ---------- New split view ----------
  // The sides grow the last bit into place. Only a picture of them is scaled, their size
  // doesn't change: that would make the pages rearrange themselves. The page you were
  // already on doesn't fade, or it would blink.
  gBrowser.tabContainer.addEventListener("SplitViewCreated", () => {
    const already = gBrowser.selectedTab.linkedPanel;
    requestAnimationFrame(() => {
      if (!speed()) return;
      for (const side of gBrowser.tabpanels.querySelectorAll(".split-view-panel.split-view-panel-active")) {
        side.animate({ scale: [0.985, 1] }, { duration: 280 * speed(), easing: curve("--spring-snappy") });
        if (side.id != already) {
          side.animate({ opacity: [0, 1] }, { duration: 220 * speed(), easing: curve("--ease-micro") });
        }
      }
    });
  });
})();
