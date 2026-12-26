// ==UserScript==
// @name           Tab overview
// @description    Ctrl+Alt+O (or "tab overview" in the command bar) shows all your open tabs as
//                 pictures over the page, one part for each space, with tab groups under their
//                 name. Click one to go there, x or a middle click closes it. Type to search;
//                 the arrow keys and Enter work too. Esc, Ctrl+W or a click beside the pictures
//                 closes it.
//                 A tab that's asleep or hasn't loaded yet shows its icon: a picture would wake it.
//                 Its look: styles/page/tab-overview.css
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { html, isMini, onClose, onShortcut, shortcutLabel, addCommands, siteOf, cssTime, cssValue, motionSpeed } =
    ChromeUtils.importESModule("chrome://userscripts/content/lib/helpers.sys.mjs").helpersFor(window);
  if (isMini) return;

  const { PageThumbs } = ChromeUtils.importESModule("resource://gre/modules/PageThumbs.sys.mjs");
  const SHORTCUT = "Ctrl+Alt+O";
  const NO_ICON = "chrome://global/skin/icons/defaultFavicon.svg";
  const root = document.documentElement;
  const pageArea = document.getElementById("tabbrowser-tabbox");

  // While it's open; null when it's closed:
  //   overlay, search, list, nothing   its parts
  //   cards    tab -> its card         shown    the cards you see, in order
  //   chosen   the card the arrow keys are on   here   the tab you're on
  let view = null;

  // ---------- Opening and closing ----------

  function open() {
    if (view || root.hasAttribute("inDOMFullscreen")) return;
    document.getElementById("dia-overview")?.remove(); // still fading out

    const search = html("input", {
      class: "dia-overview-search",
      type: "text",
      placeholder: "Search your tabs",
      "aria-label": "Search your tabs",
      "aria-controls": "dia-overview-list",
      oninput: () => {
        view.chosen = null; // the first one that matches
        render();
        view.list.scrollTop = 0;
      },
    });
    const list = html("div", { class: "dia-overview-list", id: "dia-overview-list", role: "listbox", "aria-label": "Open tabs" });
    const nothing = html("div", { class: "dia-overview-nothing", role: "status" });
    const overlay = html("div", {
      id: "dia-overview",
      role: "dialog",
      "aria-label": "Tab overview",
      onkeydown: onKey,
      onmousedown: event => event.target != search && event.preventDefault(), // the search box keeps the cursor
      onclick: event => !event.target.closest(".dia-overview-card, .dia-overview-search") && close(),
      oncontextmenu: event => event.target != search && event.preventDefault(),
    }, search, nothing, list);

    const onScreen = new IntersectionObserver(takePictures, { root: list, rootMargin: "200px" });
    view = { overlay, search, list, nothing, onScreen, cards: new Map(), shown: [], chosen: null, here: gBrowser.selectedTab };
    root.append(overlay);
    root.setAttribute("dia-overview-open", "true");
    place();
    pageSize.observe(pageArea);
    render();
    choose(view.cards.get(view.here));
    search.focus();
  }

  function close() {
    if (!view) return;
    const { overlay, onScreen } = view;
    const hadCursor = overlay.contains(document.activeElement);
    view = null;
    clearTimeout(renderTimer);
    renderTimer = 0;
    onScreen.disconnect();
    pageSize.disconnect();
    root.removeAttribute("dia-overview-open");
    overlay.setAttribute("closing", "true");
    setTimeout(() => overlay.remove(), cssTime("--dur-micro"));
    if (hadCursor) gBrowser.selectedBrowser.focus();
  }

  const toggle = () => (view ? close() : open());

  // Over the page area: added to the window itself, as the page area doesn't show extra
  // elements put inside it
  function place() {
    if (!view) return;
    const { left, top, width, height } = pageArea.getBoundingClientRect();
    Object.assign(view.overlay.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  }
  const pageSize = new ResizeObserver(place);

  function goTo(tab) {
    close();
    if (tab.isConnected && !tab.closing) gBrowser.selectedTab = tab; // (tabs_spaces goes to its space)
  }

  // ---------- The tabs, in the order they're shown ----------

  const spaces = () => window.diaSpaces?.list ?? [{ id: 0, name: "", color: "toolbar" }];
  const spaceIdOf = tab => window.diaSpaces?.idOf(tab) ?? 0;

  /** [{ space, loose: [tabs], groups: Map(tab group -> [tabs]) }], without empty spaces */
  function sortTabs() {
    const parts = spaces().map(space => ({ space, loose: [], groups: new Map() }));
    for (const tab of gBrowser.tabs) {
      if (tab.closing || tab == window.FirefoxViewHandler?.tab) continue;
      const id = spaceIdOf(tab);
      const part = parts.find(({ space }) => space.id == id) ?? parts[0];
      if (!matches(tab, part.space)) continue;
      const { group } = tab;
      if (!group) part.loose.push(tab);
      else if (part.groups.has(group)) part.groups.get(group).push(tab);
      else part.groups.set(group, [tab]);
    }
    return parts.filter(({ loose, groups }) => loose.length || groups.size);
  }

  const addressOf = tab => tab.linkedBrowser?.currentURI?.displaySpec ?? "";

  // Every word you typed is in its title, address, group or space
  function matches(tab, space) {
    const words = view.search.value.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const text = `${tab.label} ${addressOf(tab)} ${tab.group?.label ?? ""} ${space.name}`.toLowerCase();
    return words.every(word => text.includes(word));
  }

  // ---------- Drawing ----------

  // Puts the wanted elements in a parent, moving only those that aren't in their place yet
  function arrange(parent, wanted) {
    for (const child of [...parent.children]) if (!wanted.includes(child)) child.remove();
    wanted.forEach((child, index) => {
      if (parent.children[index] != child) parent.insertBefore(child, parent.children[index] ?? null);
    });
  }

  // The part for a space or a group is made once, and used again
  function partFor(key, make) {
    view.parts ??= new Map();
    if (!view.parts.has(key)) view.parts.set(key, make());
    return view.parts.get(key);
  }

  function spacePart({ space, loose, groups }, showName) {
    const part = partFor(`space ${space.id}`, () => {
      const dot = html("span", { class: "dia-space-colour", "data-color": space.color });
      const count = html("span", "dia-overview-count");
      const heading = html("div", "dia-overview-heading", dot, space.name, count);
      const grid = html("div", "dia-overview-grid");
      return Object.assign(html("section", { role: "group", "aria-label": space.name }), { heading, count, grid });
    });
    part.count.textContent = loose.length + [...groups.values()].flat().length;
    part.heading.hidden = !showName;
    arrange(part.grid, loose.map(cardFor));
    arrange(part, [part.heading, loose.length ? part.grid : null, ...[...groups].map(groupPart)].filter(Boolean));
    return part;
  }

  function groupPart([group, tabs]) {
    const part = partFor(group, () => {
      const name = html("span", "dia-overview-chip");
      const grid = html("div", "dia-overview-grid");
      return Object.assign(html("div", "dia-overview-group", name, grid), { nameText: name, grid });
    });
    part.nameText.textContent = group.label || "Unnamed group";
    // The group's own colour, as Firefox has it on the group in the tab bar
    part.style.setProperty("--dia-group-color", getComputedStyle(group).getPropertyValue("--tab-group-color"));
    arrange(part.grid, tabs.map(cardFor));
    return part;
  }

  function cardFor(tab) {
    let card = view.cards.get(tab);
    if (!card) {
      const picture = html("div", "dia-overview-picture");
      const icon = html("img", { class: "dia-overview-icon", alt: "" });
      const title = html("span", "dia-overview-title");
      const shut = html("button", {
        class: "dia-overview-close",
        tabindex: "-1",
        title: "Close tab",
        onclick: event => {
          event.stopPropagation();
          closeTab(tab);
        },
      });
      card = html("div", {
        class: "dia-overview-card",
        id: `dia-overview-card-${nextCard++}`,
        role: "option",
        onclick: () => goTo(tab),
        onauxclick: event => event.button == 1 && closeTab(tab),
      }, picture, html("div", "dia-overview-name", icon, title), shut);
      Object.assign(card, { tab, picture, icon, titleText: title });
      view.cards.set(tab, card);
    }
    const address = addressOf(tab);
    const image = tab.image || NO_ICON;
    if (card.icon.getAttribute("src") != image) {
      card.icon.setAttribute("src", image);
      card.picture.style.setProperty("--dia-tab-icon", `url("${CSS.escape(image)}")`);
    }
    card.titleText.textContent = tab.label;
    card.title = [tab.label, siteOf(address)].filter(Boolean).join("\n");
    card.toggleAttribute("current", tab == view.here);
    card.toggleAttribute("asleep", tab.hasAttribute("pending"));

    // A new picture only when the page has changed
    const showing = `${address} ${tab.hasAttribute("pending")} ${tab.hasAttribute("busy")}`;
    if (card.showing != showing) {
      card.showing = showing;
      view.onScreen.unobserve(card); // looking again reports it again
      view.onScreen.observe(card);
    }
    return card;
  }
  let nextCard = 1;

  function render() {
    if (!view) return;
    const { list, cards, nothing, search } = view;
    for (const [tab, card] of cards) {
      if (tab.isConnected && !tab.closing) continue;
      view.onScreen.unobserve(card);
      card.remove();
      cards.delete(tab);
    }
    const parts = sortTabs();
    arrange(list, parts.map(part => spacePart(part, spaces().length > 1)));
    view.shown = [...list.querySelectorAll(".dia-overview-card")];
    nothing.textContent = view.shown.length ? "" : "No tabs match";
    if (!view.shown.includes(view.chosen)) choose(search.value.trim() ? view.shown[0] : cards.get(view.here));
  }

  // Tabs opened, closed, moved or changed. Many can come at once: draw them together
  let renderTimer = 0;
  function renderSoon() {
    if (!view || renderTimer) return;
    renderTimer = setTimeout(() => {
      renderTimer = 0;
      if (view) slide(render);
    }, 30);
  }

  // The cards that moved spring to their new place
  function slide(change) {
    if (!motionSpeed()) {
      change();
      return;
    }
    const before = new Map(view.shown.map(card => [card, card.getBoundingClientRect()]));
    change();
    const timing = { duration: cssTime("--dur-panel"), easing: cssValue("--spring-snappy") };
    for (const card of view.shown) {
      const from = before.get(card);
      if (!from) continue;
      const to = card.getBoundingClientRect();
      const x = from.left - to.left;
      const y = from.top - to.top;
      if (x || y) card.animate([{ translate: `${x}px ${y}px` }, { translate: "0 0" }], timing);
    }
  }

  // ---------- Pictures ----------

  // Taken when a card comes into view, so a hundred open tabs don't slow it down
  function takePictures(entries, onScreen) {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      onScreen.unobserve(target);
      takePicture(target);
    }
  }

  async function takePicture(card) {
    const { tab, picture, showing } = card;
    const browser = tab.linkedBrowser;
    // Asleep, or a page of Firefox's own (its pictures come out black): the icon
    if (tab.closing || tab.hasAttribute("pending") || !browser?.isRemoteBrowser) {
      picture.replaceChildren();
      return;
    }
    const canvas = html("canvas");
    canvas.width = Math.round(picture.clientWidth * devicePixelRatio);
    canvas.height = Math.round(picture.clientHeight * devicePixelRatio);
    if (!canvas.width || !canvas.height) return;
    try {
      const taken = await PageThumbs.captureTabPreviewThumbnail(browser, canvas);
      if (taken && card.showing == showing) picture.replaceChildren(canvas);
    } catch (e) {
      console.error("[Tab overview] couldn't take a picture:", e); // (its icon stays)
    }
  }

  // ---------- Closing a tab ----------

  const SETTLE_MS = 500; // how long Firefox may take to move the cursor after that
  let closedAt = 0;

  function closeTab(tab) {
    closedAt = performance.now();
    // Closing your very last tab here opens a new one, instead of closing Firefox
    const isLast = gBrowser.tabs.every(other => other == tab || other.closing);
    gBrowser.removeTab(tab, isLast ? { closeWindowWithLastTab: false } : { animate: true });
    renderSoon();
  }

  // ---------- Keyboard ----------

  function choose(card) {
    view.chosen?.removeAttribute("aria-selected");
    view.chosen = card ?? null;
    if (!card) {
      view.search.removeAttribute("aria-activedescendant");
      return;
    }
    card.setAttribute("aria-selected", "true");
    view.search.setAttribute("aria-activedescendant", card.id);
    card.scrollIntoView({ block: "nearest" });
  }

  function onKey(event) {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const steps = { ArrowLeft: -1, ArrowRight: 1, Tab: event.shiftKey ? -1 : 1 };
    if (event.key == "Escape") close();
    else if (event.key == "Enter") {
      if (view.chosen) goTo(view.chosen.tab);
    } else if (event.key in steps) {
      const { shown, chosen } = view;
      choose(shown[shown.indexOf(chosen) + steps[event.key]] ?? chosen);
    } else if (event.key == "ArrowUp" || event.key == "ArrowDown") {
      choose(nextRow(event.key == "ArrowDown") ?? view.chosen);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  // The card above or below: of the nearest row, the one closest to where you are
  function nextRow(down) {
    const { shown, chosen } = view;
    if (!chosen) return shown[0];
    // (not getBoundingClientRect: a card that's sliding isn't in its place yet)
    const from = { x: chosen.offsetLeft, y: chosen.offsetTop };
    const beyond = shown.filter(card => (down ? card.offsetTop > from.y : card.offsetTop < from.y));
    if (!beyond.length) return null;
    const row = down ? beyond[0].offsetTop : beyond.at(-1).offsetTop;
    const distance = card => Math.abs(card.offsetLeft - from.x);
    return beyond.filter(card => card.offsetTop == row).reduce((a, b) => (distance(b) < distance(a) ? b : a));
  }

  // When you close the tab you're on, Firefox puts the cursor in the next page, or in the
  // address bar if that's a new tab: back in the search box. Putting it anywhere else
  // yourself (the address bar, Ctrl+F) closes this
  function onFocus({ target }) {
    if (!view || !target.localName || view.overlay.contains(target)) return;
    if (target.localName == "browser" || performance.now() - closedAt < SETTLE_MS) view.search.focus();
    else close();
  }
  window.addEventListener("focus", onFocus, true);

  // ---------- When something else happens ----------

  const { tabContainer } = gBrowser;
  const changes = ["TabOpen", "TabClose", "TabMove", "TabAttrModified", "TabPinned", "TabUnpinned",
    "TabGrouped", "TabUngrouped", "TabGroupUpdate", "TabBrowserDiscarded"];
  for (const type of changes) tabContainer.addEventListener(type, renderSoon);

  // Another tab: you clicked it in the tab bar, so you're done here. But stay when it's only
  // because the one you were on closed. (A moment later: Undo goes to a tab and back)
  tabContainer.addEventListener("TabSelect", () => setTimeout(() => {
    if (!view || view.here == gBrowser.selectedTab) return;
    if (view.here.isConnected && !view.here.closing) {
      close();
      return;
    }
    view.here = gBrowser.selectedTab;
    renderSoon();
  }, 0));

  // The page asks something ("Leave this site?"): you need to see it
  window.addEventListener("DOMWillOpenModalDialog", close, true);

  const barObserver = new MutationObserver(() => root.hasAttribute("commandbar-open") && close());
  barObserver.observe(root, { attributes: true, attributeFilter: ["commandbar-open"] });
  onClose(() => {
    barObserver.disconnect();
    pageSize.disconnect();
  });

  // Ctrl+W closes the overview, not the page behind it
  const { closeTabOrWindow } = BrowserCommands;
  BrowserCommands.closeTabOrWindow = function (event) {
    if (view) close();
    else closeTabOrWindow.call(this, event);
  };

  onShortcut(SHORTCUT, toggle);
  addCommands(() => [{
    id: "tab-overview",
    title: "Tab overview",
    words: ["tab overview", "overview", "all tabs", "show all tabs"],
    hint: "All your tabs as pictures",
    shortcut: shortcutLabel(SHORTCUT),
    icon: "chrome://browser/skin/tabs.svg",
    run: open,
  }]);
  window.__diaOverview = true; // (for update_check.uc.js)
})();
