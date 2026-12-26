// ==UserScript==
// @name           Ctrl+Tab switcher
// @description    Ctrl+Tab shows your last used tabs as a row of page pictures, newest
//                 first. Keep Ctrl held and press Tab to move along (Shift+Tab to go
//                 back), let go to switch. A quick Ctrl+Tab just flips to the last tab.
//                 While it's open: click a picture to switch, middle-click it (or
//                 Ctrl+W) to close that tab. Only the current space's tabs are shown.
//                 It's Firefox's own switcher, turned on in user.js
//                 (browser.ctrlTab.sortByRecentlyUsed; false brings back plain
//                 left-to-right Ctrl+Tab; browser.ctrlTab.maxPreviews = most tabs shown).
//                 This script only changes what doesn't fit: it's centred in the Firefox
//                 window instead of the screen, has no "List all tabs" button, and
//                 Ctrl+Shift+Tab starts from the other end. Styles: styles/panels/tab-switcher.css.
// ==/UserScript==

(function () {
  const { cssTime, cssValue } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  const switcher = window.ctrlTab;
  if (!switcher || !window.gBrowser) return;
  for (const name of ["open", "_openPanel", "updatePreviews", "updatePreview", "showAllTabs"]) {
    if (typeof switcher[name] != "function") {
      console.error(`[Ctrl+Tab] ${name}() is missing, leaving Firefox's own switcher as it is`);
      return;
    }
  }

  // Sizes, matching styles/panels/tab-switcher.css
  const PICTURE = 190; // widest a picture gets
  const RATIO = 0.62; // its height compared to its width
  const CARD_PADDING = 8; // around each picture
  const PANEL_PADDING = 10;
  const TITLE = 28; // height of the line under the picture

  const columns = () => Math.max(1, switcher.previewColumnCount);
  const pictureWidth = () =>
    Math.max(80, Math.min(PICTURE, Math.floor((window.innerWidth * 0.94 - PANEL_PADDING * 2) / columns()) - CARD_PADDING * 2));
  // Firefox sets these from the size of the screen; these answers win
  Object.defineProperty(switcher, "canvasWidth", { configurable: true, get: pictureWidth, set() {} });
  Object.defineProperty(switcher, "canvasHeight", {
    configurable: true,
    get: () => Math.round(pictureWidth() * RATIO),
    set() {},
  });

  // In the middle of the window
  switcher._openPanel = function () {
    tabPreviewPanelHelper.opening(this);
    const rows = Math.ceil(this.tabPreviewCount / this.previewsPerRow);
    const width = columns() * (this.canvasWidth + CARD_PADDING * 2) + PANEL_PADDING * 2;
    const height = rows * (this.canvasHeight + TITLE + CARD_PADDING * 2) + PANEL_PADDING * 2;
    this.panel.style.width = `${width}px`;
    this.panel.openPopupAtScreen(
      window.mozInnerScreenX + (window.innerWidth - width) / 2,
      window.mozInnerScreenY + (window.innerHeight - height) / 2,
      false
    );
  };

  const updatePreviews = switcher.updatePreviews;
  switcher.updatePreviews = function (...args) {
    updatePreviews.apply(this, args);
    this.showAllButton.hidden = true;
  };

  // The site's icon in the middle, for tabs without a picture (asleep, not loaded yet)
  const updatePreview = switcher.updatePreview;
  switcher.updatePreview = function (preview, tab) {
    updatePreview.call(this, preview, tab);
    if (preview == this.showAllButton) return;
    const icon = tab?.image || "chrome://global/skin/icons/defaultFavicon.svg";
    preview.style.setProperty("--dia-tab-icon", `url("${CSS.escape(icon)}")`);
  };

  // Ctrl+Shift+Tab: Firefox opens its list of all tabs; open the switcher instead, on
  // the tab used longest ago
  const showAllTabs = switcher.showAllTabs;
  switcher.showAllTabs = function (from, ...rest) {
    if (from != "shift-tab") return showAllTabs.call(this, from, ...rest);
    const tabs = gBrowser.visibleTabs;
    if (tabs.length == 2) {
      gBrowser.selectedTab = tabs[tabs[0].selected ? 1 : 0];
    } else if (tabs.length > 2) {
      document.addEventListener("keyup", this, { mozSystemGroup: true }); // letting go of Ctrl
      this.open();
      if (this.tabPreviewCount > 0) {
        this._selectedIndex = this.tabPreviewCount - 1;
        const targetTab = this.selected?._tab ?? this.previews?.[this._selectedIndex]?._tab;
        if (targetTab) gBrowser.warmupTab?.(targetTab);
      }
    }
    return undefined;
  };

  // It grows a little from its middle as it opens. Set to the start before it's on screen,
  // so it isn't seen whole first
  let growing = null;
  switcher.panel.addEventListener("popupshowing", event => {
    growing?.cancel();
    growing = null;
    const duration = cssTime("--dur-panel");
    if (event.target != switcher.panel || !duration || window.gReduceMotion) return;
    growing = document.getElementById("ctrlTab-previews").animate(
      [{ scale: 0.97, opacity: 0 }, { opacity: 1, offset: 0.4 }, { scale: 1, opacity: 1 }],
      { duration, easing: cssValue("--spring-snappy") || "ease-out", fill: "backwards" }
    );
    growing.pause();
  });
  switcher.panel.addEventListener("popupshown", event => {
    if (event.target != switcher.panel) return;
    growing?.play();
  });
  switcher.panel.addEventListener("popuphidden", event => {
    if (event.target != switcher.panel) return;
    growing?.cancel();
    growing = null;
  });

  switcher.__dia = true; // for update_check.uc.js
})();
