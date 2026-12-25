// ==UserScript==
// @name           Menus and panels roll down
// @description    A menu or panel rolls down from its top edge when it opens, like a blind:
//                 the box and everything in it, as one piece. Ctrl+Tab isn't a list, so that
//                 grows a little from its middle instead. Windows only: a Mac draws its own
//                 menus, and Firefox already animates panels there.
//                 Speed and curve: --dia-menu-time and --spring-settle in styles/settings.css.
//                 The look of the box: styles/panels/menus.css.
// ==/UserScript==

(function () {
  if (AppConstants.platform != "win") return;
  const { cssTime, cssValue } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  // These have an animation of their own, or have to stay still
  const SKIP =
    "#tab-preview-panel, #tabgroup-preview-panel, #tab-note-preview-panel, " +
    "#PopupAutoComplete, #ContentSelectDropdown > menupopup, " +
    "[animate='false']";

  // Cut off at the bottom: all of it, then nothing. The 20px leave room for the shadow.
  const ROLL_DOWN = {
    clipPath: ["inset(-20px -20px 100% -20px)", "inset(-20px -20px -20px -20px)"],
  };
  const GROW = [{ scale: 0.97, opacity: 0 }, { opacity: 1, offset: 0.4 }, { scale: 1, opacity: 1 }];

  const running = new WeakMap(); // menu or panel -> its animation

  function stop(popup) {
    running.get(popup)?.cancel();
    running.delete(popup);
    popup.removeAttribute("dia-motion");
  }

  // Before it opens: set to the start and wait there, so it isn't seen whole first
  function prepare(popup) {
    stop(popup);
    const duration = cssTime("--dia-menu-time");
    if (!duration || window.gReduceMotion) return;
    const isCtrlTab = popup.id == "ctrlTab-panel";
    const element = isCtrlTab
      ? document.getElementById("ctrlTab-previews")
      : popup.shadowRoot?.querySelector("[part~='content']"); // the box
    if (!element) return;
    const easing = cssValue(isCtrlTab ? "--spring-snappy" : "--spring-settle") || "ease-out";
    const animation = element.animate(isCtrlTab ? GROW : ROLL_DOWN, { duration, easing, fill: "backwards" });
    animation.pause();
    running.set(popup, animation);
    popup.setAttribute("dia-motion", "true");
  }

  const isPopup = popup =>
    (popup.localName == "menupopup" || popup.localName == "panel") && !popup.matches(SKIP);

  // Last in line, when other listeners have filled the menu or called it off
  document.addEventListener("popupshowing", event => {
    if (!event.defaultPrevented && isPopup(event.target)) prepare(event.target);
  }, { mozSystemGroup: true });
  document.addEventListener("popupshown", event => running.get(event.target)?.play(), true);
  document.addEventListener("popuphidden", event => {
    if (running.has(event.target)) stop(event.target);
  }, true);
})();
