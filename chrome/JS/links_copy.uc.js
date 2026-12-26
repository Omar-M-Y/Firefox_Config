// ==UserScript==
// @name           Copy link
// @description    Arc-style: Ctrl+Shift+C (Cmd+Shift+C on a Mac) copies the current page's
//                 address (without tracking junk, see links_clean.uc.js), and a small
//                 "Link copied" bubble appears over the page. With a Glance open, it's the
//                 address of the page in that.
//                 (This takes the shortcut from Firefox's "pick an element" developer
//                 tool; F12 still opens the developer tools.) Styles: styles/page/message.css.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { showMessage, onShortcut, shortcutLabel, addCommands, copyText, pageAddress, onClose } =
    ChromeUtils.importESModule("chrome://userscripts/content/lib/helpers.sys.mjs").helpersFor(window);

  const SHORTCUT = "Ctrl+Shift+C"; // the text in the menus follows it

  function copyLink() {
    if (document.documentElement.hasAttribute("commandbar-open")) return false;
    const link = pageAddress(window.diaGlance?.browser ?? gBrowser.selectedBrowser);
    if (!link || /^about:(blank|newtab|home|opentabs|privatebrowsing)$/.test(link)) {
      showMessage("No link to copy here");
      return;
    }
    // Without tracking junk, when links_clean.uc.js is active
    let cleaned = link;
    if (window.__diaCleanLinks) {
      try {
        const { cleanLink } = ChromeUtils.importESModule("chrome://userscripts/content/lib/clean_links.sys.mjs");
        cleaned = cleanLink(link);
      } catch (e) {}
    }
    copyText(cleaned);
    showMessage(cleaned != link ? "Clean link copied" : "Link copied");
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
    let removed = false;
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
        removed = true;
      }
    }
    return removed;
  }

  if (SHORTCUT.toUpperCase() == "CTRL+SHIFT+C" && !removeDevToolsShortcut()) {
    const keysetParent = document.getElementById("mainKeyset")?.parentNode;
    const devtoolsKeyset = document.getElementById("devtoolsKeyset");
    if (keysetParent || devtoolsKeyset) {
      const observer = new MutationObserver(mutations => {
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (node.localName != "keyset" && node.localName != "key") continue;
            if (removeDevToolsShortcut()) {
              observer.disconnect();
              return;
            }
            if (node.id == "devtoolsKeyset") observer.observe(node, { childList: true });
          }
        }
      });
      if (keysetParent) observer.observe(keysetParent, { childList: true });
      if (devtoolsKeyset) observer.observe(devtoolsKeyset, { childList: true });
      onClose(() => observer.disconnect());
    }
  }

  onShortcut(SHORTCUT, copyLink);
})();
