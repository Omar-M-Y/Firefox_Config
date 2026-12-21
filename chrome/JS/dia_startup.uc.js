// ==UserScript==
// @name           Loading screen
// @description    Lifts the loading screen (dia_startup.css) once this window is ready
//                 and drawn in its final colours. Adaptive Tab Bar Colour only starts
//                 after the window is ready and then repaints it, so while that
//                 extension is on, the screen waits until its colours have arrived and
//                 settled (at most MAX_WAIT_MS), instead of showing Firefox's own light
//                 colours for a moment.
// ==/UserScript==

(function () {
  const root = document.documentElement;
  if (root.id != "main-window") return;

  const ADAPTIVE_ID = "ATBC@EasonWong"; // Adaptive Tab Bar Colour
  const SETTLE_MS = 150; // no more colour changes for this long = done
  const MAX_WAIT_MS = 2500; // lift by then whatever happens

  let lifted = false;
  function lift() {
    if (lifted) return;
    lifted = true;
    // two frames, so the final colours have been painted under the screen
    requestAnimationFrame(() => requestAnimationFrame(() => root.setAttribute("dia-ready", "")));
  }

  async function adaptiveIsOn() {
    try {
      const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
      const addon = await AddonManager.getAddonByID(ADAPTIVE_ID);
      return !!addon?.isActive;
    } catch (e) {
      return false;
    }
  }

  async function windowReady() {
    setTimeout(lift, MAX_WAIT_MS);
    if (!(await adaptiveIsOn())) return lift();

    // The extension paints the window as a theme: the window gets the "lwtheme"
    // attribute and the colours as style properties. Wait for that, then for the
    // changes to stop (it can repaint once more with the page's own colour).
    let settleTimer = null;
    const settled = () => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        observer.disconnect();
        lift();
      }, SETTLE_MS);
    };
    const observer = new MutationObserver(() => {
      if (root.hasAttribute("lwtheme")) settled();
    });
    observer.observe(root, { attributes: true, attributeFilter: ["lwtheme", "style"] });
    // Already painted before this point
    if (root.hasAttribute("lwtheme")) settled();
  }

  if (window.gBrowserInit?.delayedStartupFinished) {
    windowReady();
  } else {
    const observer = subject => {
      if (subject === window || subject?.document === document) {
        Services.obs.removeObserver(observer, "browser-delayed-startup-finished");
        windowReady();
      }
    };
    Services.obs.addObserver(observer, "browser-delayed-startup-finished");
  }
})();
