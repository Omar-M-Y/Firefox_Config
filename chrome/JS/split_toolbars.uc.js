// ==UserScript==
// @name           Split view toolbars
// @description    Dia-style split view: while a split is open, the main toolbar row is
//                 tucked away and each side gets its own toolbar on top of its card:
//                 back, forward, reload, the address ("site / page title"), and on the
//                 right buttons to swap the sides, open that side as its own tab, and
//                 close it. Clicking a toolbar switches to that side; clicking its
//                 address opens the command bar with that side's address (Ctrl+L does
//                 the same for the side you're on). The main toolbar comes back as
//                 soon as you leave the split. The split tabs in the tab bar lose their
//                 close buttons. Moving another tab into a side ("Move Tab to Split
//                 View" in the command bar) keeps the tab it replaces instead of
//                 closing it. Styles: styles/page/split-view.css.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const panels = document.getElementById("tabbrowser-tabpanels");
  if (!panels) return;
  const { html, xul, siteOf, pageAddress, pictureOfPage, onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const tabOf = panel => {
    const browser = panel.querySelector("browser");
    return browser ? gBrowser.getTabForBrowser(browser) : null;
  };

  // (icons are set in styles/page/split-view.css)
  function button(cls, title, onClick) {
    return html("button", {
      class: "dia-pane-button " + cls,
      title,
      onclick(e) {
        e.stopPropagation();
        onClick(e);
      },
    });
  }

  function makeBar(panel) {
    const tab = () => tabOf(panel);
    const browser = () => tab()?.linkedBrowser;
    const bar = html("div", "dia-pane-bar");

    const nav = html("div", "dia-pane-nav");
    nav.append(
      button("dia-pane-back", "Back", () => browser()?.goBack()),
      button("dia-pane-forward", "Forward", () => browser()?.goForward()),
      button("dia-pane-reload", "Reload", () => {
        const t = tab();
        if (!t) return;
        if (t.hasAttribute("busy")) t.linkedBrowser.stop();
        else t.linkedBrowser.reload();
      })
    );

    // The address: click to edit it in the command bar
    const address = html("div", "dia-pane-address");
    address.append(html("span", "dia-pane-host"), html("span", "dia-pane-title"));
    address.addEventListener("mousedown", e => {
      if (e.button == 0) e.preventDefault(); // don't blur an open command bar before click toggles/switches
    });
    address.addEventListener("click", e => {
      e.stopPropagation();
      const t = tab();
      if (!t) return;
      const switched = !t.selected;
      if (switched) gBrowser.selectedTab = t;
      if (switched && document.documentElement.hasAttribute("commandbar-open")) {
        window.openLocation?.(e); // dismiss for the old side so the reopen below targets the new side
      }
      setTimeout(() => window.openLocation?.(e), 0);
    });

    const actions = html("div", "dia-pane-actions");
    actions.append(
      button("dia-pane-swap", "Swap sides", () => tab()?.splitview?.reverseTabs("dia_toolbar")),
      button("dia-pane-unsplit", "Open as its own tab", () => {
        const t = tab();
        t?.splitview?.unsplitTabs("dia_toolbar");
        if (t) gBrowser.selectedTab = t;
      })
    );
    const close = button("dia-pane-close", "Close", () => {
      const t = tab();
      if (t) gBrowser.removeTab(t, { animate: true });
    });

    bar.append(nav, address, actions, close);
    // Click the toolbar: switch to this side. Middle-click: close it, like a tab.
    bar.addEventListener("click", () => {
      const t = tab();
      if (t && !t.selected) gBrowser.selectedTab = t;
    });
    bar.addEventListener("auxclick", e => {
      if (e.button != 1 || e.target.closest("button")) return;
      close.click();
    });
    panel.prepend(bar);
    return bar;
  }

  function fill(panel) {
    const tab = tabOf(panel);
    const bar = panel.querySelector(":scope > .dia-pane-bar") ?? makeBar(panel);
    if (!tab) return;
    const browser = tab.linkedBrowser;
    bar.querySelector(".dia-pane-host").textContent = siteOf(pageAddress(browser));
    bar.querySelector(".dia-pane-title").textContent = tab.label;
    bar.querySelector(".dia-pane-back").disabled = !browser.canGoBack;
    bar.querySelector(".dia-pane-forward").disabled = !browser.canGoForward;
    bar.toggleAttribute("busy", tab.hasAttribute("busy"));
    bar.toggleAttribute("selected", tab.selected);
    bar.toggleAttribute("pending", tab.hasAttribute("pending"));
  }

  // ---------- Each side's toolbar takes its own page's colour ----------
  // The colour along the top edge of what's on screen (the most common one, so a logo doesn't
  // throw it off), with black or white text, whichever reads better on it.
  async function sample(browser) {
    // Firefox's own pages (Settings, the tab chooser) come out black in a picture, but their
    // background can be read
    if (!browser.isRemoteBrowser) {
      const page = browser.contentDocument;
      for (const element of [page?.body, page?.documentElement]) {
        const colour = element && browser.contentWindow.getComputedStyle(element).backgroundColor;
        const rgb = colour?.match(/^rgb\((\d+), (\d+), (\d+)\)$/); // (not a see-through one)
        if (rgb) return rgb.slice(1).map(Number);
      }
      return null;
    }
    // (area left out: the part you can see. A given area counts from the top of the whole
    // page, so it would keep the colour of a banner you've scrolled past.)
    const canvas = await pictureOfPage(browser, { scale: 0.25, maxHeight: 2 }); // the top 8px
    if (!canvas) return null;
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    const counts = new Map();
    let best = null, bestCount = 0;
    for (let i = 0; i < data.length; i += 4) {
      const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
      const entry = counts.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      entry.n++; entry.r += data[i]; entry.g += data[i + 1]; entry.b += data[i + 2];
      counts.set(key, entry);
      if (entry.n > bestCount) { bestCount = entry.n; best = entry; }
    }
    if (!best) return null;
    return [best.r / best.n, best.g / best.n, best.b / best.n].map(Math.round);
  }

  const tintGen = new WeakMap(); // panel -> latest generation number

  function clearTint(panel) {
    panel.style.removeProperty("--dia-pane-bg");
    panel.style.removeProperty("--dia-pane-fg");
    panel.removeAttribute("dia-pane-light");
  }

  async function tint(panel) {
    const tab = tabOf(panel);
    if (!tab || tab.hasAttribute("pending") || !panel.classList.contains("split-view-panel-active")) return;
    const browser = tab.linkedBrowser;
    const gen = (tintGen.get(panel) ?? 0) + 1;
    tintGen.set(panel, gen);
    try {
      const rgb = await sample(browser);
      if (
        window.closed ||
        tintGen.get(panel) !== gen ||
        tabOf(panel) !== tab ||
        !panel.classList.contains("split-view-panel-active")
      ) {
        return;
      }
      if (!rgb) {
        if (!browser.isRemoteBrowser) clearTint(panel);
        return;
      }
      const [r, g, b] = rgb;
      const light = (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
      panel.style.setProperty("--dia-pane-bg", `rgb(${r} ${g} ${b})`);
      panel.style.setProperty("--dia-pane-fg", light ? "rgb(21 20 26)" : "rgb(251 251 254)");
      panel.toggleAttribute("dia-pane-light", light);
    } catch (e) {
      // the page isn't drawn yet, or can't be: keep the last colour
    }
  }

  let tintTimer = 0;
  function tintSoon(delay = 250) {
    clearTimeout(tintTimer);
    tintTimer = setTimeout(() => {
      for (const panel of panels.querySelectorAll(".split-view-panel.split-view-panel-active")) tint(panel);
    }, delay);
  }
  // Scrolling: check while it moves, and once more when it has settled
  const inSplit = () => document.documentElement.hasAttribute("dia-split");
  let scrollTimer = 0, settleTimer = 0;
  function scrolled() {
    if (!inSplit()) return;
    scrollTimer ||= setTimeout(() => {
      scrollTimer = 0;
      tintSoon(0);
    }, 200);
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => tintSoon(0), 600);
  }
  panels.addEventListener("wheel", scrolled, { capture: true, passive: true });
  panels.addEventListener("keyup", scrolled, true);
  panels.addEventListener("mouseup", scrolled, true); // dragging the scroll bar
  // Adaptive Tab Bar Colour has just recoloured the window: the page's top has changed
  const themeChanged = () => { if (inSplit()) tintSoon(50); };
  Services.obs.addObserver(themeChanged, "lightweight-theme-styling-update");
  // Pages also change colour as they load or switch theme: re-check occasionally while idle
  const idleTintTimer = setInterval(() => {
    if (inSplit() && !document.hidden) tintSoon(0);
  }, 10000);

  // ---------- The main toolbar's buttons ----------
  // That toolbar is tucked away while you're in a split, so these go beside the window
  // buttons, and back to their own place afterwards
  const TOOLS = ["dia-media", "downloads-button", "unified-extensions-button", "PanelUI-button"];
  const tools = xul("hbox", { id: "dia-split-tools" });
  document.querySelector("#TabsToolbar .titlebar-buttonbox-container")?.before(tools);
  let places = []; // { button, parent, next }: where each came from

  function moveTools(split) {
    if (!tools.isConnected) return;
    if (split) {
      for (const id of TOOLS) {
        const button = document.getElementById(id);
        if (!button?.closest("#nav-bar")) continue; // already moved, removed, or placed elsewhere
        places.push({ button, parent: button.parentNode, next: button.nextSibling });
      }
      // Keep TOOLS order inside #dia-split-tools even if one (e.g. #dia-media) appeared late
      for (const id of TOOLS) {
        const button = document.getElementById(id);
        if (button && places.some(p => p.button === button)) tools.append(button);
      }
      return;
    }
    if (!places.length) return;
    // The last one first: its neighbour is in place again by then
    for (const { button, parent, next } of places.reverse()) {
      if (parent?.isConnected) {
        parent.insertBefore(button, next?.parentNode == parent ? next : null);
      }
    }
    places = [];
  }

  // Put tools back into #nav-bar synchronously before Customize Mode inspects it
  const onBeforeCustomization = () => moveTools(false);
  const onAfterCustomization = () => refresh();
  window.gNavToolbox?.addEventListener("beforecustomization", onBeforeCustomization);
  window.gNavToolbox?.addEventListener("aftercustomization", onAfterCustomization);

  // Ctrl+D: the bookmark's box opens from the address of the side you're on (the star is in
  // the hidden toolbar, and the box closed at once)
  const star = Object.getOwnPropertyDescriptor(BookmarkingUI, "anchor");
  if (star?.get) {
    Object.defineProperty(BookmarkingUI, "anchor", {
      configurable: true,
      enumerable: true,
      get() {
        const address = inSplit() && panels.querySelector(".split-view-panel.deck-selected > .dia-pane-bar > .dia-pane-address");
        return address || star.get.call(this);
      },
    });
  }

  let queued = false;
  function refresh() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      // A split left with only one tab (its other side went somewhere without the
      // split noticing) shows one half of the pill and a pane that isn't in it: turn it
      // back into a normal tab, as Firefox does when a side is closed
      for (const wrapper of gBrowser.tabContainer.querySelectorAll("tab-split-view-wrapper")) {
        if (wrapper.tabs?.length < 2) {
          console.warn("[Split view] a split had", wrapper.tabs?.length, "tab(s); unsplitting it");
          try {
            wrapper.unsplitTabs("dia_one_tab");
          } catch (e) {
            console.error("[Split view] couldn't unsplit:", e);
          }
        }
      }
      for (const panel of panels.querySelectorAll(".split-view-panel")) fill(panel);
      // The main toolbar row is tucked away while you're in a split
      document.documentElement.toggleAttribute("dia-split", !!gBrowser.selectedTab?.splitview);
      moveTools(inSplit() && !document.documentElement.hasAttribute("customizing"));
      if (gBrowser.selectedTab?.splitview) tintSoon();
    });
  }

  // ---------- Moving a tab into a split keeps the tab it replaces ----------
  // ("Move Tab to Split View" in the command bar, and anything else that replaces a
  // side.) Firefox closes the replaced tab; here it's kept as a normal tab just after
  // the split, and the new tab takes its side.
  const Wrapper = customElements.get("tab-split-view-wrapper");
  if (Wrapper && !Wrapper.prototype.__diaKeepReplaced) {
    const replaceTab = Wrapper.prototype.replaceTab;
    Wrapper.prototype.replaceTab = function (tabToReplace, newTab) {
      try {
        const browser = (this.ownerDocument?.defaultView ?? window).gBrowser;
        const tabs = [...this.tabs];
        const side = tabs.indexOf(tabToReplace);
        const other = tabs.find(t => t != tabToReplace);
        // Firefox's "choose a tab" page in an empty side, and blank new tabs, are
        // meant to go: replace those the normal way
        const url = tabToReplace?.linkedBrowser?.currentURI?.spec ?? "";
        const throwaway = /^about:(opentabs|newtab|home|blank)$/.test(url);
        const invalidNew = !newTab || !newTab.isConnected || newTab.pinned || newTab.hidden || newTab.splitview;
        if (throwaway || side < 0 || !other || invalidNew || newTab == other || newTab == tabToReplace) {
          return replaceTab.call(this, tabToReplace, newTab);
        }
        this.unsplitTabs("dia_replace");
        browser.addTabSplitView(side == 0 ? [newTab, other] : [other, newTab], { insertBefore: tabToReplace });
        browser.selectedTab = newTab;
        return undefined;
      } catch (e) {
        console.error("[Split view] couldn't keep the replaced tab:", e);
        if (this.tabs?.length >= 2) return replaceTab.call(this, tabToReplace, newTab);
        return undefined;
      }
    };
    Wrapper.prototype.__diaKeepReplaced = true;
  }

  for (const type of ["TabSelect", "TabAttrModified", "TabSplitViewActivate", "TabSplitViewDeactivate", "TabClose"]) {
    gBrowser.tabContainer.addEventListener(type, refresh);
  }
  window.addEventListener("TabSplitViewActivate", refresh);
  window.addEventListener("TabSplitViewDeactivate", refresh);
  // Back/forward availability changes when a side navigates
  const progressListener = {
    onLocationChange: refresh,
    onStateChange: refresh,
  };
  gBrowser.addTabsProgressListener(progressListener);
  // Panels added or removed, and panels becoming split ones (only these, so the bars'
  // own text changes don't set this off again)
  const childObserver = new MutationObserver(refresh);
  childObserver.observe(panels, { childList: true });
  const attrObserver = new MutationObserver(refresh);
  attrObserver.observe(panels, { subtree: true, attributes: true, attributeFilter: ["class", "column"] });
  onClose(() => {
    Services.obs.removeObserver(themeChanged, "lightweight-theme-styling-update");
    clearInterval(idleTintTimer);
    clearTimeout(tintTimer);
    clearTimeout(scrollTimer);
    clearTimeout(settleTimer);
    window.gNavToolbox?.removeEventListener("beforecustomization", onBeforeCustomization);
    window.gNavToolbox?.removeEventListener("aftercustomization", onAfterCustomization);
    childObserver.disconnect();
    attrObserver.disconnect();
    try { gBrowser.removeTabsProgressListener(progressListener); } catch (e) {}
  });
  refresh();
})();
