// ==UserScript==
// @name           Undo for closed tabs
// @description    After you close a tab, "Tab closed" with an Undo button shows at the top
//                 of the page for a few seconds. Undo brings the tab back where it was, with
//                 its history. Close more meanwhile and it counts them: Undo brings them all
//                 back, tab groups included. It waits while the mouse is on it.
//                 It says nothing for empty tabs, and for tabs a script closed for you (the
//                 Archive, moving a tab to another space, deleting a space): those use
//                 closeQuietly (lib/helpers.sys.mjs).
//                 Later than that: Ctrl+Shift+T, as always.
//                 Setting (user.js): dia.tabs.undo-seconds, how long it shows; 0 for never.
//                 Its look: styles/page/message.css
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { html, isMini, onClose, whenReady, topMessages, shortcutLabel } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  if (isMini) return;

  const { SessionStore } = window;
  const seconds = () => Services.prefs.getIntPref("dia.tabs.undo-seconds", 5);

  const JUST_NOW_MS = 3000;
  const MATCH_WINDOW_MS = 2000;
  const PRUNE_MS = 5000;

  const entryUrl = tab => {
    const entries = tab.state?.entries;
    if (!Array.isArray(entries) || !entries.length) return "";
    const idx = Math.max(0, Math.min((tab.state.index || entries.length) - 1, entries.length - 1));
    return entries[idx]?.url || "";
  };

  // The closed tabs Firefox remembers. Each has a number (closedId) to bring it back by.
  // Numbers start again after a restart, so the time is needed to know a tab for certain
  const remembered = () =>
    SessionStore.getClosedTabDataForWindow(window).map(tab => ({
      number: tab.closedId,
      time: tab.closedAt,
      title: tab.title || "",
      url: entryUrl(tab),
      key: `${tab.closedId} ${tab.closedAt}`,
    }));

  const tabIds = new WeakMap();
  let nextTabId = 1;
  const idOf = tab => {
    let id = tabIds.get(tab);
    if (!id) tabIds.set(tab, (id = nextTabId++));
    return id;
  };

  let seen = new Set(); // the keys of those already looked at
  let closed = []; // what Undo brings back: one of remembered(), plus what onTabClose notes
  let unmatched = []; // notes on tabs that Firefox hasn't remembered (yet)
  let justLeft = null; // the tab you were on until a moment ago
  let timer = 0;
  let pruneTimer = 0;
  let soonTimer = 0;
  let justLeftTimer = 0;

  // ---------- The message ----------

  const text = html("span");
  const message = html("div", {
    id: "dia-undo",
    class: "dia-toast",
    role: "status",
    onmouseenter: () => clearTimeout(timer),
    onmouseleave: () => hideSoon(),
  },
    text,
    html("button", {
      title: shortcutLabel("Ctrl+Shift+T"),
      onmousedown: event => event.preventDefault(), // the page keeps the cursor
      onclick: () => undo(),
    }, "Undo")
  );

  function show() {
    text.textContent = closed.length == 1 ? "Tab closed" : `${closed.length} tabs closed`;
    const messages = topMessages();
    if (!message.isConnected) messages.append(message);
    message.setAttribute("show", "");
    hideSoon();
  }

  function hideSoon() {
    clearTimeout(timer);
    if (message.matches(":hover")) return;
    timer = setTimeout(hide, seconds() * 1000);
  }

  function hide() {
    clearTimeout(timer);
    closed = [];
    message.removeAttribute("show");
  }

  // ---------- Closing and undoing ----------

  function pruneUnmatched() {
    const now = Date.now();
    unmatched = unmatched.filter(note => now - note.time < PRUNE_MS);
  }

  function schedulePrune() {
    clearTimeout(pruneTimer);
    pruneTimer = setTimeout(pruneUnmatched, PRUNE_MS);
  }

  function matchesNote(note, entry) {
    if (Math.abs(note.time - entry.time) >= MATCH_WINDOW_MS) return false;
    if (note.url && entry.url && note.url == entry.url) return true;
    return note.title == entry.title;
  }

  function isClosingQuietly(entry) {
    for (const tab of gBrowser.tabContainer.allTabs) {
      if (!tab.diaClosedQuietly) continue;
      const url = tab.linkedBrowser?.currentURI?.spec ?? "";
      if ((url && entry.url && url == entry.url) || tab.label == entry.title) return true;
    }
    return false;
  }

  // Tabs closed just now that weren't there at the last look
  function newlyClosed() {
    const all = remembered();
    const found = all.filter(tab => !seen.has(tab.key) && Date.now() - tab.time < JUST_NOW_MS);
    seen = new Set(all.map(tab => tab.key));
    return found;
  }

  // Shows the message for them, each with its own notes
  function offer(tabs) {
    pruneUnmatched();
    const offered = [];
    for (const tab of tabs) {
      const note = unmatched.find(n => matchesNote(n, tab));
      if (note) unmatched.splice(unmatched.indexOf(note), 1);
      if (note?.quiet || (!note && isClosingQuietly(tab))) continue;
      offered.push({ ...note, ...tab, matched: !!note });
    }
    if (!offered.length || seconds() <= 0) return;
    closed.push(...offered.sort((a, b) => a.time - b.time));
    show();
  }

  function onTabClose(event) {
    const tab = event.target;
    if (event.detail?.adoptedBy) return; // moved to another window
    const quiet = !!tab.diaClosedQuietly;
    const strip = quiet ? null : [...gBrowser.tabContainer.allTabs]; // closing ones included
    const note = {
      time: Date.now(),
      title: tab.label || "",
      url: tab.linkedBrowser?.currentURI?.spec ?? "",
      quiet,
      wasSelected: tab.selected || tab == justLeft,
      tabId: idOf(tab),
      leftOfIt: quiet
        ? null
        : strip.slice(0, strip.indexOf(tab)).reverse().map(t => ({ id: idOf(t), ref: new WeakRef(t) })),
    };
    unmatched.push(note);
    schedulePrune();
    // Firefox has just remembered it, unless there was nothing on it. With a tab group it
    // remembers all the group's tabs at once, before the first one closes
    offer(newlyClosed());
    // (so the group's other tabs already are in the list when they close)
    const idx = unmatched.indexOf(note);
    if (idx != -1) {
      const inList = closed.find(entry => !entry.matched && matchesNote(note, entry));
      if (inList) {
        unmatched.splice(idx, 1);
        if (note.quiet) {
          closed.splice(closed.indexOf(inList), 1);
          if (closed.length) show();
          else hide();
        } else {
          Object.assign(inList, {
            matched: true,
            tabId: note.tabId,
            leftOfIt: note.leftOfIt,
            wasSelected: note.wasSelected,
          });
        }
      }
    }
  }

  // Firefox goes to the next tab just before it says that yours is closing
  function onTabSelect(event) {
    justLeft = event.detail?.previousTab;
    clearTimeout(justLeftTimer);
    justLeftTimer = setTimeout(() => (justLeft = null), 0);
  }

  function undo() {
    const tabs = closed;
    const current = gBrowser.selectedTab;
    let goTo = null; // the tab you were on when you closed it
    hide();

    // A tab group closed as a whole comes back as a group
    const inGroups = new Set();
    for (const group of closedGroups()) {
      const its = tabs.filter(tab => group.tabs.some(({ closedId }) => closedId == tab.number));
      if (!its.length) continue;
      for (const tab of its) inGroups.add(tab);
      const back = attempt(() => SessionStore.undoCloseTabGroup(window, group.id, window));
      if (its.some(tab => tab.wasSelected)) goTo = back?.tabs[0];
    }

    // The last one closed first, so each finds its old place
    const backAs = new Map(); // closed tabId -> the same tab, brought back
    for (const tab of tabs.filter(tab => !inGroups.has(tab)).reverse()) {
      const back = attempt(() => SessionStore.undoCloseById(tab.number, true, window));
      if (!back) continue;
      if (tab.wasSelected) goTo = back;
      if (tab.tabId) backAs.set(tab.tabId, back);
      if (tabs.length > 1) {
        putBack(back, (tab.leftOfIt ?? []).map(left => backAs.get(left.id) ?? left.ref.deref()).filter(Boolean));
      }
    }

    // Firefox goes to a tab it brings back. If you closed it from another tab, stay there
    goTo ??= current;
    if (goTo.isConnected && !goTo.closing) gBrowser.selectedTab = goTo;
  }

  const closedGroups = () =>
    SessionStore.getClosedTabGroups({
      sourceWindow: window,
      closedTabsFromAllWindows: false,
      closedTabsFromClosedWindows: false,
    });

  function attempt(bringBack) {
    try {
      return bringBack();
    } catch (e) {
      console.error("[Undo] couldn't bring a tab back:", e);
      return null;
    }
  }

  // Firefox can mix up the order of tabs that closed together: next to its old neighbour
  function putBack(tab, leftOfIt) {
    const neighbour = leftOfIt.find(left => left.isConnected && !left.closing);
    if (!neighbour || neighbour == tab.previousElementSibling) return;
    // (in and out of groups, split views and pinned tabs: Firefox's place is good enough)
    if (neighbour.group != tab.group || neighbour.splitview || neighbour.pinned != tab.pinned) return;
    gBrowser.moveTabAfter(tab, neighbour);
  }

  function onListChanged() {
    if (window.closed) return;
    pruneUnmatched();
    // A tab closed right after it opened is only remembered a moment later
    // (without notes on it, it's from somewhere else: a window that was brought back)
    offer(newlyClosed().filter(tab => unmatched.some(note => matchesNote(note, tab))));
    // Brought back another way (Ctrl+Shift+T, the History menu): nothing left to undo
    if (!closed.length) return;
    const left = closed.filter(tab => seen.has(tab.key));
    if (left.length == closed.length) return;
    closed = left;
    if (closed.length) show();
    else hide();
  }

  whenReady(() => {
    newlyClosed(); // those from before
    // (added after Firefox's own listener, which is what remembers the tab)
    gBrowser.tabContainer.addEventListener("TabClose", onTabClose);
    gBrowser.tabContainer.addEventListener("TabSelect", onTabSelect);
    const topic = "sessionstore-closed-objects-changed";
    const soon = () => {
      clearTimeout(soonTimer);
      soonTimer = setTimeout(onListChanged, 0); // after onTabClose has had its look
    };
    Services.obs.addObserver(soon, topic);
    onClose(() => {
      Services.obs.removeObserver(soon, topic);
      clearTimeout(timer);
      clearTimeout(pruneTimer);
      clearTimeout(soonTimer);
      clearTimeout(justLeftTimer);
    });
    window.__diaUndoTabs = true; // for update_check.uc.js
  });
})();
