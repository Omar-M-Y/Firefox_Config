// ==UserScript==
// @name           Tidy tabs with AI
// @description    Arc-style tidy: sorts the loose tabs in this window into named tab
//                 groups by topic. Uses Firefox's own on-device AI (the models behind
//                 its "Suggest more tabs" and group names), so nothing is sent online;
//                 the models are downloaded once from Mozilla the first time.
//                 Right-click a tab > "Tidy tabs with AI", or Ctrl+Alt+G.
//                 "Undo tidy" (same menu, or Ctrl+Alt+G again within a minute) puts the
//                 tabs back as they were. Pinned tabs, tabs already in a group and
//                 split views are left alone; topics with one tab stay loose.
// ==/UserScript==

(function () {
  if (window.__diaTidyTabs || typeof gBrowser == "undefined") return;
  window.__diaTidyTabs = true;

  const MIN_TABS = 4;          // fewer loose tabs than this: nothing to tidy
  const UNDO_WINDOW_MS = 60 * 1000;
  // How alike tabs must be to share a group: higher = fewer, bigger groups. Firefox's
  // own setting for this is stricter (it suggests tabs for one group at a time).
  // 0.85 sorted test tabs well; 0.95+ starts mixing unrelated topics.
  const GROUPING_LOOSENESS = 0.85;

  let busy = false;
  let lastTidy = null; // { groups, at }

  const log = msg => console.log(`[Tidy tabs] ${msg}`);

  function looseTabs() {
    return gBrowser.tabs.filter(t =>
      !t.hidden &&
      !t.pinned &&
      !t.closing &&
      !t.group &&
      !t.closest("tab-split-view-wrapper") &&
      !["about:blank", "about:newtab", "about:home"].includes(t.linkedBrowser?.currentURI?.spec)
    );
  }

  function hostOf(tab) {
    try { return tab.linkedBrowser.currentURI.host.replace(/^www\./, ""); } catch (e) { return ""; }
  }

  // When the AI gives no name: the site most of the group's tabs share, else "Tabs"
  function fallbackLabel(tabs) {
    const counts = {};
    for (const t of tabs) {
      const h = hostOf(t).split(".").slice(-2, -1)[0];
      if (h) counts[h] = (counts[h] || 0) + 1;
    }
    const [best] = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    return best ? best[0][0].toUpperCase() + best[0].slice(1) : "Tabs";
  }

  function cleanLabel(label) {
    label = (label || "").replace(/["'“”‘’]/g, "").replace(/\s+/g, " ").trim();
    if (label.length > 24) label = label.slice(0, 24).replace(/\s+\S*$/, "");
    return label ? label[0].toUpperCase() + label.slice(1) : "";
  }

  async function tidy() {
    if (busy) return;
    const tabs = looseTabs();
    if (tabs.length < MIN_TABS) {
      log(`only ${tabs.length} loose tab(s), nothing to tidy`);
      return;
    }

    busy = true;
    document.documentElement.setAttribute("dia-tidying", "true");
    let manager;
    const groups = [];
    try {
      const { SmartTabGroupingManager } = ChromeUtils.importESModule(
        "moz-src:///browser/components/tabbrowser/SmartTabGrouping.sys.mjs"
      );
      manager = new SmartTabGroupingManager();
      manager.config.clustering.agglomerativeThreshold = GROUPING_LOOSENESS;
      log(`sorting ${tabs.length} tabs (the first time, the AI models download first)`);

      const result = await manager.generateClusters(tabs);
      const clusters = (result?.clusterRepresentations || [])
        .map(c => c.tabs.filter(t => t.isConnected && !t.group))
        .filter(c => c.length >= 2);
      if (!clusters.length) {
        log("no topics with more than one tab, nothing grouped");
        return;
      }

      for (const clusterTabs of clusters) {
        const others = tabs.filter(t => !clusterTabs.includes(t));
        let label = "";
        try {
          label = cleanLabel(await manager.getPredictedLabelForGroup(clusterTabs, others));
        } catch (e) {
          console.warn("[Tidy tabs] couldn't name a group:", e);
        }
        if (!label) label = fallbackLabel(clusterTabs);
        // Keep the group where its first tab was
        const group = gBrowser.addTabGroup(clusterTabs, { label, insertBefore: clusterTabs[0] });
        groups.push(group);
        log(`"${label}": ${clusterTabs.map(t => t.label).join(", ")}`);
      }
      lastTidy = { groups, at: Date.now() };
    } catch (e) {
      console.error("[Tidy tabs] couldn't tidy:", e);
    } finally {
      try { manager?.terminateProcess?.(); } catch (e) {}
      document.documentElement.removeAttribute("dia-tidying");
      busy = false;
    }
  }

  function undo() {
    if (!lastTidy) return;
    for (const group of lastTidy.groups) {
      if (group.isConnected) group.ungroupTabs();
    }
    log("undone");
    lastTidy = null;
  }

  const canUndo = () => !!lastTidy && lastTidy.groups.some(g => g.isConnected);

  // ---------- Right-click menu on tabs ----------

  const menu = document.getElementById("tabContextMenu");
  if (menu) {
    const tidyItem = document.createXULElement("menuitem");
    tidyItem.id = "dia-tidy-tabs";
    tidyItem.setAttribute("label", "Tidy tabs with AI");
    tidyItem.setAttribute("acceltext", "Ctrl+Alt+G");
    tidyItem.addEventListener("command", tidy);

    const undoItem = document.createXULElement("menuitem");
    undoItem.id = "dia-tidy-tabs-undo";
    undoItem.setAttribute("label", "Undo tidy");
    undoItem.addEventListener("command", undo);

    // At the end of the menu, under one separator shared with the Archive items:
    // Firefox 162 lays this menu out in fixed sections and only accepts extra items
    // at the end (anything in the middle makes its layout fail)
    if (!document.getElementById("dia-tab-menu-separator")) {
      const sep = document.createXULElement("menuseparator");
      sep.id = "dia-tab-menu-separator";
      menu.append(sep);
    }
    menu.append(tidyItem, undoItem);

    menu.addEventListener("popupshowing", event => {
      if (event.target != menu) return;
      tidyItem.disabled = busy || looseTabs().length < MIN_TABS;
      tidyItem.setAttribute("label", busy ? "Tidying tabs…" : "Tidy tabs with AI");
      undoItem.hidden = !canUndo();
    });
  }

  // ---------- Commands for the command bar (command_bar_commands.uc.js) ----------

  (window.diaCommands ??= []).push(() => {
    const enough = looseTabs().length >= MIN_TABS;
    const commands = [{
      id: "tidy",
      title: "Tidy tabs",
      words: ["tidy", "tidy tabs"],
      hint: busy ? "Already tidying…" : enough ? "Sort loose tabs into groups" : `Needs at least ${MIN_TABS} loose tabs`,
      shortcut: AppConstants.platform == "macosx" ? "⌥⌘G" : "Ctrl+Alt+G",
      icon: "chrome://browser/skin/tabbrowser/tab-groups.svg",
      run: tidy,
    }];
    if (canUndo()) {
      commands.push({ id: "undo-tidy", title: "Undo tidy", words: ["undo tidy", "untidy"], hint: "Take the tabs back out of their groups", icon: "chrome://global/skin/icons/undo.svg", run: undo });
    }
    return commands;
  });

  // ---------- Ctrl+Alt+G (Cmd+Option+G on a Mac) ----------

  window.addEventListener("keydown", event => {
    const accel = AppConstants.platform == "macosx" ? event.metaKey : event.ctrlKey;
    if (!accel || !event.altKey || event.shiftKey || event.code != "KeyG") return;
    event.preventDefault();
    event.stopPropagation();
    if (canUndo() && Date.now() - lastTidy.at < UNDO_WINDOW_MS) undo();
    else tidy();
  }, true);
})();
