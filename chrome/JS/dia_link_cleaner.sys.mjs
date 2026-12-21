/* Link cleaner: takes tracking junk out of a link (utm_source=..., fbclid=..., YouTube's
   si=..., and so on), keeping everything the page needs. Used by link_cleaner.uc.js
   (address bar and right-click > Copy Link) and copy_link.uc.js (Ctrl+Shift+C).

   First Firefox's own list (the one behind its "Copy Clean Link"), then the extras
   below. Turn it off with the "dia.clean-links" setting (false). */

import { BrowserUtils } from "resource://gre/modules/BrowserUtils.sys.mjs";

// Removed on every site
const EVERYWHERE = [
  /^utm_/i, /^(fb|g|d|ms|y|tt)clid$/i, /^(g|w)braid$/i, /^_ga$/i, /^_gl$/i,
  /^mc_(cid|eid)$/i, /^igsh(id)?$/i, /^_hs(enc|mi)$/i, /^mkt_tok$/i, /^oly_(anon|enc)_id$/i,
  /^vero_(conv|id)$/i, /^ref_(src|url)$/i, /^__s$/i, /^s_cid$/i, /^trk$/i, /^trkCampaign$/i,
  /^spm$/i, /^share_source$/i, /^campaign_id$/i, /^ad_id$/i,
];

// Removed only on these sites (where they are tracking, not part of the page)
const BY_SITE = [
  [/(^|\.)(youtube\.com|youtu\.be)$/, ["si", "feature", "pp", "embeds_referring_euri", "source_ve_path"]],
  [/(^|\.)(spotify\.com)$/, ["si", "context", "nd", "dlsi"]],
  [/(^|\.)(x\.com|twitter\.com)$/, ["s", "t", "ref_src", "ref_url"]],
  [/(^|\.)instagram\.com$/, ["igsh", "igshid", "img_index"]],
  [/(^|\.)tiktok\.com$/, ["_t", "_r", "is_from_webapp", "sender_device", "is_copy_url", "share_app_id", "share_link_id"]],
  [/(^|\.)reddit\.com$/, ["share_id", "rdt"]],
  [/(^|\.)(amazon\.[a-z.]+)$/, ["ref", "ref_", "pd_rd_w", "pd_rd_wg", "pd_rd_r", "pd_rd_i", "pf_rd_p", "pf_rd_r", "content-id", "linkCode", "tag", "crid", "sprefix", "qid", "sr", "dib", "dib_tag"]],
  [/(^|\.)linkedin\.com$/, ["trackingId", "refId", "lipi", "trk", "originalSubdomain"]],
  [/(^|\.)facebook\.com$/, ["mibextid", "rdid", "sfnsn"]],
];

export function enabled() {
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
  const siteKeys = BY_SITE.filter(([site]) => site.test(host)).flatMap(([, keys]) => keys);
  for (const key of [...new Set(url.searchParams.keys())]) {
    if (EVERYWHERE.some(re => re.test(key)) || siteKeys.includes(key)) {
      url.searchParams.delete(key);
      removed = true;
    }
  }
  // Amazon also hides tracking in the path: /dp/B0XXXX/ref=sr_1_3
  if (/(^|\.)amazon\.[a-z.]+$/.test(host) && /\/ref=[^/]*$/.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/ref=[^/]*$/, "");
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

/** True when cleanLink() would change this link. */
export function isTracked(text) {
  return cleanLink(text) !== text;
}
