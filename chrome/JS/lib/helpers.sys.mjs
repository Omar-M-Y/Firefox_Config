// Small tools the scripts share. A script picks the ones it needs at its top:
//
//   const { html, onShortcut } = ChromeUtils.importESModule(
//     "chrome://userscripts/content/lib/helpers.sys.mjs"
//   ).helpersFor(window);

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { FileUtils } from "resource://gre/modules/FileUtils.sys.mjs";
import { PrivateBrowsingUtils } from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";

const IS_MAC = AppConstants.platform == "macosx";
const IS_WINDOWS = AppConstants.platform == "win";

// ---------- Keyboard shortcuts ----------
// Written as "Ctrl+Alt+A", "Ctrl+Alt+=" and so on. On a Mac, Ctrl means Cmd and Alt
// means Option. The last part is a letter, a number, one of  - = \  or Left / Right.

const KEYS = { "-": "Minus", "=": "Equal", "\\": "Backslash", Left: "ArrowLeft", Right: "ArrowRight" };

function matches(event, shortcut, held) {
  const parts = shortcut.split("+");
  const key = parts.pop();
  const code = KEYS[key] ?? (/^\d$/.test(key) ? `Digit${key}` : `Key${key}`);
  // On UK and other European keyboards, \ is a key of its own next to the left Shift
  const otherBackslash = key == "\\" && event.code == "IntlBackslash" && (event.key == "\\" || event.key == "|");
  if ((event.code != code && !otherBackslash) || event.shiftKey != parts.includes("Shift")) return false;
  const main = IS_MAC ? event.metaKey : event.ctrlKey;
  if (!parts.includes("Alt")) return main && !event.altKey;
  // On Windows with keyboards like UK English, Ctrl+Alt is AltGr: where that types a
  // letter (Ctrl+Alt+A is "á"), Firefox reports AltGr instead of Ctrl and Alt. With the
  // AltGr key itself you do mean the letter
  if (held.altGr && !held.ctrl) return false;
  return (main && event.altKey) || (IS_WINDOWS && event.getModifierState("AltGraph"));
}

/** Which of these keys are down in a window: { ctrl, altGr }. */
function heldKeys(window) {
  if (window.diaHeldKeys) return window.diaHeldKeys;
  const held = (window.diaHeldKeys = { ctrl: false, altGr: false });
  let ctrlAt = 0;
  const note = (event, down) => {
    if (event.key == "Control") {
      held.ctrl = down;
      if (down && !event.repeat) ctrlAt = event.timeStamp;
    } else if (IS_WINDOWS && event.code == "AltRight") {
      held.altGr = down;
      // Windows sends a Ctrl of its own just before AltGr: not one you're holding
      if (down && event.timeStamp - ctrlAt < 20) held.ctrl = false;
    }
  };
  window.addEventListener("keydown", event => note(event, true), true);
  window.addEventListener("keyup", event => note(event, false), true);
  window.addEventListener("deactivate", () => (held.ctrl = held.altGr = false)); // let go elsewhere
  return held;
}

/** The shortcut as shown in menus: "Ctrl+Alt+A", or "⌥⌘A" on a Mac. */
function shortcutLabel(shortcut) {
  if (!IS_MAC) return shortcut;
  const parts = shortcut.split("+");
  const key = parts.pop();
  return (parts.includes("Alt") ? "⌥" : "") + (parts.includes("Shift") ? "⇧" : "") + "⌘" + key;
}

// ---------- Settings (about:config) ----------

