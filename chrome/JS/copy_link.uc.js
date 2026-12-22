// ==UserScript==
// @name           Copy link
// @description    Arc-style: Ctrl+Shift+C (Cmd+Shift+C on a Mac) copies the current page's
//                 address (without tracking junk, see link_cleaner.uc.js), and a small
//                 "Link copied" bubble appears over the page.
//                 (This takes the shortcut from Firefox's "pick an element" developer
//                 tool; F12 still opens the developer tools.) Delete this file to undo.
// ==/UserScript==

(function () {
  "use strict";

  if (!window.gBrowser) {
    return;
  }

  const XHTML = "http://www.w3.org/1999/xhtml";
  let bubble = null;
  let hideTimer = 0;

  function showBubble(text) {
    if (!bubble) {
      bubble = document.createElementNS(XHTML, "div");
      bubble.id = "dia-copy-link-bubble";
      Object.assign(bubble.style, {
        position: "fixed",
        zIndex: "1000",
        padding: "7px 14px",
        borderRadius: "999px",
        backgroundColor: "var(--toolbar-background-color)",
        color: "var(--toolbar-text-color)",
        boxShadow: "0 6px 20px rgb(0 0 0 / 0.35), 0 0 0 1px color-mix(in srgb, currentColor 12%, transparent)",
        font: "menu",
        fontWeight: "600",
        pointerEvents: "none",
        opacity: "0",
        translate: "-50% 6px",
        transition: "opacity 160ms ease, translate 160ms ease",
      });
      document.documentElement.append(bubble);
    }
    // Centred near the top of the page area
    const area = document.getElementById("tabbrowser-tabbox").getBoundingClientRect();
    bubble.style.left = area.left + area.width / 2 + "px";
    bubble.style.top = area.top + 16 + "px";
    bubble.textContent = text;
    // Restart the fade-in even if it's already showing
    bubble.style.opacity = "0";
    bubble.style.translate = "-50% 6px";
    bubble.getBoundingClientRect();
    bubble.style.opacity = "1";
    bubble.style.translate = "-50% 0";
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      bubble.style.opacity = "0";
      bubble.style.translate = "-50% 6px";
    }, 1400);
  }

  function copyLink() {
    const uri = gBrowser.selectedBrowser.currentURI;
    if (!uri || uri.spec === "about:blank") {
      return;
    }
    // Without tracking junk (link_cleaner.uc.js / dia_link_cleaner.sys.mjs)
    let link = uri.displaySpec;
    let cleaned = link;
    try {
      const { cleanLink } = ChromeUtils.importESModule("chrome://userscripts/content/dia_link_cleaner.sys.mjs");
      cleaned = cleanLink(link);
    } catch (e) {}
    Cc["@mozilla.org/widget/clipboardhelper;1"]
      .getService(Ci.nsIClipboardHelper)
      .copyString(cleaned);
    showBubble(cleaned != link ? "Clean link copied" : "Link copied");
  }

  // Command for the command bar (command_bar_commands.uc.js)
  (window.diaCommands ??= []).push(() => [{
    id: "copy-link",
    title: "Copy link",
    words: ["copy link", "copy url", "copy address"],
    hint: "Copy this page's address",
    shortcut: AppConstants.platform == "macosx" ? "⇧⌘C" : "Ctrl+Shift+C",
    icon: "chrome://global/skin/icons/link.svg",
    run: copyLink,
  }]);

  // Firefox's developer tools claim Ctrl+Shift+C ("pick an element") with a shortcut of
  // their own that runs first. Remove it, including when the developer tools add their
  // shortcuts later on. F12 and the menu still open the developer tools.
  function removeDevToolsShortcut() {
    for (const key of document.querySelectorAll("key")) {
      const letter = (key.getAttribute("key") || "").toLowerCase();
      const modifiers = (key.getAttribute("modifiers") || "").toLowerCase();
      if (
        letter === "c" &&
        modifiers.includes("shift") &&
        /accel|control|meta/.test(modifiers) &&
        !modifiers.includes("alt") &&
        (key.id.startsWith("key_inspector") || key.closest("#devtoolsKeyset"))
      ) {
        key.remove();
      }
    }
  }
  removeDevToolsShortcut();
  // Re-check only when shortcut elements are added (not on every change to the window).
  new MutationObserver((mutations) => {
    const keysAdded = mutations.some((m) =>
      [...m.addedNodes].some((n) => n.localName === "key" || n.localName === "keyset")
    );
    if (keysAdded) {
      removeDevToolsShortcut();
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener(
    "keydown",
    (event) => {
      const accel = AppConstants.platform === "macosx" ? event.metaKey : event.ctrlKey;
      if (accel && event.shiftKey && !event.altKey && event.code === "KeyC") {
        event.preventDefault();
        event.stopPropagation();
        copyLink();
      }
    },
    true
  );
})();
