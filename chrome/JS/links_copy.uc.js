// ==UserScript==
// @name           Copy link
// @description    Arc-style: Ctrl+Shift+C (Cmd+Shift+C on a Mac) copies the current page's
//                 address (without tracking junk, see links_clean.uc.js), and a small
//                 "Link copied" bubble appears over the page.
//                 (This takes the shortcut from Firefox's "pick an element" developer
//                 tool; F12 still opens the developer tools.) Styles: styles/page/copied-message.css.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { html, onShortcut, shortcutLabel, addCommands, copyText } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const SHORTCUT = "Ctrl+Shift+C"; // the text in the menus follows it

  let bubble = null;
  let hideTimer = 0;

  function showBubble(text) {
    if (!bubble) {
      bubble = html("div", { id: "dia-copied" });
      document.documentElement.append(bubble);
    }
    // Centred near the top of the page area
    const area = document.getElementById("tabbrowser-tabbox").getBoundingClientRect();
    bubble.style.left = area.left + area.width / 2 + "px";
    bubble.style.top = area.top + 16 + "px";
    bubble.textContent = text;
    bubble.removeAttribute("show"); // starts the fade-in again if it's already showing
    void bubble.offsetWidth;
    bubble.setAttribute("show", "");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => bubble.removeAttribute("show"), 1400);
  }

  function copyLink() {
    const uri = gBrowser.selectedBrowser.currentURI;
    if (!uri || uri.spec == "about:blank") return;
    // Without tracking junk (links_clean.uc.js / lib/clean_links.sys.mjs)
    let link = uri.displaySpec;
    let cleaned = link;
    try {
      const { cleanLink } = ChromeUtils.importESModule("chrome://userscripts/content/lib/clean_links.sys.mjs");
      cleaned = cleanLink(link);
    } catch (e) {}
    copyText(cleaned);
    showBubble(cleaned != link ? "Clean link copied" : "Link copied");
  }

  // Command for the command bar (commandbar_commands.uc.js)
  addCommands(() => [{
    id: "copy-link",
    title: "Copy link",
    words: ["copy link", "copy url", "copy address"],
    hint: "Copy this page's address",
    shortcut: shortcutLabel(SHORTCUT),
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
  new MutationObserver(mutations => {
    const added = mutations.flatMap(m => [...m.addedNodes]);
    if (added.some(node => node.localName == "key" || node.localName == "keyset")) removeDevToolsShortcut();
  }).observe(document.documentElement, { childList: true, subtree: true });

  onShortcut(SHORTCUT, copyLink);
})();
