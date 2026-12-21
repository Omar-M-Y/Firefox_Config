// ==UserScript==
// @name           Keep the tab counter
// @description    The tab counter at the left of the tab bar (dia_tabs.css) is drawn on
//                 Firefox's "List all tabs" button, which must sit in the tab bar after
//                 the tabs. Firefox sometimes drops that button from the layout (layout
//                 changes in updates, switching tab layouts), which makes the counter
//                 disappear; this puts it back on start-up.
// ==/UserScript==

(function () {
  if (!window.gBrowser || !window.CustomizableUI) return;
  if (document.documentElement.getAttribute("littlefox") == "true") return;

  function restore() {
    try {
      const area = CustomizableUI.AREA_TABSTRIP;
      const placement = CustomizableUI.getPlacementOfWidget("alltabs-button");
      const tabs = CustomizableUI.getPlacementOfWidget("tabbrowser-tabs");
      if (!tabs || tabs.area != area) return; // vertical tabs or a custom layout: leave it
      if (placement?.area == area && placement.position > tabs.position) return; // all good
      CustomizableUI.addWidgetToArea("alltabs-button", area, tabs.position + 1);
      console.log("[Tab counter] put the List all tabs button back in the tab bar");
    } catch (e) {
      console.error("[Tab counter]", e);
    }
  }

  if (window.gBrowserInit?.delayedStartupFinished) restore();
  else {
    const observer = subject => {
      if (subject === window || subject?.document === document) {
        Services.obs.removeObserver(observer, "browser-delayed-startup-finished");
        restore();
      }
    };
    Services.obs.addObserver(observer, "browser-delayed-startup-finished");
  }
})();
