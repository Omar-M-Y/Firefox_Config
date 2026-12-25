// ==UserScript==
// @name           Simple address
// @description    At rest, the address bar shows only the site ("example.com"), centred:
//                 in the bar, or in a mini window in the middle of the window. Hovering,
//                 clicking or typing brings back the full address: the name glides to
//                 where the address starts and turns into it. The real address is always
//                 there underneath; styles/toolbar/address-bar-name.css decides when to show which. Pages
//                 without a site (about:...) keep their address. In split view the two
//                 toolbars do the same with their own label (styles/page/split-view.css).
// ==/UserScript==

(function () {
  const { html, isMini, siteOf, pageAddress, onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  let tries = 0;

  function start() {
    const urlbar = document.getElementById("urlbar");
    const box = urlbar?.querySelector(".urlbar-input-box");
    if (!box || !window.gBrowser?.addProgressListener) {
      if (tries++ < 40) setTimeout(start, 50);
      return;
    }
    if (box.querySelector(".dia-site")) return;
    const label = html("span", { class: "dia-site", "aria-hidden": "true" }); // (screen readers have the full address)
    box.append(label);

    let last = null;
    let restWidth = 0; // the room for the name when the bar isn't hovered
    let leftAt = 0; // when the mouse last left the bar
    function measure() {
      // (the command bar moves the address bar: measured again when it's back)
      if (!urlbar.hasAttribute("dia-site") || urlbar.hasAttribute("commandbar")) return;
      if (urlbar.matches(":focus-within")) return;
      const hovered = urlbar.matches(":hover");
      const room = box.getBoundingClientRect();
      if (!room.width) return;
      // Hovered, its icons show and take some room: go by the room there is without them.
      // (Tabs can change while it's hovered, by scrolling on it: the name's new place has
      // to be known before the mouse leaves, so it can glide there.)
      if (!hovered) restWidth = room.width;
      const space = hovered && restWidth ? restWidth : room.width;
      const width = label.offsetWidth;
      // A name too long to fit would lose its end, the part that says whose site it is:
      // leave those to Firefox's own address, which scrolls to it
      if (width > space) {
        urlbar.removeAttribute("dia-site");
        return;
      }
      const bar = urlbar.getBoundingClientRect();
      const middle = isMini ? window.innerWidth / 2 : bar.left + bar.width / 2;
      const left = Math.round(Math.max(0, Math.min(middle - width / 2 - room.left, space - width)));
      if (left === last) return;
      last = left;
      const place = `${left}px`;
      // Hovered (the name is away) or just left (it's gliding back): keep the animation
      if (hovered || performance.now() - leftAt < 600) {
        label.style.setProperty("--dia-site-left", place);
        return;
      }
      // Another site or window size: straight to its place. It only glides on hover.
      label.style.transition = "none";
      label.style.setProperty("--dia-site-left", place);
      void label.offsetWidth;
      label.style.transition = "";
    }

    function update() {
      const host = siteOf(pageAddress(gBrowser.selectedBrowser));
      if (label.textContent !== host) label.textContent = host;
      // Coming from a page without a site: place the name afresh, so it doesn't slide in
      if (host && !urlbar.hasAttribute("dia-site")) last = null;
      urlbar.toggleAttribute("dia-site", !!host);
      measure();
    }

    const sizes = new ResizeObserver(measure);
    sizes.observe(label);
    sizes.observe(box);
    urlbar.addEventListener("mouseleave", () => {
      leftAt = performance.now();
      setTimeout(measure);
    });
    // Coming from a new tab, the bar has the cursor until just after the tab changes
    urlbar.addEventListener("focusout", () => setTimeout(measure));
    const listener = { onLocationChange: update, onSecurityChange: update };
    gBrowser.addProgressListener(listener);
    window.addEventListener("resize", update); // a name may fit now, or not any more
    onClose(() => {
      sizes.disconnect();
      gBrowser.removeProgressListener(listener);
    });
    update();
  }

  start();
})();
