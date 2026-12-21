// ==UserScript==
// @name           Clean links on copy
// @description    Copied links come out without tracking junk (utm_source=..., fbclid=...,
//                 YouTube's si=..., Amazon's ref=... and so on):
//                 - copying the whole address from the address bar
//                 - right-click a link on a page > Copy Link
//                 - Ctrl+Shift+C (copy_link.uc.js; its bubble says "Clean link copied"
//                   when it removed something)
//                 Only the tracking bits go; the page the link opens stays the same. The
//                 cleaning rules are in dia_link_cleaner.sys.mjs. Turn it off with the
//                 "dia.clean-links" setting (false) in about:config / user.js.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { cleanLink } = ChromeUtils.importESModule("chrome://userscripts/content/dia_link_cleaner.sys.mjs");

  // ---------- Address bar ----------
  // Firefox asks this for the text to copy; only a whole web address is cleaned, a
  // part you selected is left as it is.
  const urlbar = window.gURLBar;
  if (urlbar && typeof urlbar._getSelectedValueForClipboard == "function") {
    const original = urlbar._getSelectedValueForClipboard;
    urlbar._getSelectedValueForClipboard = function (...args) {
      const value = original.apply(this, args);
      try {
        return cleanLink(value);
      } catch (e) {
        console.error("[Clean links]", e);
        return value;
      }
    };
  }

  // ---------- Right-click > Copy Link ----------
  // (one menu for every window, so it's changed once)
  try {
    const { nsContextMenu } = ChromeUtils.importESModule("chrome://browser/content/nsContextMenu.sys.mjs");
    const proto = nsContextMenu.prototype;
    if (!proto.__diaCleanCopy) {
      const copyLink = proto.copyLink;
      proto.copyLink = function (url = this.linkURL) {
        let link = url;
        try {
          link = cleanLink(url);
        } catch (e) {
          console.error("[Clean links]", e);
        }
        return copyLink.call(this, link);
      };
      proto.__diaCleanCopy = true;
    }
  } catch (e) {
    console.error("[Clean links] couldn't change Copy Link:", e);
  }
})();
