// ==UserScript==
// @name           Tab sleep
// @description    Tabs you haven't looked at for a while (30 minutes by default) are put
//                 to sleep: Firefox unloads the page to free memory, but the tab stays
//                 in the tab bar, a little faded (styles/tabs/). Clicking it wakes it up
//                 and reloads the page where you left it.
//                 Never put to sleep: the tab you're on, pinned tabs, tabs playing sound,
//                 in picture-in-picture or on a call (camera, microphone, screen share),
//                 tabs showing next to the current one in split view, and pages with text
//                 you typed that couldn't be brought back (lib/typed_text.sys.mjs).
//                 Setting: "dia.sleep.minutes" in about:config / user.js (0 turns it off).
//                 To put a tab to sleep straight away, right-click it > Unload Tab
//                 (Firefox's own). It asks first if you'd lose text you typed.
//                 Sits between doing nothing and auto-archive (tabs_archive.uc.js), which
//                 closes tabs after 12 hours.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  const { typedIn, watchTyping } = ChromeUtils.importESModule("chrome://userscripts/content/lib/typed_text.sys.mjs");
  watchTyping(window);

  const PREF = "dia.sleep.minutes";
  const DEFAULT_MINUTES = 30;
  const CHECK_EVERY_MS = 2 * 60 * 1000;

  function onCall(tab) {
    try {
      const browser = tab.linkedBrowser;
      return !!(
        window.webrtcUI?.browserHasStreams(browser) ||
        browser.browsingContext?.currentWindowGlobal?.hasActivePeerConnections()
      );
    } catch (e) {
      return false;
    }
  }

  // In split view with the tab you're on
  function nextToCurrent(tab) {
    const wrapper = tab.closest?.("tab-split-view-wrapper");
    return !!wrapper && wrapper.contains(gBrowser.selectedTab);
  }

  function canSleep(tab, now, limit) {
    return (
      !tab.selected &&
      !tab.pinned &&
      tab.getAttribute("dia-pin") != "away" && // pinned in another space (tabs_spaces.uc.js)
      !tab.closing &&
      !tab.hasAttribute("pending") && // already asleep (or never loaded)
      tab.linkedBrowser?.isConnected &&
      !tab.soundPlaying &&
      !tab.pictureinpicture &&
      !tab.hasAttribute("busy") &&
      now - (tab.lastAccessed || now) > limit &&
      !nextToCurrent(tab) &&
      !onCall(tab)
    );
  }

  async function check() {
    const mins = Services.prefs.getIntPref(PREF, DEFAULT_MINUTES);
    if (mins <= 0) return;
    const now = Date.now();
    const limit = mins * 60 * 1000;
    let count = 0;
    for (const tab of [...gBrowser.tabs]) {
      if (!canSleep(tab, now, limit)) continue;
      try {
        if ((await typedIn(tab)).rich || !tab.isConnected || !canSleep(tab, now, limit)) continue;
        if (gBrowser.discardBrowser(tab)) count++;
      } catch (e) {
        console.error("[Tab sleep]", e);
      }
    }
    if (count) console.log(`[Tab sleep] put ${count} tab${count == 1 ? "" : "s"} to sleep`);
  }

  const timer = setInterval(check, CHECK_EVERY_MS);
  onClose(() => clearInterval(timer));

  // Right-click > Unload Tab
  const { explicitUnloadTabs } = gBrowser;
  gBrowser.explicitUnloadTabs = async function (tabs) {
    const typed = await Promise.all(tabs.map(typedIn));
    const losing = tabs.filter((tab, i) => typed[i].rich);
    if (losing.length) {
      const what = losing.length == 1 ? `"${losing[0].label}" has text you typed` : `${losing.length} tabs have text you typed`;
      if (!Services.prompt.confirm(window, "Unload tab", `${what}, and it will be lost. Unload anyway?`)) return undefined;
    }
    return explicitUnloadTabs.call(this, tabs);
  };
})();
