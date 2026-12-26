// ==UserScript==
// @name           Videos that pop out by themselves
// @description    Leave a tab with a video playing and it goes on in the floating player; come
//                 back and it's in the page again. Firefox does that itself. It's turned on in
//                 user.js: "media.videocontrols.picture-in-picture.enable-when-switching-tabs.enabled"
//                 This makes it work in split view too, whichever side you leave from or come
//                 back to.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { PictureInPicture } = ChromeUtils.importESModule(
    "moz-src:///toolkit/components/pictureinpicture/PictureInPicture.sys.mjs"
  );

  const otherSides = tab => (tab?.splitview?.tabs ?? []).filter(other => other != tab);

  gBrowser.tabContainer.addEventListener("TabSelect", ({ target, detail }) => {
    for (const tab of detail?.previousTab?.splitview?.tabs ?? []) left.add(tab);
    if (left.size) checkSoon(MAX_CHECKS);

    // Back in a split: you can see its other side again, so its video goes back in too.
    // Only from a player that opened by itself, not one you opened
    for (const tab of otherSides(target)) {
      const actorRef = PictureInPicture.weakAutoPipBrowserToParent?.get(tab.linkedBrowser);
      if (actorRef) PictureInPicture.closeSinglePipWindow({ reason: "Foregrounded", actorRef });
    }
  });

  // ---------- Leaving a split ----------
  // Firefox only tells the side you were on that it's hidden now, so a video on the other side
  // didn't pop out. This applies Firefox's own rule to both. While it's busy changing tabs it
  // still counts them as showing, so ask again until it's done.

  const CHECK_MS = 400;
  const MAX_CHECKS = 8;
  const left = new Set(); // the tabs of splits you've just left
  let timer = 0;

  function check() {
    for (const tab of left) {
      const isThere = tab.isConnected && !tab.closing && !tab.hasAttribute("pending");
      const browser = isThere ? tab.linkedBrowser : null;
      if (browser?.docShellIsActive && !gBrowser.splitViewBrowsers.includes(browser)) {
        if (gBrowser.shouldActivateDocShell(browser)) continue; // still showing, or in the player
        browser.docShellIsActive = false;
      }
      left.delete(tab);
    }
  }

  function checkSoon(times) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      check();
      if (left.size && times > 1) checkSoon(times - 1);
      else left.clear();
    }, CHECK_MS);
  }

  window.addEventListener("TabSwitchDone", check);
  window.addEventListener("unload", () => clearTimeout(timer), { once: true });
})();
