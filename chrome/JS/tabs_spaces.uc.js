// ==UserScript==
// @name           Spaces
// @description    Arc-style spaces built on Firefox's own containers. Coloured dots
//                 at the left of the tab bar, one per space; the window shows only the
//                 tabs of the space you're in. Each space (except Home) is a permanent
//                 container, so it also keeps its own logins and cookies.
//                 - Click a dot (or Ctrl+Alt+1-9) to switch, or scroll over the dots: up
//                   goes right, down goes left, like scrolling over the address bar.
//                 - + adds a space (a new container); right-click a dot to rename it,
//                   change its colour or delete it.
//                 - New tabs open in the space you're in; links open in their tab's
//                   space. Right-click a tab > "Move to space" to move it.
//                 - Firefox's container menus only offer your spaces ("Open link in space"),
//                   and go to the one you pick.
//                 - Pinned tabs belong to their space too. Right-click one > "Show in every
//                   space" to have it everywhere.
//                 - Sites can have a space: right-click a tab > "Always open (site) in
//                   (space)". From then on its links open there by themselves. The list is
//                   under right-click on a dot, and in the "dia.spaces.sites" setting.
//                 - The space's colour tints the frame: --dia-space-tint in settings.css.
//                 - Opening a tab from another space (command bar search, Ctrl+Shift+T)
//                   switches to that space.
//                 - Closing a space's last tab leaves a new tab in it. Closing that one too
//                   takes you to the space you used before.
//                 The list is kept in the "dia.spaces" setting; which space each window is
//                 in survives restarts. Styles: styles/tabs/spaces.css.
// ==/UserScript==

