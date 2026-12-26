// ==UserScript==
// @name           Pinned tabs spring
// @description    Pinning a tab makes its little square pop up, and the other tabs spring
//                 over to make room. Unpinning it does the same the other way, and closing a
//                 pinned tab shrinks it away. Firefox moves these tabs in one jump, so this
//                 notes where every tab was and lets it travel from there. Times and bounce:
//                 --dia-tab-... in styles/settings.css.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { html, isMini, whenReady, motionSpeed, cssTime, cssValue } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  if (isMini) return;

  const strip = gBrowser.tabContainer;
  const ID = "dia-pins"; // the name of this script's animations
  let ready = false;
  whenReady(() => (ready = true)); // not for tabs being restored at startup

  // Not while you drag a tab (Firefox moves the tabs itself then), and not when going to
  // another space, which swaps the pinned tabs
  const wanted = () =>
    ready && !window.gReduceMotion && motionSpeed() > 0 &&
    strip.getAttribute("orient") == "horizontal" && !strip.hasAttribute("movingtab") &&
    !strip.hasAttribute("dia-moving-pins");

  // What stands in the tab bar, from left to right: tabs, groups' names, split pairs, the +
  function items() {
    const found = [];
    const look = parent => {
      if (!parent) return;
      for (const element of parent.children) {
        const display = window.getComputedStyle(element).display;
        if (display == "contents") look(element);
        else if (display != "none") found.push(element);
      }
    };
    look(document.getElementById("pinned-tabs-container"));
    look(document.getElementById("tabbrowser-arrowscrollbox"));
    return found;
  }

  // ---------- Before and after ----------

  let before = null; // element -> where it was, until the tabs have moved
  let popping = new Set(); // tabs pinned or unpinned just now
  let closing = false;

  function note() {
    if (before) return; // several at once: they move together
    before = new Map(items().map(element => [element, element.getBoundingClientRect().left]));
    window.requestAnimationFrame(play); // before anything new is on screen
  }

  function play() {
    const was = before;
    const pops = popping;
    const time = cssTime(closing ? "--dia-tab-close-time" : "--dia-tab-open-time");
    before = null;
    popping = new Set();
    closing = false;

    const now = items();
    for (const element of now) {
      for (const animation of element.getAnimations({ subtree: true })) if (animation.id == ID) animation.cancel();
    }
    const places = now.map(element => element.getBoundingClientRect().left);
    now.forEach((element, i) => {
      if (pops.has(element)) {
        element.querySelector(".tab-stack")?.animate(
          { scale: [cssValue("--dia-tab-pop-from") || 0.7, 1] },
          { id: ID, duration: time, easing: cssValue("--dia-tab-bounce") || "ease-out" }
        );
        return;
      }
      const distance = (was.get(element) ?? places[i]) - places[i];
      if (Math.abs(distance) < 1) return;
      element.animate(
        { translate: [`${distance}px`, "0px"] },
        { id: ID, duration: time, easing: cssValue("--dia-tab-ease") || "ease-out" }
      );
    });
  }

  for (const name of ["pinTab", "unpinTab"]) {
    const original = gBrowser[name];
    gBrowser[name] = function (tab, ...rest) {
      const moves = tab && !tab.closing && !tab.hidden && tab.pinned == (name == "unpinTab") && wanted();
      if (moves) {
        note();
        popping.add(tab);
      }
      return original.call(this, tab, ...rest);
    };
  }

  // ---------- Closing a pinned tab ----------
  // The tab itself is gone at once, so a small copy of it shrinks in its place

  strip.addEventListener("TabClose", event => {
    const tab = event.target;
    if (!tab.pinned || tab.hidden || event.detail?.adoptedBy || !wanted()) return;
    note();
    closing = true;

    const square = tab.querySelector(".tab-background");
    const icon = tab.querySelector(".tab-icon-image");
    if (!square || !icon) return;
    const place = square.getBoundingClientRect();
    const inner = icon.getBoundingClientRect();
    const copy = html("div", { class: "dia-pin-copy" });
    copy.style.cssText = `left: ${place.left}px; top: ${place.top}px; width: ${place.width}px; height: ${place.height}px;`;
    copy.style.background = window.getComputedStyle(square).backgroundColor;
    if (inner.width && icon.src) copy.append(html("img", { src: icon.src, alt: "" }));
    document.documentElement.append(copy);
    copy.animate(
      { scale: [1, 0.4], opacity: [1, 0] },
      { duration: cssTime("--dur-ui"), easing: cssValue("--ease-micro") || "ease-out", fill: "forwards" }
    ).finished.finally(() => copy.remove());
  });
})();
