// ==UserScript==
// @name           Auto-archive old tabs, and the Archive list
// @description    Arc-style: tabs you haven't looked at for a while (12 hours by default)
//                 close by themselves and go to the Archive: a list of them with a
//                 picture of each page, grouped by day. Open it with Ctrl+Alt+A or
//                 right-click a tab > "Archived tabs…"; click one to bring it back.
//                 Right-click a tab > "Archive tab" archives it straight away.
//                 They also stay in History > Recently Closed Tabs and your history.
//                 Never archived: pinned tabs, the tab you're on, tabs playing sound,
//                 tabs in a tab group or split view, tabs asking before they close
//                 (unsaved forms), and anything in a private window.
//                 The list is kept in dia-archive.json in the profile folder: the last
//                 30 days, at most 200 tabs. Styled by styles/panels/archive.css.
//                 Setting (about:config / user.js): dia.archive.hours - 0 turns
//                 archiving off (the list stays).
// ==/UserScript==

(function () {
  const { html, xul, addToTabMenu, addCommands, onShortcut, shortcutLabel, onClose, siteOf, pictureOfPage, isPrivate, closeQuietly } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  if (!window.gBrowser) return;
  // Private windows keep no history, so an archived tab there would be lost
  if (isPrivate) return;

  const SHORTCUT = "Ctrl+Alt+A"; // the text in the menus follows it
  const PREF = "dia.archive.hours";
  const FIRST_CHECK_MS = 60 * 1000;      // a minute after the window opens
  const CHECK_EVERY_MS = 10 * 60 * 1000; // then every 10 minutes
  const KEEP_DAYS = 30;
  const KEEP_MAX = 200;
  const PICTURE_WIDTH = 240;
  const FILE = PathUtils.join(PathUtils.profileDir, "dia-archive.json");

  // ---------- The archive file ----------
  // Shared by all windows; every change re-reads it first.

  async function readArchive() {
    try {
      const list = await IOUtils.readJSON(FILE);
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  async function writeArchive(list) {
    const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
    list = list.filter(e => e.archivedAt > cutoff).sort((a, b) => b.archivedAt - a.archivedAt).slice(0, KEEP_MAX);
    await IOUtils.writeJSON(FILE, list, { tmpPath: FILE + ".tmp" });
    return list;
  }

  async function changeArchive(change) {
    return writeArchive(change(await readArchive()));
  }

  // A small picture of the page, if it's loaded (unloaded tabs have none)
  async function pictureOf(tab) {
    try {
      const browser = tab.linkedBrowser;
      const { width, height } = browser.getBoundingClientRect();
      if (!width || !height) return null;
      const picture = await pictureOfPage(browser, {
        area: new DOMRect(0, 0, width, height), // the top of the page
        scale: PICTURE_WIDTH / width,
        maxHeight: Math.round(PICTURE_WIDTH * 0.62),
      });
      return picture?.toDataURL("image/jpeg", 0.6) ?? null;
    } catch (e) {
      return null;
    }
  }

  async function entryFor(tab) {
    const url = tab.linkedBrowser?.currentURI?.spec;
    if (!url || url == "about:blank") return null;
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      url,
      title: tab.label || url,
      icon: gBrowser.getIcon(tab) || "",
      picture: await pictureOf(tab),
      archivedAt: Date.now(),
    };
  }

  // ---------- Archiving ----------

  function keep(tab) {
    return (
      tab.pinned ||
      tab.getAttribute("dia-pin") == "away" || // pinned in another space (tabs_spaces.uc.js)
      tab.selected ||
      tab.multiselected ||
      tab.closing ||
      tab.hasAttribute("soundplaying") ||
      tab.hasAttribute("attention") ||
      tab.closest("tab-group, tab-split-view-wrapper") ||
      tab.linkedBrowser?.hasBeforeUnload
    );
  }

  let archiving = false;
  async function archive() {
    const hours = Services.prefs.getIntPref(PREF, 12);
    if (hours <= 0 || archiving) return;
    const cutoff = Date.now() - hours * 60 * 60 * 1000;

    const old = gBrowser.tabs.filter(tab => !keep(tab) && tab.lastAccessed && tab.lastAccessed < cutoff);
    if (!old.length) return;

    archiving = true;
    try {
      // Pictures and details first, while the pages are still there
      const entries = [];
      for (const tab of old) {
        const entry = await entryFor(tab).catch(() => null);
        if (entry) entries.push(entry);
      }
      for (const tab of old) {
        if (!tab.isConnected || keep(tab)) continue; // picked or changed meanwhile
        try {
          closeQuietly(tab, { animate: true, skipPermitUnload: false });
        } catch (e) {
          console.error("[auto-archive] couldn't close a tab:", e);
        }
      }
      await changeArchive(list => [...entries, ...list]);
      console.log(`[auto-archive] archived ${old.length} tab(s) unused for ${hours}+ hours`);
    } catch (e) {
      console.error("[auto-archive] failed:", e);
    } finally {
      archiving = false;
    }
  }

  const first = setTimeout(archive, FIRST_CHECK_MS);
  const every = setInterval(archive, CHECK_EVERY_MS);
  onClose(() => {
    clearTimeout(first);
    clearInterval(every);
  });

  // ---------- The Archive panel ----------

  let panel, listBox, searchBox, entries = [];

  function buildPanel() {
    panel = xul("panel", { id: "dia-archive-panel", type: "arrow", orient: "vertical", noautofocus: "true" });

    searchBox = html("input", {
      class: "dia-archive-search",
      type: "search",
      placeholder: "Search archived tabs",
      oninput: render,
      onkeydown: e => {
        if (e.key == "Enter") {
          const firstRow = listBox.querySelector(".dia-archive-row");
          if (firstRow) firstRow.click();
        }
      },
    });
    listBox = html("div", "dia-archive-list");
    const header = html("div", "dia-archive-header",
      html("span", "dia-archive-heading", "Archive"),
      html("button", { class: "dia-archive-clear", title: "Remove every tab from the archive", onclick: clearAll }, "Clear all")
    );
    panel.append(html("div", "dia-archive-content", header, searchBox, listBox));
    (document.getElementById("mainPopupSet") || document.documentElement).append(panel);
  }

  function dayLabel(time) {
    const d = new Date(time);
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    if (d.toDateString() == today.toDateString()) return "Today";
    if (d.toDateString() == yesterday.toDateString()) return "Yesterday";
    return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  }

  function render() {
    const query = (searchBox.value || "").trim().toLowerCase();
    const shown = entries.filter(e => !query || `${e.title} ${e.url}`.toLowerCase().includes(query));
    listBox.replaceChildren();
    if (!shown.length) {
      listBox.append(html("div", "dia-archive-empty",
        entries.length ? "Nothing matches." : "No archived tabs yet. Tabs you haven't used for a while will show up here."));
      return;
    }
    let lastDay = "";
    shown.forEach((entry, i) => {
      const day = dayLabel(entry.archivedAt);
      if (day != lastDay) {
        listBox.append(html("div", "dia-archive-day", day));
        lastDay = day;
      }
      const time = new Date(entry.archivedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
      const picture = entry.picture
        ? html("img", { class: "dia-archive-picture", src: entry.picture, alt: "" })
        : html("div", "dia-archive-picture dia-archive-nopicture",
            entry.icon ? html("img", { class: "dia-archive-bigicon", src: entry.icon, alt: "" }) : null);
      const row = html("div", {
        class: "dia-archive-row",
        title: entry.url,
        style: `--i: ${Math.min(i, 12)}`,
        onclick: () => restore(entry),
      },
        picture,
        html("div", "dia-archive-text",
          html("div", "dia-archive-title", entry.title),
          html("div", "dia-archive-site",
            entry.icon ? html("img", { class: "dia-archive-icon", src: entry.icon, alt: "" }) : null,
            html("span", "", `${siteOf(entry.url) || entry.url} · ${time}`))
        ),
        html("button", {
          class: "dia-archive-remove",
          title: "Remove from the archive",
          onclick: e => { e.stopPropagation(); remove(entry); },
        }, "×")
      );
      listBox.append(row);
    });
  }

  async function restore(entry) {
    panel.hidePopup();
    openTrustedLinkIn(entry.url, "tab");
    entries = await changeArchive(list => list.filter(e => e.id != entry.id));
  }

  async function remove(entry) {
    entries = await changeArchive(list => list.filter(e => e.id != entry.id));
    render();
  }

  async function clearAll() {
    if (!entries.length) return;
    if (!Services.prompt.confirm(window, "Archive", `Remove all ${entries.length} tabs from the archive? (They stay in your history.)`)) return;
    entries = await writeArchive([]);
    render();
  }

  async function openPanel() {
    if (!panel) buildPanel();
    entries = await readArchive();
    searchBox.value = "";
    render();
    const anchor = document.getElementById("alltabs-button") || document.getElementById("tabbrowser-tabs");
    panel.openPopup(anchor, "after_start", 0, 4);
    setTimeout(() => searchBox.focus(), 50);
  }

  // Archive a tab now, by hand (right-click > "Archive tab"); several if selected
  async function archiveNow(tabs) {
    tabs = tabs.filter(t => t?.isConnected && !t.pinned && !t.closing);
    if (!tabs.length) return;
    const found = [];
    for (const tab of tabs) {
      const entry = await entryFor(tab).catch(() => null);
      if (entry) found.push(entry);
    }
    await changeArchive(list => [...found, ...list]);
    for (const tab of tabs) {
      if (tab.isConnected) closeQuietly(tab, { animate: true });
    }
  }

  // Right-click a tab > "Archive tab" and "Archived tabs…"
  const tabMenu = document.getElementById("tabContextMenu");
  if (tabMenu) {
    let menuTab = null; // the tab right-clicked, remembered when the menu opens
    const archiveItem = xul("menuitem", {
      id: "dia-archive-tab",
      label: "Archive tab",
      oncommand() {
        const tab = menuTab || TabContextMenu.contextTab;
        archiveNow(tab?.multiselected ? gBrowser.selectedTabs : [tab]);
      },
    });
    addToTabMenu(
      archiveItem,
      xul("menuitem", {
        id: "dia-archive-open",
        label: "Archived tabs…",
        acceltext: shortcutLabel(SHORTCUT),
        oncommand: openPanel,
      })
    );

    tabMenu.addEventListener("popupshowing", event => {
      if (event.target != tabMenu) return;
      const tab = TabContextMenu.contextTab;
      menuTab = tab;
      const count = tab?.multiselected ? gBrowser.selectedTabs.length : 1;
      archiveItem.setAttribute("label", count > 1 ? `Archive ${count} tabs` : "Archive tab");
      archiveItem.disabled = !tab || tab.pinned;
    });
  }

  // Commands for the command bar (commandbar_commands.uc.js)
  addCommands(() => {
    const commands = [{
      id: "archive",
      title: "Archived tabs",
      words: ["archive", "archived tabs", "open archive"],
      hint: "Open the Archive panel",
      shortcut: shortcutLabel(SHORTCUT),
      icon: "chrome://browser/skin/history.svg",
      run: openPanel,
    }];
    const tab = gBrowser.selectedTab;
    if (!tab.pinned && gBrowser.tabs.length > 1) {
      commands.push({ id: "archive-tab", title: "Archive this tab", words: ["archive tab", "archive this tab"], hint: "Close it and keep it in the archive", icon: "chrome://browser/skin/closed-tabs.svg", run: () => archiveNow([tab]) });
    }
    return commands;
  });

  onShortcut(SHORTCUT, () => {
    if (panel?.state == "open") panel.hidePopup();
    else openPanel();
  });
})();
