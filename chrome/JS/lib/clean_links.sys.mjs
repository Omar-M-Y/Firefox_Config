/* Link cleaner: takes tracking junk out of a link (utm_source=..., fbclid=..., YouTube's
   si=..., and so on), keeping everything the page needs. Used by links_clean.uc.js
   (address bar and right-click > Copy Link) and links_copy.uc.js (Ctrl+Shift+C).

   First Firefox's own list (the one behind its "Copy Clean Link"), then the extras
   below. Turn it off with the "dia.clean-links" setting (false). */

import { BrowserUtils } from "resource://gre/modules/BrowserUtils.sys.mjs";

// Removed on every site
const EVERYWHERE = [
  /^utm_/i, /^(fb|g|d|ms|y|tt)clid$/i, /^(g|w)braid$/i, /^_ga$/i, /^_gl$/i,
  /^mc_(cid|eid)$/i, /^igsh(id)?$/i, /^_hs(enc|mi)$/i, /^mkt_tok$/i, /^oly_(anon|enc)_id$/i,
  /^vero_(conv|id)$/i, /^ref_(src|url)$/i, /^__s$/i, /^s_cid$/i, /^trk$/i, /^trkCampaign$/i,
  /^spm$/i, /^share_source$/i,
];

const AMAZON = /(^|\.)amazon\.(com|co\.uk|de|fr|it|es|ca|co\.jp|in|com\.au|com\.br|com\.mx|nl|se|pl|sg|ae|sa|eg|com\.tr|com\.be|ie|co\.za)$/;

// Removed only on these sites (where they are tracking, not part of the page)
const BY_SITE = [
  [/(^|\.)(youtube\.com|youtu\.be)$/, ["si", "feature", "pp", "embeds_referring_euri", "source_ve_path"]],
  [/(^|\.)(spotify\.com)$/, ["si", "context", "nd", "dlsi"]],
  [/(^|\.)(x\.com|twitter\.com)$/, ["s", "t"]],
  [/(^|\.)tiktok\.com$/, ["_t", "_r", "is_from_webapp", "sender_device", "is_copy_url", "share_app_id", "share_link_id"]],
  [/(^|\.)reddit\.com$/, ["share_id", "rdt"]],
  [AMAZON, ["ref", "ref_", "pd_rd_w", "pd_rd_wg", "pd_rd_r", "pd_rd_i", "pf_rd_p", "pf_rd_r", "content-id", "linkCode", "tag", "crid", "sprefix", "qid", "sr", "dib", "dib_tag"]],
  [/(^|\.)linkedin\.com$/, ["trackingId", "refId", "lipi", "originalSubdomain"]],
  [/(^|\.)facebook\.com$/, ["mibextid", "rdid", "sfnsn"]],
];

function enabled() {
  return Services.prefs.getBoolPref("dia.clean-links", true);
}

/**
 * Returns the link without tracking parameters, or the same text when there's nothing
 * to remove (or it isn't a web link). `text` is a link as text.
 */
export function cleanLink(text) {
  if (!enabled() || typeof text != "string") return text;
  const trimmed = text.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return text;

  let uri;
  try {
    uri = Services.io.newURI(trimmed);
  } catch (e) {
    return text;
  }
  if (!uri.query && !/\/ref=/.test(uri.filePath)) return text;

  // Firefox's own list
  const before = uri.spec;
  try {
    uri = BrowserUtils.getExposableURI(uri, { stripTracking: true });
  } catch (e) {}
  let removed = uri.spec != before;

  let url;
  try {
    url = new URL(uri.spec);
  } catch (e) {
    return text;
  }
  const host = url.hostname.toLowerCase();
  const siteKeys = new Set(
    BY_SITE.filter(([site]) => site.test(host)).flatMap(([, keys]) => keys.map(k => k.toLowerCase()))
  );
  // Filter raw query segments directly so untouched parameters keep their exact encoding
  if (url.search.length > 1) {
    const kept = [];
    let queryChanged = false;
    for (const part of url.search.slice(1).split("&")) {
      const eq = part.indexOf("=");
      const rawKey = eq < 0 ? part : part.slice(0, eq);
      let key = rawKey;
      try {
        key = decodeURIComponent(rawKey.replace(/\+/g, " "));
      } catch (e) {}
      if (EVERYWHERE.some(re => re.test(key)) || siteKeys.has(key.toLowerCase())) {
        queryChanged = true;
      } else {
        kept.push(part);
      }
    }
    if (queryChanged) {
      url.search = kept.length ? `?${kept.join("&")}` : "";
      removed = true;
    }
  }
  // Amazon also hides tracking in the path: /dp/B0XXXX/ref=sr_1_3
  if (AMAZON.test(host) && /\/ref=[^/]*\/?$/.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/ref=[^/]*\/?$/, "");
    removed = true;
  }
  if (!removed) return text;

  let cleaned = url.href;
  // Show it the way the address bar does (readable letters instead of %-codes)
  try {
    cleaned = Services.io.newURI(cleaned).displaySpec;
  } catch (e) {}
  return cleaned;
}

/**
 * Patches nsContextMenu.prototype.copyLink once from this shared module realm so
 * right-click > Copy Link cleans links without pinning any browser window compartment.
 */
export function patchContextMenuCopyLink() {
  const { nsContextMenu } = ChromeUtils.importESModule("chrome://browser/content/nsContextMenu.sys.mjs");
  const proto = nsContextMenu.prototype;
  if (proto.__diaCleanCopy) return;
  const copyLink = proto.copyLink;
  proto.copyLink = function (url) {
    const target = url !== undefined ? url : this.linkURL;
    let link = target;
    try {
      link = cleanLink(target);
    } catch (e) {
      console.error("[Clean links]", e);
    }
    return copyLink.call(this, link);
  };
  proto.__diaCleanCopy = true;
}