(function () {
  const { isMini, isPrivate, html, xul, showMessage, siteOf, addCommands, addToTabMenu, onShortcut, shortcutLabel, motionSpeed, readList, onClose, closeQuietly } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  const { pageStarting, principalIn } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/site_spaces.sys.mjs"
  );

  if (!window.gBrowser || isMini || isPrivate) return;

  // Ctrl+Alt+1 to 9; the texts in the menus follow it
  const SHORTCUT = number => `Ctrl+Alt+${number}`;
  const PREF = "dia.spaces";
  const HOME = 0; // the space without a container
  const COLOURS = ["blue", "turquoise", "green", "yellow", "orange", "red", "pink", "purple"];
  const CIS = window.ContextualIdentityService ?? ChromeUtils.importESModule(
    "moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs"
  ).ContextualIdentityService;
  const system = Services.scriptSecurityManager.getSystemPrincipal();

  // Containers must be on for spaces to work
  for (const pref of ["privacy.userContext.enabled", "privacy.userContext.ui.enabled"]) {
    if (!Services.prefs.getBoolPref(pref, false)) Services.prefs.setBoolPref(pref, true);
  }

  // ---------- The list of spaces ----------
  // Saved as [{id: 0, name, color}, {id: <container id>}, ...]; a container's name and
  // colour come from the container itself (so they match Firefox's container settings).

  function readSpaces() {
    const spaces = [];
    for (const entry of readList(PREF)) {
      if (entry.id == HOME) {
        spaces.push({ id: HOME, name: entry.name || "Home", color: entry.color || "toolbar" });
        continue;
      }
      const identity = CIS.getPublicIdentityFromId(entry.id);
      if (!identity) continue; // its container was deleted elsewhere
      spaces.push({
        id: entry.id,
        name: identity.name || CIS.getUserContextLabel(entry.id) || "Space",
        color: identity.color,
      });
    }
    if (!spaces.some(s => s.id == HOME)) spaces.unshift({ id: HOME, name: "Home", color: "toolbar" });
    return spaces;
  }

  function saveSpaces(spaces) {
    const out = spaces.map(s => (s.id == HOME ? { id: HOME, name: s.name, color: s.color } : { id: s.id }));
    Services.prefs.setStringPref(PREF, JSON.stringify(out));
  }

  let spaces = readSpaces();
  let active = HOME;

  const spaceById = id => spaces.find(s => s.id == id);
  // Which space a tab is in: its container's space, or Home for any other container.
  // null: a pinned tab that shows in every space.
  // A split's two tabs belong together, to the space of its first tab, so both stay
  // showing and moving between its sides doesn't jump between spaces
  const ownSpace = tab => (spaceById(tab.userContextId) ? tab.userContextId : HOME);
  const spaceOf = tab => (isEverywhere(tab) ? null : ownSpace(tab.splitview?.tabs?.[0] ?? tab));
  // In a container that isn't a space (opened before the menus were limited to spaces,
  // or by an extension): it shows in Home, but with separate logins
  const isStray = tab => !!tab.userContextId && !spaceById(tab.userContextId);

  // ---------- Pinned tabs ----------
  // Firefox can't hide a pinned tab, and counts them to know where the others start. So
  // when you leave a space its pinned tabs are really unpinned and hidden, marked "away",
  // and pinned again when you come back. The mark is saved with the tab, so it survives a
  // restart; [dia-pin] on the tab is a copy of it for the styles and the other scripts.

  const pinMark = tab => SessionStore.getCustomTabValue(tab, "dia-pin"); // "", "away" or "everywhere"
  const isEverywhere = tab => tab.pinned && pinMark(tab) == "everywhere";
  function markPin(tab, mark) {
    if (mark) SessionStore.setCustomTabValue(tab, "dia-pin", mark);
    else SessionStore.deleteCustomTabValue(tab, "dia-pin");
  }

  let movingPins = false; // pinning and unpinning below isn't you doing it
  function movePins(id) {
    movingPins = true;
    gBrowser.tabContainer.setAttribute("dia-moving-pins", ""); // no springs (tabs_pins.uc.js)
    try {
      const tabs = gBrowser.tabs.filter(t => !t.closing);
      // Back to front: Firefox puts an unpinned tab before all the others
      for (const tab of tabs.toReversed()) {
        const using = tab.selected || tab.linkedBrowser?._sharingState?.webRTC?.sharing; // can't be hidden
        if (!tab.pinned || isEverywhere(tab) || spaceOf(tab) == id || using) continue;
        markPin(tab, "away");
        gBrowser.unpinTab(tab);
      }
      for (const tab of tabs) {
        if (pinMark(tab) != "away" || tab.pinned || spaceOf(tab) != id) continue;
        markPin(tab, "");
        gBrowser.pinTab(tab);
      }
      for (const tab of tabs) {
        const mark = pinMark(tab);
        if (mark) tab.setAttribute("dia-pin", mark);
        else tab.removeAttribute("dia-pin");
      }
    } finally {
      movingPins = false;
      gBrowser.tabContainer.removeAttribute("dia-moving-pins");
    }
  }

  // ---------- Showing one space ----------

  function remember() {
    try {
      SessionStore.setCustomWindowValue(window, "dia-space", String(active));
    } catch (e) {}
  }

  function showOnly(id) {
    movePins(id);
    for (const tab of gBrowser.tabs) {
      if (tab.pinned || tab.closing) continue;
      if (spaceOf(tab) == id) {
        if (tab.hidden) gBrowser.showTab(tab);
      } else if (!tab.hidden && !tab.selected) {
        gBrowser.hideTab(tab, "dia-spaces");
      }
    }
  }

  function newTabIn(id) {
    return exactTab(BROWSER_NEW_TAB_URL, {
      userContextId: id,
      triggeringPrincipal: system,
      skipAnimation: true,
    });
  }

  let userSwitched = false;

  function switchTo(id, { force = false, user = false } = {}) {
    if (user) userSwitched = true;
    if (!spaceById(id)) id = HOME;
    if (id == active && !force) return;
    const direction = spaces.findIndex(s => s.id == id) > spaces.findIndex(s => s.id == active) ? "next" : "previous";
    active = id;
    switchDirection = direction;
    remember();

    // Land on the tab you used last in that space (or a new tab if it has none)
    let target = gBrowser.selectedTab;
    if (spaceOf(target) != id) {
      const own = gBrowser.tabs.filter(t => !t.closing && spaceOf(t) == id);
      target = own.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || newTabIn(id);
      if (target.hidden) gBrowser.showTab(target);
      gBrowser.selectedTab = target;
    }
    showOnly(id);
    render();
    // a short slide of the tabs, in the direction you moved
    const strip = document.getElementById("tabbrowser-tabs");
    strip.removeAttribute("dia-space-slide");
    void strip.offsetWidth;
    strip.setAttribute("dia-space-slide", direction);
    // off again when it's done, or tabs opened later would slide in too
    clearTimeout(slideTimer);
    slideTimer = setTimeout(() => strip.removeAttribute("dia-space-slide"), 280 * motionSpeed() + 60);
  }

  // ---------- New tabs open in the space you're in ----------
  // While you're in a space other than Home, every new tab without a container of its
  // own goes into the space's container: +, Ctrl+T, the command bar (which opens its
  // tab later, when you press Enter, and often asks for no container), tabs opened
  // from a pinned tab, and other scripts' tabs. Tabs being restored (session restore,
  // undo close) keep their own container, and Spaces' own moves (exactTab) keep the
  // container they ask for, Home included.
  let exact = false;
  let chosen = false; // a space was just picked from a menu (see "Firefox's container menus")
  const exactTab = (uri, params) => {
    exact = true;
    try {
      const tab = gBrowser.addTab(uri, params);
      placed.set(tab, siteOf(uri));
      return tab;
    } finally {
      exact = false;
    }
  };
  const addTab = gBrowser.addTab;
  gBrowser.addTab = function (uri, params = {}) {
    if (chosen) {
      const tab = addTab.call(this, uri, params);
      placed.set(tab, siteOf(uri));
      setTimeout(() => {
        if (tab.isConnected && !tab.closing) gBrowser.selectedTab = tab; // and so to its space
      }, 0);
      return tab;
    }
    if (!exact && !params?.skipLoad && !params?.createLazyBrowser) {
      const wanted = params?.openWindowInfo ? null : spaceOfSite(uri);
      if (wanted != null) {
        params = { ...params, userContextId: wanted, triggeringPrincipal: principalIn(wanted, params?.triggeringPrincipal) };
      } else if (active != HOME && !params?.userContextId && !params?.openWindowInfo) {
        params = { ...params, userContextId: active, triggeringPrincipal: principalIn(active, params?.triggeringPrincipal) };
      }
    }
    return addTab.call(this, uri, params);
  };

  // ---------- Closing the last tab of a space ----------
  // Firefox only counts the tabs you can see, so it would close the window, with the tabs of
  // all the other spaces in it.

  const EMPTY_PAGE = /^about:(blank|newtab|home|privatebrowsing)$/;
  const isEmpty = tab => EMPTY_PAGE.test(tab.linkedBrowser?.currentURI?.spec ?? "") && !tab.linkedBrowser?.canGoBack;

  // Closing these leaves nothing to see here, and there are tabs in other spaces
  function wouldEmptySpace(closing) {
    const left = gBrowser.tabs.filter(tab => !tab.closing && !closing.includes(tab));
    return left.length > 0 && left.every(tab => tab.hidden);
  }

  let inRemoveTabs = 0;

  // The options for closing them: Firefox then opens a new tab instead of closing the window
  function closingOptions(tabs, options = {}) {
    if (options.closeWindowWithLastTab !== undefined || !wouldEmptySpace(tabs)) return options;
    // Only an empty tab is left: go to the space you used before
    if (!inRemoveTabs && tabs.length == 1 && isEmpty(tabs[0])) {
      const [last] = gBrowser.tabs
        .filter(tab => tab.hidden && !tab.closing)
        .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
      switchTo(spaceOf(last) ?? HOME);
      return options;
    }
    return { ...options, closeWindowWithLastTab: false };
  }

  const { removeTab, removeTabs, replaceTabWithWindow, swapBrowsersAndCloseOther } = gBrowser;
  gBrowser.removeTab = function (tab, options) {
    return removeTab.call(this, tab, tab?.closing ? options : closingOptions([tab], options));
  };
  gBrowser.removeTabs = function (tabs, options) {
    const opts = closingOptions(tabs, options);
    inRemoveTabs++;
    try {
      return removeTabs.call(this, tabs, opts);
    } finally {
      inRemoveTabs--;
    }
  };

  // Its last tab moves to another window: the same, a new tab first
  function leaveATab(moving) {
    if (wouldEmptySpace(moving)) newTabIn(active);
  }
  gBrowser.replaceTabWithWindow = function (tab, ...options) {
    leaveATab(tab.splitview?.tabs ?? tab.tabs ?? [tab]); // (tab.tabs: a tab group)
    return replaceTabWithWindow.call(this, tab, ...options);
  };
  gBrowser.swapBrowsersAndCloseOther = function (ourTab, otherTab) {
    otherTab.documentGlobal.diaSpaces?.leaveATab([otherTab]);
    return swapBrowsersAndCloseOther.call(this, ourTab, otherTab);
  };

  // ---------- For the other scripts ----------
  window.diaSpaces = {
    get active() {
      return active;
    },
    /** Your spaces, in order: [{ id, name, color }, ...] */
    get list() {
      return spaces;
    },
    leaveATab,
    /** The id of the space a tab is in. */
    idOf: tab => ownSpace(tab.splitview?.tabs?.[0] ?? tab),
    /** Opens an address in a space and goes there. false when that space is gone. */
    open(address, id) {
      if (!spaceById(id)) return false;
      gBrowser.selectedTab = exactTab(address, { userContextId: id, triggeringPrincipal: system });
      return true;
    },
    /** Closes this window's tabs in a space that's about to be deleted. */
    close(id) {
      if (active == id) switchTo(HOME);
      for (const tab of gBrowser.tabs.filter(t => t.userContextId == id)) closeQuietly(tab, { animate: false });
    },
  };

  // ---------- Sites that always open in one space ----------
  // Two ways in: a new tab whose address is known goes there straight away (in addTab,
  // above), and a page that starts loading in a tab of another space is stopped and opened
  // in its own (watcher, below). Left alone:
  //   - a tab you put somewhere yourself ("Move to space", "Open link in space")
  //   - a tab already on that site: reloading, or the tabs that were open before
  //   - redirects, forms and pop-ups, or signing in through another site would break

  const SITES_PREF = "dia.spaces.sites"; // [{ site: "github.com", id: <space> }, ...]
  const placed = new WeakMap(); // tab -> the site you put there yourself

  const readSites = () => (isPrivate ? [] : readList(SITES_PREF).filter(entry => spaceById(entry.id)));
  let sites = readSites();
  const spaceOfSite = address => {
    const site = sites.length ? siteOf(address) : "";
    return site ? (sites.find(entry => entry.site == site)?.id ?? null) : null;
  };
  /** id: the space, or null for no space of its own */
  function setSite(site, id) {
    const others = readList(SITES_PREF).filter(entry => entry.site != site);
    if (id != null) others.push({ site, id });
    Services.prefs.setStringPref(SITES_PREF, JSON.stringify(others)); // tells every window
  }

  function onRequest(channel) {
    const wanted = spaceOfSite(channel.URI);
    if (wanted == null) return;
    const page = pageStarting(channel, window); // (lib/site_spaces.sys.mjs)
    if (!page || page.tab.splitview || page.tab.userContextId == wanted) return;
    const site = siteOf(page.uri);
    if (placed.get(page.tab) == site || siteOf(page.browser.currentURI) == site) return;

    channel.cancel(Cr.NS_BINDING_ABORTED);
    const options = page.optionsFor(wanted);
    setTimeout(() => openInItsSpace(page.tab, page.uri.spec, options), 0);
  }

  function openInItsSpace(from, address, options) {
    const moved = exactTab(address, options);
    const showing = from.isConnected && from.selected;
    if (showing) gBrowser.selectedTab = moved; // and so to its space
    else showMessage(`Opened in ${spaceById(options.userContextId)?.name}`);
    if (!from.isConnected || from.closing) return;
    // The tab it started in: closed if it was only opened for this, else back to its page
    const browser = from.linkedBrowser;
    if (isEmpty(from) && !from.pinned) closeQuietly(from, { animate: false });
    else browser.userTypedValue = null;
  }

  const watcher = {
    observe(channel) {
      try {
        if (channel instanceof Ci.nsIChannel) onRequest(channel);
      } catch (e) {
        console.error("[Spaces] couldn't check a page's space:", e);
      }
    },
  };
  let watching = false;
  function watchSites() {
    sites = readSites();
    if (watching == sites.length > 0) return;
    watching = !watching;
    if (watching) Services.obs.addObserver(watcher, "http-on-modify-request");
    else Services.obs.removeObserver(watcher, "http-on-modify-request");
  }
  watchSites();

  // ---------- Firefox's container menus ----------
  // Right-click a link or bookmark, the + button's menu, File > New ...: Firefox lists
  // every container there, also ones that aren't spaces, whose tabs then sat in Home
  // with logins of their own. Only spaces are offered now, and "no container" is Home.
  // (The tab menu's own version is hidden in styles/tabs/spaces.css: "Move to space" does that.)

  function onlySpaces(items) {
    for (const item of items) {
      const space = spaceById(Number(item.getAttribute("data-usercontextid")));
      if (!space) {
        item.remove();
        continue;
      }
      item.setAttribute("dia-space-item", "true");
      if (space.id == HOME) {
        item.removeAttribute("data-l10n-id");
        if (item.localName == "panel-item") item.textContent = space.name;
        else item.setAttribute("label", space.name);
      }
    }
  }

  const createMenu = window.createUserContextMenu;
  if (typeof createMenu == "function") {
    window.createUserContextMenu = function (event, options = {}) {
      const result = createMenu.call(this, event, {
        ...options,
        // lists without a "current" container leave Home out
        showDefaultTab: options.showDefaultTab || !("excludeUserContextId" in options),
        showAddContainer: false, // new ones are made with the + next to the dots
        showManageContainers: false,
      });
      const target = options.target || event.target;
      onlySpaces([...target.querySelectorAll("[data-usercontextid]")]);
      for (const line of target.querySelectorAll("menuseparator, hr")) line.remove();
      return result;
    };
  }

  // The same list in the "all tabs" panel
  document.addEventListener("ViewShowing", event => {
    if (event.target.id == "allTabsMenu-containerTabsView") {
      onlySpaces([...event.target.querySelectorAll("[data-usercontextid]")]);
    }
  });

  // Picking one: open exactly there, Home included, and go to it
  window.addEventListener("command", event => {
    // (some of these menus go through a <command>, with the item in sourceEvent)
    const item = [event.target, event.sourceEvent?.target].find(el => el?.closest?.("[dia-space-item]"));
    if (!item) return;
    chosen = true;
    setTimeout(() => (chosen = false), 0);
  }, true);

  for (const [popupId, label] of [
    ["context-openlinkinusercontext-popup", "Open link in space"],
    ["placesContext_open_newcontainertab_popup", "Open in space"],
    ["menu_newUserContextPopup", "New tab in space"],
  ]) {
    const popupMenu = document.getElementById(popupId)?.closest("menu");
    if (!popupMenu) continue;
    popupMenu.removeAttribute("data-l10n-id");
    popupMenu.removeAttribute("accesskey");
    popupMenu.setAttribute("label", label);
  }

  // ---------- Keeping tabs in their space ----------

  // A tab from another space was selected (command bar search, a link, undo close):
  // go to its space
  gBrowser.tabContainer.addEventListener("TabSelect", event => {
    const id = spaceOf(event.target);
    if (id != null && id != active) switchTo(id);
  });

  // A tab opened in the background in another space: hide it
  gBrowser.tabContainer.addEventListener("TabOpen", event => {
    const tab = event.target;
    setTimeout(() => {
      if (tab.isConnected && !tab.closing && !tab.selected && !tab.pinned && spaceOf(tab) != active) {
        gBrowser.hideTab(tab, "dia-spaces");
      }
    }, 0);
  });

  gBrowser.tabContainer.addEventListener("TabUnpinned", event => {
    const tab = event.target;
    if (movingPins) return;
    // Unpinned by you: an ordinary tab of its space again
    markPin(tab, "");
    tab.removeAttribute("dia-pin");
    if (spaceOf(tab) == active) return;
    if (tab.selected) switchTo(spaceOf(tab));
    else gBrowser.hideTab(tab, "dia-spaces");
  });

  // ---------- The dots ----------

  const title = html("div", "dia-spaces-title"); // the space's name
  const dots = html("div", "dia-spaces-dots");
  const addButton = html("button", { class: "dia-space-add", title: "New space" });
  const bar = xul(
    "toolbaritem",
    { id: "dia-spaces", overflows: "false", align: "center" }, // (never moved into the » menu)
    title,
    dots,
    addButton
  );

  // Where it sits, from dia.spaces.place:
  //   "left"     (default) at the far left of the tab bar; the tab counter then goes
  //              beside the window buttons (styles/tabs/)
  //   "toolbar"  right of the address bar, after the media player. A split view hides
  //              that row, so during one it goes beside the window buttons
  //   "right"    beside the window buttons
  const root = document.documentElement;
  function place() {
    let where = Services.prefs.getStringPref("dia.spaces.place", "left");
    const tabStrip = document.getElementById("TabsToolbar-customization-target");
    const urlbarContainer = document.getElementById("urlbar-container");
    if (!["toolbar", "right"].includes(where)) where = "left";
    root.setAttribute("dia-spaces-place", where);
    if (where == "left" && tabStrip) {
      if (tabStrip.previousElementSibling != bar) tabStrip.before(bar);
    } else if (where == "toolbar" && urlbarContainer && !root.hasAttribute("dia-split")) {
      const media = document.getElementById("dia-media");
      (media && media == urlbarContainer.nextElementSibling ? media : urlbarContainer).after(bar);
    } else {
      const buttonbox = document.querySelector("#TabsToolbar .titlebar-buttonbox-container");
      if (buttonbox) buttonbox.before(bar);
      else document.getElementById("TabsToolbar")?.append(bar);
    }
  }
  place();
  const splitObserver = new MutationObserver(place);
  splitObserver.observe(root, { attributes: true, attributeFilter: ["dia-split"] });

  // The dots are only rebuilt when the list of spaces changes; switching just moves
  // the [active] attribute, so the pills can animate between spaces.
  function dotFor(space) {
    let dot = dots.querySelector(`.dia-space[data-id="${space.id}"]`);
    if (!dot) {
      dot = html("button", { class: "dia-space", "data-id": space.id }, html("span", "dia-space-pill"));
    }
    return dot;
  }

  function render() {
    const wanted = spaces.map((space, i) => {
      const dot = dotFor(space);
      dot.dataset.color = space.color;
      const count = gBrowser.tabs.filter(t => !t.closing && spaceOf(t) == space.id).length;
      dot.setAttribute(
        "title",
        `${space.name}${i < 9 ? `  (${shortcutLabel(SHORTCUT(i + 1))})` : ""}\n${count} tab${count == 1 ? "" : "s"} · right-click for options`
      );
      return dot;
    });
    // add / remove / reorder only when the list changed
    if (wanted.length != dots.children.length || wanted.some((dot, i) => dots.children[i] !== dot)) {
      dots.replaceChildren(...wanted);
    }
    for (const dot of wanted) dot.toggleAttribute("active", Number(dot.dataset.id) == active);
    const space = spaceById(active);
    showName(space?.name ?? "", switchDirection);
    switchDirection = null;
    root.setAttribute("dia-space", active);
    root.setAttribute("dia-space-color", space?.color || "toolbar");
  }

  // ---------- The space's name, left of the dots ----------
  // On a switch the old name slides out and the new one slides in (up for a space to
  // the right, down for one to the left), while the box resizes to the new name.
  let slideTimer = null;
  let switchDirection = null; // set by switchTo for the next render
  let shownName = null;

  function showName(name, direction) {
    if (name === shownName) return;
    const first = shownName == null;
    shownName = name;
    for (const old of title.querySelectorAll(".dia-spaces-name:not([leaving])")) {
      old.setAttribute("leaving", direction || "next");
      setTimeout(() => old.remove(), 240 * motionSpeed());
    }
    const text = html("span", "dia-spaces-name", name);
    if (!first) text.setAttribute("entering", direction || "next");
    title.append(text);
    fitName();
  }
  function fitName() {
    const text = title.querySelector(".dia-spaces-name:not([leaving])");
    if (!text) return;
    const width = Math.ceil(text.getBoundingClientRect().width);
    title.style.width = width ? `${width}px` : "";
  }
  const narrow = window.matchMedia("(max-width: 720px)");
  narrow.addEventListener("change", fitName);
  // (the first measurement can come before the fonts have loaded)
  document.fonts?.ready.then(fitName);

  dots.addEventListener("click", event => {
    const dot = event.target.closest(".dia-space");
    if (dot) switchTo(Number(dot.dataset.id), { user: true });
  });

  // Scroll over the dots to move between spaces, the same way round as scrolling over the
  // address bar (toolbar_scroll_tabs.uc.js): up goes right to the next one, down goes left,
  // and past the last one it starts again at the first.
  const SCROLL_STEP = 60; // how far on a touchpad counts as a scroll (pixels)
  const SCROLL_GAP_MS = 250; // between two spaces with a mouse wheel, so you can see each one
  let scrolled = 0;
  let swiped = false; // a touchpad swipe moves one space, however long it goes on
  let lastSwitch = 0;
  let scrollEnd = 0;
  bar.addEventListener("wheel", event => {
    const delta = event.deltaY || event.deltaX;
    if (!delta || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    clearTimeout(scrollEnd);
    scrollEnd = setTimeout(() => {
      scrolled = 0;
      swiped = false;
    }, 200);

    if (event.deltaMode == WheelEvent.DOM_DELTA_PIXEL) {
      if (swiped) return;
      scrolled = scrolled * delta < 0 ? delta : scrolled + delta; // turned round: start again
      if (Math.abs(scrolled) < SCROLL_STEP) return;
      swiped = true;
    } else if (performance.now() - lastSwitch < SCROLL_GAP_MS) {
      return;
    }
    lastSwitch = performance.now();
    const step = delta < 0 ? 1 : -1;
    const i = spaces.findIndex(s => s.id == active);
    switchTo(spaces[(i + step + spaces.length) % spaces.length].id, { user: true });
  });

  for (let number = 1; number <= 9; number++) {
    onShortcut(SHORTCUT(number), () => {
      const space = spaces[number - 1];
      if (!space) return false;
      switchTo(space.id, { user: true });
      return true;
    });
  }

  // ---------- Adding, renaming, recolouring, deleting ----------

  function ask(title, text, value) {
    const result = { value };
    return Services.prompt.prompt(window, title, text, result, null, {}) ? result.value.trim() : null;
  }

  addButton.addEventListener("click", () => {
    const name = ask("New space", "Name for the new space:", `Space ${spaces.length + 1}`);
    if (!name) return;
    const used = new Set(spaces.map(s => s.color));
    const color = COLOURS.find(c => !used.has(c)) || COLOURS[spaces.length % COLOURS.length];
    const identity = CIS.create(name, "circle", color);
    spaces.push({ id: identity.userContextId, name, color });
    saveSpaces(spaces);
    switchTo(identity.userContextId, { user: true });
  });

  const menu = xul("menupopup", { id: "dia-spaces-menu" });
  document.getElementById("mainPopupSet").append(menu);
  let menuSpace = null;

  function menuItem(label, onCommand, parent = menu) {
    const item = xul("menuitem", onCommand ? { label, oncommand: onCommand } : { label });
    parent.append(item);
    return item;
  }

  function updateSpace(space, changes) {
    if (!space) return;
    const target = spaces.find(s => s.id == space.id);
    if (!target) return;
    Object.assign(target, changes);
    if (target.id != HOME) CIS.update(target.id, target.name, "circle", target.color);
    saveSpaces(spaces); // tells the other windows
  }

  menuItem("Rename…", () => {
    const name = ask("Rename space", "New name:", menuSpace.name);
    if (name) updateSpace(menuSpace, { name });
  });

  const colourPopup = xul("menupopup");
  menu.append(xul("menu", { label: "Colour" }, colourPopup));
  for (const color of [...COLOURS, "toolbar"]) {
    const item = menuItem(color == "toolbar" ? "Grey" : color[0].toUpperCase() + color.slice(1), () => {
      updateSpace(menuSpace, { color });
    }, colourPopup);
    item.setAttribute("type", "radio");
    item.dataset.color = color;
    item.classList.add("dia-space-colour");
  }

  const sitesPopup = xul("menupopup", {
    onpopupshowing() {
      const own = sites.filter(entry => entry.id == menuSpace?.id);
      sitesPopup.replaceChildren();
      for (const { site } of own) {
        // unticking it takes it off the list
        menuItem(site, () => setSite(site, null), sitesPopup).setAttribute("type", "checkbox");
        sitesPopup.lastChild.setAttribute("checked", "true");
      }
      if (!own.length) menuItem("None yet: right-click a tab to add its site", null, sitesPopup).disabled = true;
    },
  });
  menu.append(xul("menu", { id: "dia-space-sites", label: "Sites that open here" }, sitesPopup));

  menu.append(xul("menuseparator"));
  const deleteItem = menuItem("Delete space…", () => {
    const space = menuSpace;
    if (!space || space.id == HOME) return;
    // Its tabs in every window
    const windows = [...Services.wm.getEnumerator("navigator:browser")].filter(win => win.gBrowser);
    const tabs = windows.flatMap(win => win.gBrowser.tabs.filter(t => t.userContextId == space.id));
    const others = new Set(tabs.map(tab => tab.documentGlobal)).size > 1 ? " (in all your windows)" : "";
    const ok = Services.prompt.confirm(
      window,
      "Delete space",
      `Delete "${space.name}"?\n\nIts ${tabs.length} tab${tabs.length == 1 ? "" : "s"}${others} will close, and the logins and cookies kept in this space are deleted.`
    );
    if (!ok) return;
    for (const win of windows) {
      if (win.closed || !win.gBrowser) continue;
      if (win.diaSpaces) win.diaSpaces.close(space.id);
      // (Little Firefox has no spaces)
      else {
        for (const tab of win.gBrowser.tabs.filter(t => t.userContextId == space.id)) {
          win.gBrowser.removeTab(tab);
        }
      }
    }
    // A page asked "Leave this site?" and you stayed: keep the space
    const survived = windows.some(win =>
      !win.closed && win.gBrowser?.tabs.some(t => t.isConnected && !t.closing && t.userContextId == space.id)
    );
    if (survived) return;
    if (active == space.id) switchTo(HOME);
    for (const entry of sites.filter(s => s.id == space.id)) setSite(entry.site, null);
    spaces = spaces.filter(s => s.id !== space.id);
    saveSpaces(spaces);
    CIS.remove(space.id);
  });

  menu.addEventListener("popupshowing", event => {
    if (event.target != menu) return;
    deleteItem.disabled = menuSpace?.id == HOME;
    deleteItem.setAttribute("label", menuSpace?.id == HOME ? "Home can't be deleted" : "Delete space…");
    for (const item of colourPopup.children) item.toggleAttribute("checked", item.dataset.color == menuSpace?.color);
  });

  dots.addEventListener("contextmenu", event => {
    const dot = event.target.closest(".dia-space");
    if (!dot) return;
    event.preventDefault();
    menuSpace = spaceById(Number(dot.dataset.id));
    menu.openPopupAtScreen(event.screenX, event.screenY, true, event);
  });

  // ---------- Commands for the command bar (commandbar_commands.uc.js) ----------
  // Every other space by name, and "new space"

  addCommands(() => {
    const commands = spaces.map((space, i) => ({
      id: `space-${space.id}`,
      title: space.name,
      words: [space.name, `${space.name} space`, `go to ${space.name}`],
      hint: "Go to this space",
      shortcut: i < 9 ? shortcutLabel(SHORTCUT(i + 1)) : "",
      icon: "chrome://browser/skin/fxa/circle.svg",
      color: space.color,
      run: () => switchTo(space.id, { user: true }),
    })).filter(command => command.id != `space-${active}`);
    commands.push({ id: "new-space", title: "New space", words: ["new space", "add space"], hint: "Add a space with its own tabs and logins", icon: "chrome://global/skin/icons/plus.svg", run: () => addButton.click() });
    return commands;
  });

  // ---------- Tab menu: Move to space ----------
  // A tab can't change container, so it's really a new tab: with the same back and forward
  // history, and in a tab group of the same name.

  // The tab's history, without what belongs to the logins of its old space. null when its
  // page can't be opened from its address alone.
  function historyOf(tab) {
    try {
      const { entries, index } = JSON.parse(SessionStore.getTabState(tab));
      const canOpen = entry => /^(https?|file|about):/.test(entry.url);
      const current = entries[index - 1];
      if (!current || !canOpen(current)) return null;
      const kept = entries.filter(canOpen);
      return {
        entries: kept.map(({ url, title, originalURI, scroll }) => ({
          url, title, originalURI, scroll,
          triggeringPrincipal_base64: E10SUtils.SERIALIZED_SYSTEMPRINCIPAL,
        })),
        index: kept.indexOf(current) + 1,
      };
    } catch (e) {
      console.error("[Spaces] couldn't read a tab's history:", e);
      return null;
    }
  }

  function copyInSpace(tab, id) {
    const options = {
      userContextId: id,
      triggeringPrincipal: system,
      ...(tab.pinned ? {} : { tabIndex: tab.index + 1 }),
      skipAnimation: true,
    };
    const address = tab.linkedBrowser.currentURI.spec;
    const history = historyOf(tab);
    if (!history) return exactTab(address, options);
    const copy = exactTab("about:blank", { ...options, skipLoad: true });
    placed.set(copy, siteOf(address));
    SessionStore.setTabState(copy, { ...history, userContextId: id });
    return copy;
  }

  // Puts a moved tab in the group of that name in its new space, or makes one
  function joinGroup(tab, group, id) {
    if (!group || tab.pinned) return;
    const same = gBrowser.tabGroups.find(
      other => other != group && other.label == group.label && other.color == group.color && other.tabs.some(t => spaceOf(t) == id)
    );
    if (same) same.addTabs([tab]);
    else gBrowser.addTabGroup([tab], { label: group.label, color: group.color, insertBefore: tab });
  }

  function moveTabs(tabs, id) {
    let last = null;
    movingPins = true;
    gBrowser.tabContainer.setAttribute("dia-moving-pins", "");
    try {
      for (const tab of tabs) {
        if (isEverywhere(tab) || (spaceOf(tab) == id && !isStray(tab))) continue;
        const { group } = tab;
        const moved = copyInSpace(tab, id);
        if (tab.pinned) gBrowser.pinTab(moved);
        if (moved.group && moved.group == group) gBrowser.ungroupTab(moved);
        joinGroup(moved, group, id);
        closeQuietly(tab, { animate: false });
        last = moved;
      }
    } finally {
      movingPins = false;
      gBrowser.tabContainer.removeAttribute("dia-moving-pins");
    }
    if (last) {
      switchTo(id, { user: true });
      gBrowser.selectedTab = last;
    }
  }

  const tabMenu = document.getElementById("tabContextMenu");
  if (tabMenu) {
    const movePopup = xul("menupopup");
    const moveMenu = xul("menu", { id: "dia-move-to-space", label: "Move to space" }, movePopup);
    const everywhereItem = menuItem("Show in every space", () => {
      markPin(menuTab, isEverywhere(menuTab) ? "" : "everywhere");
      // no longer everywhere, and it's from another space: there it goes
      if (menuTab.selected && !isEverywhere(menuTab) && spaceOf(menuTab) != active) switchTo(spaceOf(menuTab));
      else showOnly(active);
      render();
    });
    everywhereItem.id = "dia-pin-everywhere";
    everywhereItem.setAttribute("type", "checkbox");

    let menuSite = "";
    const siteItem = menuItem("", () => {
      const space = ownSpace(menuTab);
      setSite(menuSite, spaceOfSite(menuTab.linkedBrowser.currentURI) == space ? null : space);
    });
    siteItem.id = "dia-site-space";
    siteItem.setAttribute("type", "checkbox");

    addToTabMenu(moveMenu, everywhereItem, siteItem);

    let menuTab = null;
    tabMenu.addEventListener("popupshowing", event => {
      if (event.target != tabMenu) return;
      menuTab = TabContextMenu.contextTab;

      everywhereItem.hidden = !menuTab?.pinned || spaces.length < 2;
      everywhereItem.toggleAttribute("checked", !everywhereItem.hidden && isEverywhere(menuTab));

      menuSite = menuTab && !isPrivate ? siteOf(menuTab.linkedBrowser.currentURI) : "";
      siteItem.hidden = !menuSite || spaces.length < 2 || isStray(menuTab);
      if (!siteItem.hidden) {
        const space = spaceById(ownSpace(menuTab));
        siteItem.setAttribute("label", `Always open ${menuSite} in ${space.name}`);
        siteItem.toggleAttribute("checked", spaceOfSite(menuTab.linkedBrowser.currentURI) == space.id);
      }

      moveMenu.hidden = !menuTab || isEverywhere(menuTab) || (spaces.length < 2 && !isStray(menuTab));
      if (moveMenu.hidden) return;
      const here = spaceOf(menuTab);
      movePopup.replaceChildren();
      for (const space of spaces) {
        if (space.id == here && !isStray(menuTab)) continue;
        const item = menuItem(space.name, () => {
          moveTabs(menuTab.multiselected ? gBrowser.selectedTabs : [menuTab], space.id);
        }, movePopup);
        item.classList.add("dia-space-colour");
        item.dataset.color = space.color;
      }
    });
  }

  // ---------- Changes from other windows / container settings ----------

  function refresh() {
    spaces = readSpaces();
    watchSites();
    place();
    fitName();
    if (!spaceById(active)) switchTo(HOME, { force: true });
    else {
      showOnly(active);
      render();
    }
  }
  const observer = { observe: refresh };
  Services.prefs.addObserver(PREF, observer); // also hears about dia.spaces.sites & dia.spaces.place
  const topics = ["contextual-identity-updated", "contextual-identity-deleted"];
  for (const topic of topics) Services.obs.addObserver(observer, topic);
  onClose(() => {
    Services.prefs.removeObserver(PREF, observer);
    for (const topic of topics) Services.obs.removeObserver(observer, topic);
    if (watching) Services.obs.removeObserver(watcher, "http-on-modify-request");
    splitObserver.disconnect();
    narrow.removeEventListener("change", fitName);
    clearTimeout(slideTimer);
  });

  // Tab counts in the tooltips
  for (const type of ["TabOpen", "TabClose"]) {
    gBrowser.tabContainer.addEventListener(type, () => setTimeout(render, 0));
  }

  // ---------- Start ----------
  // Once the window's tabs are restored: back to the space it was in (or the space of
  // the tab that's showing).
  render();
  const start = () => {
    if (!userSwitched) {
      let saved = null;
      try {
        saved = SessionStore.getCustomWindowValue(window, "dia-space");
      } catch (e) {}
      const selected = spaceOf(gBrowser.selectedTab);
      active = selected ?? (saved !== "" && saved != null && spaceById(Number(saved)) ? Number(saved) : HOME);
      remember();
    }
    showOnly(active);
    render();
  };
  (window.SessionStore?.promiseAllWindowsRestored ?? Promise.resolve()).then(() => setTimeout(start, 0));
})();
