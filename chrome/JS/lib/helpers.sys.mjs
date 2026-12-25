// Small tools the scripts share. A script picks the ones it needs at its top:
//
//   const { html, onShortcut } = ChromeUtils.importESModule(
//     "chrome://userscripts/content/lib/helpers.sys.mjs"
//   ).helpersFor(window);

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { PrivateBrowsingUtils } from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";

const IS_MAC = AppConstants.platform == "macosx";
const IS_WINDOWS = AppConstants.platform == "win";

// ---------- Keyboard shortcuts ----------
// Written as "Ctrl+Alt+A", "Ctrl+Shift+=" and so on. On a Mac, Ctrl means Cmd and Alt
// means Option. The last part is a letter, a number, one of  - = \  or Left / Right.

const KEYS = { "-": "Minus", "=": "Equal", "\\": "Backslash", Left: "ArrowLeft", Right: "ArrowRight" };

function matches(event, shortcut) {
  const parts = shortcut.split("+");
  const key = parts.pop();
  const code = KEYS[key] ?? (/^\d$/.test(key) ? `Digit${key}` : `Key${key}`);
  if (event.code != code || event.shiftKey != parts.includes("Shift")) return false;
  const main = IS_MAC ? event.metaKey : event.ctrlKey;
  if (!parts.includes("Alt")) return main && !event.altKey;
  // On Windows with keyboards like UK English, Ctrl+Alt is AltGr: where that types a
  // letter (Ctrl+Alt+A is "á"), Firefox reports AltGr instead of Ctrl and Alt
  return (main && event.altKey) || (IS_WINDOWS && event.getModifierState("AltGraph"));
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

function copyText(text) {
  Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(text);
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
    window.addEventListener("keydown", event => {
      if (!matches(event, shortcut) || run(event) === false) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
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
    addCommands,
    addToTabMenu,
    addResultSource,
    // keyboard
    onShortcut,
    shortcutLabel,
    // animations
    cssValue,
    cssTime,
    motionSpeed,
    // addresses, settings, pictures
    siteOf,
    readList,
    copyText,
    pictureOfPage,
  };
}