/** A setting that holds a list, or [] when it's empty or damaged. */
export function readList(pref) {
  try {
    const list = JSON.parse(Services.prefs.getStringPref(pref, "[]"));
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

// ---------- Addresses ----------

/** "https://www.example.com/page" -> "example.com"; "" when it isn't a web page. */
function siteOf(address) {
  try {
    const uri = typeof address == "string" ? Services.io.newURI(address) : address;
    return /^https?$/.test(uri.scheme) ? uri.displayHost.replace(/^www\./, "") : "";
  } catch (e) {
    return "";
  }
}

/** The address of the page in a browser. In reading mode, the page's own instead of
    "about:reader?url=..." */
function pageAddress(browser) {
  const address = browser.currentURI?.displaySpec ?? "";
  const [, article] = address.match(/^about:reader\?url=([^&]+)/) ?? [];
  return article ? decodeURIComponent(article) : address;
}

/**
 * In a "dragstart" event: drags a file, as if it came from its folder. False, and no
 * dragging, when the file isn't there any more.
 */
function dragFile(event, path) {
  const file = new FileUtils.File(path);
  if (!file.exists()) {
    event.preventDefault();
    return false;
  }
  // Only the file itself. Its address (text/uri-list) would show websites your folders
  event.dataTransfer.mozSetDataAt("application/x-moz-file", file, 0);
  event.dataTransfer.effectAllowed = "copyMove";
  return true;
}

function copyText(text) {
  Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(text);
}

/**
 * A normal web search for what's typed in the address bar, as a row in its list. Firefox
 * drops its own when a script's row comes first. index: its place, 0 is the first row.
 */
function webSearchRow(queryContext, index) {
  const { UrlbarSearchUtils } = ChromeUtils.importESModule(
    "moz-src:///browser/components/urlbar/UrlbarSearchUtils.sys.mjs"
  );
  const { UrlbarResult } = ChromeUtils.importESModule("chrome://browser/content/urlbar/UrlbarResult.mjs");
  const { UrlbarShared } = ChromeUtils.importESModule("chrome://browser/content/urlbar/UrlbarShared.mjs");
  const engine = UrlbarSearchUtils.getDefaultEngine(queryContext.isPrivate);
  if (!engine) return null;
  const query = queryContext.searchString.trim();
  return new UrlbarResult({
    type: UrlbarShared.RESULT_TYPE.SEARCH,
    source: UrlbarShared.RESULT_SOURCE.SEARCH,
    suggestedIndex: index,
    hideRowLabel: true, // no "Google suggestions" heading over it
    payload: { engine: engine.name, icon: UrlbarShared.ICON.SEARCH_GLASS, query, title: query },
  });
}

/**
 * A picture of the page in a browser, as a canvas; null when it isn't loaded.
 * area: the part of the page (null = what's on screen). scale: 0.5 = half size.
 */
async function pictureOfPage(browser, { scale, area = null, background = "white", maxHeight = Infinity }) {
  const page = browser?.browsingContext?.currentWindowGlobal;
  if (!page) return null;
  const bitmap = await page.drawSnapshot(area, scale, background);
  const canvas = browser.ownerDocument.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
  canvas.width = bitmap.width;
  canvas.height = Math.min(bitmap.height, maxHeight);
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  bitmap.close?.();
  return canvas;
}

// ---------- For one window ----------

export function helpersFor(window) {
  const { document } = window;
  const root = document.documentElement;

  // Making elements. props: a class name, or { attribute: value, onclick: function }
  function fill(element, props, children) {
    if (typeof props == "string") props = props ? { class: props } : {};
    for (const [name, value] of Object.entries(props)) {
      if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
      else element.setAttribute(name, value);
    }
    element.append(...children.filter(child => child != null));
    return element;
  }
  /** An ordinary (web) element: html("div", "my-class", child, "text") */
  const html = (tag, props = "", ...children) =>
    fill(document.createElementNS("http://www.w3.org/1999/xhtml", tag), props, children);
  /** One of Firefox's own (menuitem, panel, toolbarbutton): xul("menuitem", { label: "Hi" }) */
  const xul = (tag, props = "", ...children) => fill(document.createXULElement(tag), props, children);

  /** Runs `run` when the window closes. */
  const onClose = run => window.addEventListener("unload", run, { once: true });

  /** Runs `run` once Firefox has finished setting up this window. */
  function whenReady(run) {
    if (window.gBrowserInit?.delayedStartupFinished) {
      run();
      return;
    }
    const topic = "browser-delayed-startup-finished";
    const observer = subject => {
      if (subject?.document !== document) return;
      Services.obs.removeObserver(observer, topic);
      run();
    };
    Services.obs.addObserver(observer, topic);
  }

  /** Runs `run` when the shortcut is pressed. Return false from it to leave the key alone. */
  function onShortcut(shortcut, run) {
    const held = heldKeys(window);
    window.addEventListener("keydown", event => {
      if (!matches(event, shortcut, held) || run(event) === false) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }

  /**
   * The place at the top of the page where small messages go: "Link copied", "Tab closed,
   * Undo", "110%". Call it each time one shows, so it's in the middle of the page as it is
   * now. In a split view that's the side you're on, below its toolbar; click in the other
   * side and they go there. (Styles: styles/page/message.css.)
   */
  function topMessages() {
    let messages = document.getElementById("dia-messages");
    if (!messages) {
      messages = html("div", { id: "dia-messages" });
      root.append(messages);
      // While one shows, it keeps to the page: another tab or side, the find bar, and the
      // page getting another size (the window, or a split view opening or closing)
      messages.follow = () => {
        if (messages.querySelector(":scope > [show]")) topMessages();
        else messages.pageSize.disconnect();
      };
      messages.pageSize = new window.ResizeObserver(messages.follow);
      window.gBrowser?.tabContainer.addEventListener("TabSelect", messages.follow);
      for (const type of ["findbaropen", "findbarclose"]) window.addEventListener(type, messages.follow);
    }
    const browser = window.gBrowser?.selectedBrowser;
    let page = browser?.getBoundingClientRect();
    if (!page?.height) page = document.getElementById("tabbrowser-tabbox").getBoundingClientRect();
    const middle = page.left + page.width / 2;
    let top = page.top + 16;

    // Below the find bar where there's no room beside it
    const container = browser?.closest(".browserContainer");
    const findBar = container?.querySelector(":scope > findbar:not([hidden])");
    if (findBar) {
      const bar = findBar.getBoundingClientRect();
      const HALF_A_MESSAGE = 110;
      if (bar.left < middle + HALF_A_MESSAGE) top = Math.max(top, page.top + findBar.offsetTop + findBar.offsetHeight + 8);
    }
    messages.style.left = middle + "px";
    messages.style.top = top + "px";

    if (browser && messages.page != browser) {
      messages.pageSize.disconnect();
      messages.page = browser;
    }
    if (browser) messages.pageSize.observe(browser); // (again: no effect)
    return messages;
  }

  /** Words at the top of the page for a moment, like "Link copied". */
  function showMessage(text) {
    const messages = topMessages();
    let message = document.getElementById("dia-message");
    if (!message) {
      message = html("div", { id: "dia-message", role: "status" });
      messages.append(message);
    }
    message.textContent = text;
    message.setAttribute("show", "");
    window.clearTimeout(message.hideTimer);
    message.hideTimer = window.setTimeout(() => message.removeAttribute("show"), 1400);
  }

  /** The place in the bottom corner where cards go (downloads, screenshots). */
  function cornerCards() {
    let cards = document.getElementById("dia-downloads");
    if (!cards) {
      cards = html("div", { id: "dia-downloads", role: "region", "aria-label": "Downloads and screenshots" });
      root.append(cards);
    }
    return cards;
  }

  /** Closes a tab without "Tab closed, Undo" (tabs_undo.uc.js): for closing one by script. */
  function closeQuietly(tab, options) {
    tab.diaClosedQuietly = true;
    window.gBrowser.removeTab(tab, options);
    // The page asked "Leave this site?" and you stayed: it's an ordinary tab again
    if (!tab.closing) tab.diaClosedQuietly = false;
  }

  const cssValue = name => window.getComputedStyle(root).getPropertyValue(name).trim();

  /** An animation time from styles/settings.css in milliseconds: cssTime("--dur-ui") */
  function cssTime(name) {
    // "180ms", or "calc(180ms * 1)" with the speed of all animations
    const numbers = cssValue(name).match(/[\d.]+/g) ?? [0];
    return numbers.reduce((total, number) => total * number, 1);
  }

  /** The speed of all animations (--dia-motion): 1 = normal, 0 = none. */
  function motionSpeed() {
    const speed = parseFloat(cssValue("--dia-motion"));
    return speed >= 0 ? speed : 1;
  }

  /**
   * Adds commands to the command bar. `commands` returns a list, asked for each time:
   *   { id, title, words: ["what", "you type"], hint, shortcut, icon, color, run }
   */
  const addCommands = commands => (window.diaCommands ??= []).push(commands);

  /**
   * Adds items to a tab's right-click menu. They go at the end, under one shared line:
   * Firefox 162 lays this menu out in fixed sections and breaks when something is added
   * in the middle.
   */
  function addToTabMenu(...items) {
    const menu = document.getElementById("tabContextMenu");
    if (!menu) return;
    if (!document.getElementById("dia-tab-menu-separator")) {
      menu.append(xul("menuseparator", { id: "dia-tab-menu-separator" }));
    }
    menu.append(...items);
  }

  /**
   * Adds a source of results to the address bar. There is one for all windows: it belongs
   * to the window that added it, and when that closes another open window adds its own.
   */
  function addResultSource(name, create) {
    const { ProvidersManager } = ChromeUtils.importESModule(
      "moz-src:///browser/components/urlbar/UrlbarProvidersManager.sys.mjs"
    );
    const manager = ProvidersManager.getInstanceForSap("urlbar");
    const topic = `dia-result-source-gone-${name}`;
    const add = () => {
      try {
        if (manager.providers.some(provider => provider.name == name)) return;
        const provider = create();
        manager.registerProvider(provider);
        onClose(() => {
          try {
            manager.unregisterProvider(provider);
          } catch (e) {}
          Services.obs.notifyObservers(null, topic);
        });
      } catch (e) {
        console.error(`[Address bar] couldn't add ${name}:`, e);
      }
    };
    Services.obs.addObserver(add, topic);
    onClose(() => Services.obs.removeObserver(add, topic));
    add();
  }

  return {
    // this window
    isMini: window.name.startsWith("littlefox-"), // Little Firefox (window_mini.uc.js)
    isPrivate: PrivateBrowsingUtils.isWindowPrivate(window),
    whenReady,
    onClose,
    // making things
    html,
    xul,
    showMessage,
    topMessages,
    cornerCards,
    closeQuietly,
    addCommands,
    addToTabMenu,
    addResultSource,
    webSearchRow,
    // keyboard
    onShortcut,
    shortcutLabel,
    // animations
    cssValue,
    cssTime,
    motionSpeed,
    // addresses, settings, pictures
    siteOf,
    pageAddress,
    readList,
    copyText,
    dragFile,
    pictureOfPage,
  };
}
