// ==UserScript==
// @name           Little Firefox
// @description    Arc-style mini window for quick lookups. Ctrl+Alt+N (Cmd+Option+N on a
//                 Mac) opens a small centred window ready for typing, and links clicked
//                 in other apps open in one too. The button at the right of its toolbar
//                 ("Open in Firefox", or Ctrl+O / Cmd+O) moves the page into your main
//                 window as a tab; Esc closes the mini window.
//                 Its address bar shows only the site ("example.com") and opens out to the
//                 full address when you hover over it or click it (toolbar_site_name.uc.js).
//                 Styled by styles/windows/mini-window.css.
// ==/UserScript==

(function () {
  // The text in the menus follows it
  const SHORTCUT = "Ctrl+Alt+N";
  // Mini windows are recognised by their window name (also in lib/helpers.sys.mjs)
  const NAME_PREFIX = "littlefox-";
  // Size of a mini window (shrunk to fit small screens).
  const WIDTH = 960;
  const HEIGHT = 680;

  if (!window.gBrowser) return;
  const { isMini, isPrivate, xul, addCommands, onShortcut, shortcutLabel, whenReady } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const { BrowserWindowTracker } = ChromeUtils.importESModule(
    "resource:///modules/BrowserWindowTracker.sys.mjs"
  );

  if (isMini) document.documentElement.setAttribute("littlefox", "true");

  // Opens a mini window, centred on the screen this window is on.
  function openMini(url) {
    const width = Math.min(WIDTH, screen.availWidth - 80);
    const height = Math.min(HEIGHT, screen.availHeight - 80);
    const left = Math.round(screen.availLeft + (screen.availWidth - width) / 2);
    const top = Math.round(screen.availTop + (screen.availHeight - height) / 2);
    return window.openDialog(
      AppConstants.BROWSER_CHROME_URL,
      NAME_PREFIX + Date.now(),
      `chrome,dialog=no,all,width=${width},height=${height},left=${left},top=${top}`,
      url || "about:blank"
    );
  }

  // Moves the current page into the most recent normal window (or a new one).
  function moveToMainWindow() {
    const tab = gBrowser.selectedTab;
    const main = BrowserWindowTracker.orderedWindows.find(
      w =>
        w !== window &&
        !w.closed &&
        !w.name.startsWith(NAME_PREFIX) &&
        w.toolbar.visible &&
        PrivateBrowsingUtils.isWindowPrivate(w) == isPrivate
    );
    if (main) {
      const moved = main.gBrowser.adoptTab(tab, { selectTab: true });
      if (moved) {
        main.focus();
        return;
      }
    }
    // No normal window open (or the move failed): turn this page into one.
    gBrowser.replaceTabWithWindow(tab);
  }

  function addMoveButton() {
    const navBar = document.getElementById("nav-bar");
    if (!navBar || document.getElementById("littlefox-move-button")) return;
    const button = xul("toolbarbutton", {
      id: "littlefox-move-button",
      class: "toolbarbutton-1",
      label: "Open in Firefox",
      tooltiptext: `Move this page to your main window (${shortcutLabel("Ctrl+O")}). Esc closes the mini window.`,
      oncommand: moveToMainWindow,
    });
    // Outside the customisable area, so Customize Toolbar never saves it.
    // Next to the main menu button if it can be found there, else at the end.
    const menu = document.getElementById("PanelUI-button");
    if (menu?.parentNode) {
      menu.parentNode.insertBefore(button, menu);
    } else {
      navBar.append(button);
    }
  }

  // Command for the command bar (commandbar_commands.uc.js)
  addCommands(() => [{
    id: "little-firefox",
    title: "Little Firefox",
    words: ["little firefox", "mini window", "new mini window"],
    hint: "Open a mini window",
    shortcut: shortcutLabel(SHORTCUT),
    icon: "chrome://browser/skin/window-firefox.svg",
    run: () => openMini(),
  }]);

  function init() {
    onShortcut(SHORTCUT, () => openMini());
    // In a mini window, Ctrl+O / Cmd+O moves the page to the main window (as in
    // Little Arc), in place of Firefox's "Open File".
    if (isMini) onShortcut("Ctrl+O", moveToMainWindow);

    // Esc closes a mini window, as in Little Arc. Listened to after the page has had
    // the key (not in the capture phase), so Esc still closes a site's own pop-ups,
    // leaves full screen, or undoes typing in the address bar first.
    if (isMini) {
      window.addEventListener("keydown", event => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
          event.repeat ||
          document.fullscreenElement ||
          window.fullScreen ||
          (gURLBar.focused && gURLBar.valueIsTyped && gURLBar.value) || // typing an address: Esc undoes it first
          gURLBar.view?.isOpen ||
          document.querySelector("panel[panelopen], menupopup[open]")
        ) {
          return;
        }
        window.close();
      });
    }

    if (isMini) {
      try {
        addMoveButton();
      } catch (e) {
        console.error("[Little Firefox] couldn't add the move button:", e);
      }
    }

    // Links from other apps arrive through this window's browserDOMWindow.openURI
    // with the OPEN_EXTERNAL flag. Firefox's handler object can't be changed, so it's
    // replaced by a stand-in that passes everything through to it, except ordinary
    // web links from other apps, which go to a mini window. If anything goes wrong,
    // Firefox's normal handling takes over.
    try {
      const original = window.browserDOMWindow;
      if (original && !isPrivate) {
        window.browserDOMWindow = {
          QueryInterface: ChromeUtils.generateQI(["nsIBrowserDOMWindow"]),
          createContentWindow: (...args) => original.createContentWindow(...args),
          createContentWindowInFrame: (...args) => original.createContentWindowInFrame(...args),
          openURIInFrame: (...args) => original.openURIInFrame(...args),
          canClose: () => original.canClose(),
          get tabCount() {
            return original.tabCount;
          },
          openURI(aURI, aOpenWindowInfo, aWhere, aFlags, ...rest) {
            try {
              const external = !!(aFlags & Ci.nsIBrowserDOMWindow.OPEN_EXTERNAL);
              if (
                external &&
                aURI &&
                (aURI.schemeIs("http") || aURI.schemeIs("https")) &&
                openMini(aURI.spec)
              ) {
                return null;
              }
            } catch (e) {
              console.error("[Little Firefox]", e);
            }
            return original.openURI(aURI, aOpenWindowInfo, aWhere, aFlags, ...rest);
          },
        };
        window.__diaLittleFirefoxLinks = true; // for update_check.uc.js
        console.log("[Little Firefox] ready: links from other apps will open in mini windows");
      }
    } catch (e) {
      console.error("[Little Firefox] couldn't take over links from other apps:", e);
    }

    if (isMini) {
      // Opened empty: ready for typing straight away. (A link that's still loading also
      // says about:blank here, so go by what the window was opened with.)
      const openedWith = window.arguments?.[0];
      if ((!openedWith || openedWith === "about:blank") && gBrowser.currentURI?.spec === "about:blank") {
        gURLBar.select();
      }
    }
  }

  whenReady(init);
})();
