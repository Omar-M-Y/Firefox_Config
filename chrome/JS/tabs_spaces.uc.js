// ==UserScript==
// @name           Spaces
// @description    Arc-style spaces built on Firefox's own containers. Coloured dots
//                 at the left of the tab bar, one per space; the window shows only the
//                 tabs of the space you're in. Each space (except Home) is a permanent
//                 container, so it also keeps its own logins and cookies.
//                 - Click a dot (or Ctrl+Alt+1-9, or scroll over the dots) to switch.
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
//                 The list is kept in the "dia.spaces" setting; which space each window is
//                 in survives restarts. Styles: styles/tabs/spaces.css.
// ==/UserScript==

(function () {
  const { isMini, isPrivate, html, xul, showMessage, siteOf, addCommands, addToTabMenu, onShortcut, shortcutLabel, motionSpeed, readList, onClose, closeQuietly } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  if (!window.gBrowser || isMini) return;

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

  function switchTo(id, { force = false } = {}) {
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
      } else if (active != HOME && !params?.userContextId) {
        params = { ...params, userContextId: active };
      }
    }
    return addTab.call(this, uri, params);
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

  // The page that asked for the load, as the same page in another container
  function principalIn(id, principal) {
    if (!principal?.isContentPrincipal) return principal ?? system;
    return Services.scriptSecurityManager.principalWithOA(principal, { ...principal.originAttributes, userContextId: id });
  }

  function onRequest(channel) {
    const info = channel.loadInfo;
    if (info?.externalContentPolicyType != Ci.nsIContentPolicy.TYPE_DOCUMENT) return;
    const wanted = spaceOfSite(channel.URI);
    if (wanted == null || info.redirectChain.length) return;
    if (channel.QueryInterface(Ci.nsIHttpChannel).requestMethod != "GET") return;
    const browser = info.targetBrowsingContext?.embedderElement;
    if (browser?.ownerDocument != document || browser.browsingContext.opener) return;
    const tab = gBrowser.getTabForBrowser(browser);
    if (!tab || tab.splitview || tab.userContextId == wanted) return;
    const site = siteOf(channel.URI);
    if (placed.get(tab) == site || siteOf(browser.currentURI) == site) return;

    channel.cancel(Cr.NS_BINDING_ABORTED);
    const address = channel.URI.spec;
    const options = {
      userContextId: wanted,
      triggeringPrincipal: principalIn(wanted, info.triggeringPrincipal),
      referrerInfo: channel.referrerInfo,
      skipAnimation: true,
    };
    setTimeout(() => openInItsSpace(tab, address, options), 0);
  }

  function openInItsSpace(from, address, options) {
    const moved = exactTab(address, options);
    const showing = from.isConnected && from.selected;
    if (showing) gBrowser.selectedTab = moved; // and so to its space
    else showMessage(`Opened in ${spaceById(options.userContextId)?.name}`);
    if (!from.isConnected || from.closing) return;
    // The tab it started in: closed if it was only opened for this, else back to its page
    const browser = from.linkedBrowser;
    const empty = /^about:(blank|newtab|home)$/.test(browser.currentURI.spec) && !browser.canGoBack;
    if (empty && !from.pinned) closeQuietly(from, { animate: false });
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
  new MutationObserver(place).observe(root, { attributes: true, attributeFilter: ["dia-split"] });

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
    if (text) title.style.width = `${Math.ceil(text.getBoundingClientRect().width)}px`;
  }
  // (the first measurement can come before the fonts have loaded)
  document.fonts?.ready.then(fitName);

  dots.addEventListener("click", event => {
    const dot = event.target.closest(".dia-space");
    if (dot) switchTo(Number(dot.dataset.id));
  });

  // Scroll over the dots to move between spaces
  let lastWheel = 0;
  bar.addEventListener("wheel", event => {
    event.preventDefault();
    if (performance.now() - lastWheel < 250) return;
    lastWheel = performance.now();
    const step = (event.deltaY || event.deltaX) > 0 ? 1 : -1;
    const i = spaces.findIndex(s => s.id == active);
    switchTo(spaces[(i + step + spaces.length) % spaces.length].id);
  });

  for (let number = 1; number <= 9; number++) {
    onShortcut(SHORTCUT(number), event => {
      const space = spaces[number - 1];
      // AltGr+4 types € on UK keyboards: leave that alone
      const typesEuro = number == 4 && event.getModifierState("AltGraph") && !(event.ctrlKey && event.altKey);
      if (!space || typesEuro) return false;
      switchTo(space.id);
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
    switchTo(identity.userContextId);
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
    Object.assign(space, changes);
    if (space.id != HOME) CIS.update(space.id, space.name, "circle", space.color);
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
    const tabs = gBrowser.tabs.filter(t => t.userContextId == space.id);
    const ok = Services.prompt.confirm(
      window,
      "Delete space",
      `Delete "${space.name}"?\n\nIts ${tabs.length} tab${tabs.length == 1 ? "" : "s"} will close, and the logins and cookies kept in this space are deleted.`
    );
    if (!ok) return;
    if (active == space.id) switchTo(HOME);
    for (const entry of sites.filter(s => s.id == space.id)) setSite(entry.site, null);
    for (const tab of tabs) closeQuietly(tab, { animate: false });
    spaces = spaces.filter(s => s !== space);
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
      run: () => switchTo(space.id),
    })).filter(command => command.id != `space-${active}`);
    commands.push({ id: "new-space", title: "New space", words: ["new space", "add space"], hint: "Add a space with its own tabs and logins", icon: "chrome://global/skin/icons/plus.svg", run: () => addButton.click() });
    return commands;
  });

  // ---------- Tab menu: Move to space ----------

  function moveTabs(tabs, id) {
    let last = null;
    for (const tab of tabs) {
      if (isEverywhere(tab) || (spaceOf(tab) == id && !isStray(tab))) continue;
      const browser = tab.linkedBrowser;
      const moved = exactTab(browser.currentURI.spec, {
        userContextId: id,
        triggeringPrincipal: system,
        ...(tab.pinned ? {} : { index: tab._tPos + 1 }),
        skipAnimation: true,
      });
      if (tab.pinned) gBrowser.pinTab(moved);
      closeQuietly(tab, { animate: false });
      last = moved;
    }
    if (last) {
      switchTo(id);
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
    if (!spaceById(active)) switchTo(HOME, { force: true });
    else {
      showOnly(active);
      render();
    }
  }
  const observer = { observe: refresh };
  Services.prefs.addObserver(PREF, observer); // also hears about dia.spaces.sites
  const topics = ["contextual-identity-updated", "contextual-identity-deleted"];
  for (const topic of topics) Services.obs.addObserver(observer, topic);
  onClose(() => {
    Services.prefs.removeObserver(PREF, observer);
    for (const topic of topics) Services.obs.removeObserver(observer, topic);
    if (watching) Services.obs.removeObserver(watcher, "http-on-modify-request");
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
    let saved = null;
    try {
      saved = SessionStore.getCustomWindowValue(window, "dia-space");
    } catch (e) {}
    const selected = spaceOf(gBrowser.selectedTab);
    active = selected ?? (saved !== "" && saved != null && spaceById(Number(saved)) ? Number(saved) : HOME);
    remember();
    showOnly(active);
    render();
  };
  (window.SessionStore?.promiseAllWindowsRestored ?? Promise.resolve()).then(() => setTimeout(start, 0));
})();
