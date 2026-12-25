// Screenshot card: catches Firefox's screenshots. Used by screenshots_card.uc.js.
//
// Firefox's screenshot tool stays as it is up to the moment there's a picture. Then, instead
// of its preview (whole page, visible part) or its "Copied" bubble, the picture goes to
// window.diaScreenshotCard in the window it was taken in. If that isn't there, or something
// here fails, Firefox carries on its own way.
// Lives in a module so the change is made once and outlives any single window.

import { ScreenshotsUtils } from "moz-src:///browser/components/screenshots/ScreenshotsUtils.sys.mjs";

const cardFor = browser => (browser?.documentGlobal ?? browser?.ownerGlobal)?.diaScreenshotCard;

if (!ScreenshotsUtils.__diaCard) {
  ScreenshotsUtils.__diaCard = true;
  const { takeScreenshot, copyScreenshot, downloadScreenshotFromRegion, showCopiedConfirmationHint } =
    ScreenshotsUtils;

  // "Save full page" and "Save visible"
  ScreenshotsUtils.takeScreenshot = async function (browser, type) {
    const card = cardFor(browser);
    if (!card) return takeScreenshot.call(this, browser, type);
    let picture;
    try {
      this.closePanel(browser);
      this.closeOverlay(browser, { doNotResetMethods: true, highlightRegions: true });
      const area = await (type == "FullPage" ? this.fetchFullPageBounds(browser) : this.fetchVisibleBounds(browser));
      picture = await (await this.createCanvas(area, browser)).convertToBlob();
    } catch (e) {
      console.error("[Screenshot card] using Firefox's own preview:", e);
      return takeScreenshot.call(this, browser, type);
    }
    this.exit(browser);
    return card(picture, browser);
  };

  // A part of the page, with Copy ...
  ScreenshotsUtils.copyScreenshot = async function (picture, browser, ...rest) {
    await copyScreenshot.call(this, picture, browser, ...rest);
    if (picture) await cardFor(browser)?.(picture, browser, "copied");
  };
  ScreenshotsUtils.showCopiedConfirmationHint = function (browser) {
    if (!cardFor(browser)) showCopiedConfirmationHint.call(this, browser);
  };

  // ... or Download
  ScreenshotsUtils.downloadScreenshotFromRegion = async function (title, region, browser) {
    const card = cardFor(browser);
    if (!card) return downloadScreenshotFromRegion.call(this, title, region, browser);
    const picture = await (await this.createCanvas(region, browser)).convertToBlob();
    return card(picture, browser, "save");
  };
}
