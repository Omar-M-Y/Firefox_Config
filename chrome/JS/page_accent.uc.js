// ==UserScript==
// @name           Accent from the page
// @description    Gives the interface the colour of the site you're on, taken from its
//                 icon: the outline round the address bar, addresses in its list, the
//                 loading line, and so on. Icons without colour and Firefox's own pages
//                 give silver. Only the hue is taken; styles/base/colours.css makes the colour.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { pageAddress, onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  const { coloursOf } = ChromeUtils.importESModule("chrome://userscripts/content/lib/colours.sys.mjs");
  const root = document.documentElement;
  const NONE = { hue: 0, chroma: 0 };
  const known = new Map(); // icon -> its colours
  let wanted = null; // the icon being looked at

  function show({ hue, chroma }) {
    root.style.setProperty("--dia-accent-hue", hue.toFixed(1));
    // a little colour in an icon is enough for a clear accent
    root.style.setProperty("--dia-accent-colour", chroma ? Math.max(0.7, chroma).toFixed(2) : "0");
  }

  let waiting = null;
  let shownFor = null; // the tab the colour belongs to

  function update() {
    const tab = gBrowser.selectedTab;
    const switched = tab !== shownFor;
    const isWeb = /^https?:/i.test(pageAddress(tab.linkedBrowser));
    const icon = isWeb ? tab.getAttribute("image") : null;
    clearTimeout(waiting);
    // Firefox takes the icon away for a moment while a page loads. Keep the colour until
    // the new one arrives, or until it's clear there isn't one.
    if (!icon && !switched && isWeb) {
      if (wanted) waiting = setTimeout(tab.hasAttribute("busy") ? update : () => use(null), 1000);
      return;
    }
    shownFor = tab;
    use(icon);
  }

  function use(icon) {
    if (icon === wanted) return;
    wanted = icon;
    if (!icon) return show(NONE);
    if (known.has(icon)) return show(known.get(icon));
    const image = new Image();
    image.onload = () => {
      let found = NONE;
      try {
        found = coloursOf(image, document);
      } catch (e) {} // a picture that can't be read: silver
      if (known.size > 100) known.clear();
      known.set(icon, found);
      if (wanted === icon) show(found);
    };
    image.onerror = () => wanted === icon && show(NONE);
    image.src = icon;
  }

  gBrowser.tabContainer.addEventListener("TabSelect", update);
  gBrowser.tabContainer.addEventListener("TabAttrModified", event => {
    if (event.target === gBrowser.selectedTab) update();
  });
  const progressListener = { onLocationChange: () => setTimeout(update) };
  gBrowser.addProgressListener(progressListener);
  onClose(() => {
    clearTimeout(waiting);
    try { gBrowser.removeProgressListener(progressListener); } catch (e) {}
  });
  show(NONE);
  update();
})();
