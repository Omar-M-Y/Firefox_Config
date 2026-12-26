// ==UserScript==
// @name           Split view shortcuts
// @description    Arc-style keyboard shortcuts for Firefox's own split view (Cmd on a Mac):
//                   Ctrl+Alt+=    split: the current tab and a new one side by side. The
//                                 new side lists your open tabs to pick from, with the
//                                 cursor in its search box. For an address instead, click
//                                 its toolbar or press Ctrl+L.
//                   Ctrl+Alt+-    unsplit: back to two separate tabs
//                   Ctrl+Shift+\  swap the two sides
//                   Ctrl+Alt+Left / Right  move between the two sides
//                 (Not Ctrl+Shift+= as in Arc: that's Ctrl and +, which zooms.)
//                 Delete this file to remove the shortcuts (split view itself stays).
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { isMini, addCommands, onShortcut, shortcutLabel, showMessage } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  // The texts in the menus follow these
  const SPLIT = "Ctrl+Alt+=";
  const UNSPLIT = "Ctrl+Alt+-";
  const SWAP = "Ctrl+Shift+\\";
  const GO_LEFT = "Ctrl+Alt+Left";
  const GO_RIGHT = "Ctrl+Alt+Right";

  const canSplit = () =>
    !isMini &&
    window.toolbar.visible &&
    Services.prefs.getBoolPref("browser.tabs.splitView.enabled", true);

  function split() {
    if (!canSplit()) return false;
    const tab = gBrowser.selectedTab;
    if (!tab || tab.hidden) return false;
    if (tab.splitview) return;
    if (tab.pinned) {
      showMessage("Pinned tabs can't be split");
      return;
    }
    // Firefox's own "new split view" command: opens a tab listing your open tabs
    // beside the current one (split_chooser.uc.js).
    BrowserCommands.addTabSplitView();
  }

  function unsplit() {
    const view = gBrowser.selectedTab?.splitview;
    if (!view) return false;
    view.unsplitTabs("keyboard_shortcut");
  }

  function swap() {
    const view = gBrowser.selectedTab?.splitview;
    if (!view) return false;
    view.reverseTabs("keyboard_shortcut");
  }

  // Selects the other side of the split (direction: -1 left, 1 right).
  // Not in a split, or already at that edge: false, so the key passes through.
  function moveFocus(direction) {
    const tabs = gBrowser.selectedTab?.splitview?.tabs;
    if (!tabs || tabs.length < 2) return false;
    const target = tabs[tabs.indexOf(gBrowser.selectedTab) + direction];
    if (!target) return false;
    gBrowser.selectedTab = target;
    return true;
  }

  // Commands for the command bar (commandbar_commands.uc.js)
  addCommands(() => {
    if (!canSplit()) return [];
    const tab = gBrowser.selectedTab;
    if (!tab || tab.hidden) return [];
    return tab.splitview
      ? [
          { id: "unsplit", title: "Unsplit", words: ["unsplit", "close split"], hint: "Back to two separate tabs", shortcut: shortcutLabel(UNSPLIT), icon: "chrome://browser/skin/tabs.svg", run: unsplit },
          { id: "swap", title: "Swap sides", words: ["swap", "swap sides"], hint: "Switch the two sides of the split", shortcut: shortcutLabel(SWAP), icon: "chrome://global/skin/icons/swap-horizontal-20.svg", run: swap },
        ]
      : [{ id: "split", title: "Split view", words: ["split", "split view"], hint: "This tab and another, side by side", shortcut: shortcutLabel(SPLIT), icon: "chrome://browser/skin/split-view-right-16.svg", run: split }];
  });

  onShortcut(SPLIT, split);
  onShortcut(UNSPLIT, unsplit);
  onShortcut(SWAP, swap);
  onShortcut(GO_LEFT, () => moveFocus(-1));
  onShortcut(GO_RIGHT, () => moveFocus(1));
})();
