// ==UserScript==
// @name           Floating sidebar helpers
// @description    styles/page/sidebar.css lets the sidebar float over the page. Firefox's own drag
//                 edge only works on a panel that sits beside the page, so this does the
//                 dragging (and the left/right arrow keys). Firefox remembers the width.
//                 It also stops the toolbar and tabs shrinking when the sidebar opens.
// ==/UserScript==

(function () {
  const edge = document.getElementById("sidebar-splitter");
  const panel = document.getElementById("sidebar-box");
  if (!edge || !panel) return;

  // Vertical tabs keep Firefox's normal sidebar
  const floating = () => !Services.prefs.getBoolPref("sidebar.verticalTabs", false);
  const width = () => panel.getBoundingClientRect().width;

  // In windows under about 1120px wide, Firefox makes the toolbar and tabs smaller while the
  // sidebar shows, to win back the space it takes. A floating sidebar takes no space.
  if (typeof gUIDensity == "object" && typeof gUIDensity._isSidebarLauncherCollapsed == "function") {
    const original = gUIDensity._isSidebarLauncherCollapsed;
    gUIDensity._isSidebarLauncherCollapsed = function () {
      return floating() ? false : original.call(this);
    };
    gUIDensity.update();
  }

  // +1 when moving right makes the panel wider
  const direction = () =>
    panel.getBoundingClientRect().left < edge.getBoundingClientRect().left ? 1 : -1;
  const resize = px => {
    panel.style.width = `${Math.round(Math.max(200, Math.min(px, window.innerWidth * 0.75)))}px`;
  };
  const save = () => {
    try {
      const px = Math.round(width());
      panel.style.width = `${px}px`;
      Services.xulStore.setValue(document.documentURI, panel.id, "width", String(px));
      Services.xulStore.setValue(document.documentURI, panel.id, "style", panel.getAttribute("style") || `width: ${px}px;`);
      window.SidebarController?.saveWidth?.();
      edge.dispatchEvent(new Event("command", { bubbles: true }));
    } catch (e) {}
  };

  let drag = null;

  edge.addEventListener("pointerdown", event => {
    if (event.button != 0 || !floating()) return;
    drag = { x: event.clientX, width: width(), direction: direction() };
    edge.setPointerCapture(event.pointerId);
  });
  edge.addEventListener("pointermove", event => {
    if (drag) resize(drag.width + (event.clientX - drag.x) * drag.direction);
  });
  for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) {
    edge.addEventListener(end, () => {
      if (!drag) return;
      drag = null;
      save();
    });
  }

  // Keeps Firefox's own dragging out of it
  edge.addEventListener("mousedown", event => {
    if (!floating()) return;
    event.stopImmediatePropagation();
    event.preventDefault();
  }, true);

  edge.addEventListener("keydown", event => {
    const step = { ArrowLeft: -10, ArrowRight: 10 }[event.key];
    if (!step || !floating()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    resize(width() + step * direction());
    save();
  }, true);
})();
