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
  if (!window.gBrowser) return;
  const { isMini, xul, showMessage, addToTabMenu, addCommands, onShortcut, shortcutLabel, siteOf } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  if (isMini) return;

  const SHORTCUT = "Ctrl+Alt+G"; // the text in the menus follows it
  const MIN_TABS = 4; // fewer loose tabs than this: nothing to tidy
  const UNDO_WINDOW_MS = 60 * 1000;
  // How alike tabs must be to share a group: higher = fewer, bigger groups. Firefox's
  // own setting for this is stricter (it suggests tabs for one group at a time).
  // 0.85 sorted test tabs well; 0.95+ starts mixing unrelated topics.
  const GROUPING_LOOSENESS = 0.85;

  let busy = false;
  let lastTidy = null; // { groups, at, space }

  const log = msg => console.log(`[Tidy tabs] ${msg}`);
  const currentSpace = () => window.diaSpaces?.active ?? null;

  const isStillLoose = t =>
    t.isConnected &&
    !t.closing &&
    !t.group &&
    !t.pinned &&
    !t.hidden &&
    !t.closest("tab-split-view-wrapper");

  function looseTabs() {
    return gBrowser.tabs.filter(t =>
      !t.hidden &&
      !t.pinned &&
      !t.closing &&
      !t.group &&
      !t.closest("tab-split-view-wrapper") &&
      !["about:blank", "about:newtab", "about:home", "about:privatebrowsing", "about:opentabs"].includes(
        t.linkedBrowser?.currentURI?.spec
      )
    );
  }

  // When the AI gives no name: the site most of the group's tabs share, else "Tabs"
  function fallbackLabel(tabs) {
    const counts = {};
    for (const t of tabs) {
      let name = "";
      const uri = t.linkedBrowser?.currentURI;
      if (uri) {
        try {
          name = Services.eTLD.getBaseDomain(uri).split(".")[0];
        } catch (e) {
          name = siteOf(uri).split(".").slice(-2, -1)[0] || "";
        }
      }
      if (name) counts[name] = (counts[name] || 0) + 1;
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
      showMessage(`Tidying needs at least ${MIN_TABS} loose tabs`);
      return;
    }

    const space = currentSpace();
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
      if (window.closed) return;
      const clusters = (result?.clusterRepresentations || [])
        .map(c => c.tabs.filter(isStillLoose))
        .filter(c => c.length >= 2);
      if (!clusters.length) {
        log("no topics with more than one tab, nothing grouped");
        showMessage("No tabs that belong together");
        return;
      }

      for (const clusterTabs of clusters) {
        const current = clusterTabs.filter(isStillLoose);
        if (current.length < 2) continue;
        const others = tabs.filter(t => isStillLoose(t) && !current.includes(t));
        let label = "";
        try {
          label = cleanLabel(await manager.getPredictedLabelForGroup(current, others));
        } catch (e) {
          console.warn("[Tidy tabs] couldn't name a group:", e);
        }
        if (window.closed) return;
        const valid = current.filter(isStillLoose);
        if (valid.length < 2) continue;
        if (!label) label = fallbackLabel(valid);
        // Keep the group where its first tab was
        const group = gBrowser.addTabGroup(valid, { label, insertBefore: valid[0] });
        groups.push(group);
        log(`"${label}": ${valid.map(t => t.label).join(", ")}`);
      }
    } catch (e) {
      console.error("[Tidy tabs] couldn't tidy:", e);
      showMessage("Couldn't tidy the tabs");
    } finally {
      if (groups.length) lastTidy = { groups, at: Date.now(), space };
      try { manager?.terminateProcess?.(); } catch (e) {}
      document.documentElement.removeAttribute("dia-tidying");
      busy = false;
    }
  }

  function undo() {
    if (!canUndo()) return;
    for (const group of lastTidy.groups) {
      if (group.isConnected) group.ungroupTabs();
    }
    log("undone");
    lastTidy = null;
  }

  const canUndo = () => !!lastTidy && lastTidy.space === currentSpace() && lastTidy.groups.some(g => g.isConnected);

  // ---------- Right-click menu on tabs ----------

  const menu = document.getElementById("tabContextMenu");
  if (menu) {
    const tidyItem = xul("menuitem", {
      id: "dia-tidy-tabs",
      label: "Tidy tabs with AI",
      acceltext: shortcutLabel(SHORTCUT),
      oncommand: tidy,
    });
    const undoItem = xul("menuitem", { id: "dia-tidy-tabs-undo", label: "Undo tidy", oncommand: undo });
    addToTabMenu(tidyItem, undoItem);

    menu.addEventListener("popupshowing", event => {
      if (event.target != menu) return;
      tidyItem.disabled = busy || looseTabs().length < MIN_TABS;
      tidyItem.setAttribute("label", busy ? "Tidying tabs…" : "Tidy tabs with AI");
      undoItem.hidden = !canUndo();
    });
  }

  // ---------- Commands for the command bar (commandbar_commands.uc.js) ----------

  addCommands(() => {
    const enough = looseTabs().length >= MIN_TABS;
    const commands = [{
      id: "tidy",
      title: "Tidy tabs",
      words: ["tidy", "tidy tabs"],
      hint: busy ? "Already tidying…" : enough ? "Sort loose tabs into groups" : `Needs at least ${MIN_TABS} loose tabs`,
      shortcut: shortcutLabel(SHORTCUT),
      icon: "chrome://browser/skin/tabbrowser/tab-groups.svg",
      run: tidy,
    }];
    if (canUndo()) {
      commands.push({ id: "undo-tidy", title: "Undo tidy", words: ["undo tidy", "untidy"], hint: "Take the tabs back out of their groups", icon: "chrome://global/skin/icons/undo.svg", run: undo });
    }
    return commands;
  });

  onShortcut(SHORTCUT, () => {
    if (canUndo() && Date.now() - lastTidy.at < UNDO_WINDOW_MS) undo();
    else tidy();
  });
})();
