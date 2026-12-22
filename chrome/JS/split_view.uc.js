// ==UserScript==
// @name           Split view shortcuts
// @description    Arc-style keyboard shortcuts for Firefox's own split view (Cmd on a Mac):
//                   Ctrl+Shift+=  split: the current tab and a new one side by side. The
//                                 new side lists your open tabs to pick from, or type
//                                 an address in the toolbar.
//                   Ctrl+Shift+-  unsplit: back to two separate tabs
//                   Ctrl+Shift+\  swap the two sides
//                   Ctrl+Alt+Left / Right  move between the two sides
//                 Delete this file to remove the shortcuts (split view itself stays).
// ==/UserScript==

(function () {
  "use strict";

  if (!window.gBrowser) {
    return;
  }

  function split() {
    const tab = gBrowser.selectedTab;
    if (!tab || tab.splitview) {
      return;
    }
    // Firefox's own "new split view" command: opens a tab listing your open tabs
    // beside the current one.
    BrowserCommands.addTabSplitView();
    if (gBrowser.selectedTab !== tab) {
      gURLBar.select();
    }
  }

  function unsplit() {
    gBrowser.selectedTab?.splitview?.unsplitTabs("keyboard_shortcut");
  }

  function swap() {
    gBrowser.selectedTab?.splitview?.reverseTabs("keyboard_shortcut");
  }

  // Selects the other side of the split (direction: -1 left, 1 right).
  function moveFocus(direction) {
    const tabs = gBrowser.selectedTab?.splitview?.tabs;
    if (!tabs || tabs.length < 2) {
      return false;
    }
    const index = tabs.indexOf(gBrowser.selectedTab);
    const target = tabs[index + direction];
    if (target) {
      gBrowser.selectedTab = target;
    }
    return true;
  }

  // Commands for the command bar (command_bar_commands.uc.js)
  const SHIFT = AppConstants.platform == "macosx" ? "⇧⌘" : "Ctrl+Shift+";
  (window.diaCommands ??= []).push(() =>
    gBrowser.selectedTab?.splitview
      ? [
          { id: "unsplit", title: "Unsplit", words: ["unsplit", "close split"], hint: "Back to two separate tabs", shortcut: SHIFT + "-", icon: "chrome://browser/skin/tabs.svg", run: unsplit },
          { id: "swap", title: "Swap sides", words: ["swap", "swap sides"], hint: "Switch the two sides of the split", shortcut: SHIFT + "\\", icon: "chrome://global/skin/icons/swap-horizontal-20.svg", run: swap },
        ]
      : [{ id: "split", title: "Split view", words: ["split", "split view"], hint: "This tab and another, side by side", shortcut: SHIFT + "=", icon: "chrome://browser/skin/split-view-right-16.svg", run: split }]
  );

  window.addEventListener(
    "keydown",
    (event) => {
      const accel = AppConstants.platform === "macosx" ? event.metaKey : event.ctrlKey;
      if (!accel) {
        return;
      }
      let handled = true;
      if (event.shiftKey && !event.altKey && event.code === "Equal") {
        split();
      } else if (event.shiftKey && !event.altKey && event.code === "Minus") {
        unsplit();
      } else if (event.shiftKey && !event.altKey && event.code === "Backslash") {
        swap();
      } else if (!event.shiftKey && event.altKey && event.code === "ArrowLeft") {
        handled = moveFocus(-1);
      } else if (!event.shiftKey && event.altKey && event.code === "ArrowRight") {
        handled = moveFocus(1);
      } else {
        handled = false;
      }
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true
  );
})();
