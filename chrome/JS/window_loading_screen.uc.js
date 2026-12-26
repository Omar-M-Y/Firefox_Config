// ==UserScript==
// @name           Loading screen
// @description    Lifts the loading screen (styles/windows/loading-screen.css) once this window is ready
//                 and drawn in its final colours. Adaptive Tab Bar Colour only starts
//                 after the window is ready and then repaints it, so while that
//                 extension is on, the screen waits until its colours have arrived and
//                 settled (at most MAX_WAIT_MS), instead of showing Firefox's own light
//                 colours for a moment. In a private window it only waits if you let that
//                 extension run in private windows.
// ==/UserScript==

(function () {
  const root = document.documentElement;
  if (root.id != "main-window") return;
  const { whenReady, onClose, isPrivate } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const ADAPTIVE_ID = "ATBC@EasonWong"; // Adaptive Tab Bar Colour
  const SETTLE_MS = 150; // no more colour changes for this long = done
  const MAX_WAIT_MS = 2500; // lift by then whatever happens

  let lifted = false;
  let observer = null;
  let settleTimer = null;
  let maxTimer = null;

  function cleanup() {
    clearTimeout(settleTimer);
    clearTimeout(maxTimer);
    settleTimer = null;
    maxTimer = null;
    observer?.disconnect();
    observer = null;
  }

  function lift() {
    if (lifted) return;
    lifted = true;
    cleanup();
    // two frames, so the final colours have been painted under the screen
    requestAnimationFrame(() => requestAnimationFrame(() => root.setAttribute("dia-ready", "")));
  }

  onClose(cleanup);

  async function adaptiveIsOn() {
    try {
      if (isPrivate && !WebExtensionPolicy.getByID(ADAPTIVE_ID)?.privateBrowsingAllowed) return false;
      const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
      const addon = await AddonManager.getAddonByID(ADAPTIVE_ID);
      return !!addon?.isActive;
    } catch (e) {
      return false;
    }
  }

  function windowReady() {
    maxTimer = setTimeout(lift, MAX_WAIT_MS);

    // The extension paints the window as a theme: the window gets the extension's name as
    // its theme and the colours as style properties. Wait for that, then for the changes
    // to stop (it can repaint once more with the page's own colour).
    const painted = () => root.getAttribute("theme-effective-id") == ADAPTIVE_ID;
    const settle = () => {
      if (!painted() || lifted) return;
      clearTimeout(settleTimer);
      settleTimer = setTimeout(lift, SETTLE_MS);
    };
    observer = new MutationObserver(settle);
    observer.observe(root, { attributes: true, attributeFilter: ["theme-effective-id", "style"] });
    settle(); // already painted before this point

    // Without the extension there's nothing to wait for. (Asked last: Firefox's list of
    // add-ons can take a second or two to answer.)
    adaptiveIsOn().then(on => {
      if (on || lifted) return;
      lift();
    });
  }

  whenReady(windowReady);
})();
