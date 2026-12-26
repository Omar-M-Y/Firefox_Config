// ==UserScript==
// @name           Little Firefox
// @description    Arc-style mini window for quick lookups. Ctrl+Alt+N (Cmd+Option+N on a
//                 Mac) opens a small centred window ready for typing, and links clicked
//                 in other apps open in one too. The button at the right of its toolbar
//                 ("Open in Firefox", or Ctrl+O / Cmd+O) moves the page into your main
//                 window as a tab; Esc closes the mini window. While you're typing in the
//                 page it asks for a second Esc, so one can't throw your text away.
//                 Sites you gave a space ("Always open (site) in Work") open with that
//                 space's logins here too.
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
  const { isMini, isPrivate, xul, addCommands, onShortcut, shortcutLabel, whenReady, onClose, showMessage, siteOf, readList } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  const { pageStarting, spaceForSite } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/site_spaces.sys.mjs"
  );

  const { BrowserWindowTracker } = ChromeUtils.importESModule(
    "resource:///modules/BrowserWindowTracker.sys.mjs"
  );

  if (isMini) document.documentElement.setAttribute("littlefox", "true");

  let miniCount = 0;

  // Opens a mini window, centred on the screen this window is on.
  function openMini(url) {
    const width = Math.min(WIDTH, screen.availWidth - 80);
    const height = Math.min(HEIGHT, screen.availHeight - 80);
    const left = Math.round(screen.availLeft + (screen.availWidth - width) / 2);
    const top = Math.round(screen.availTop + (screen.availHeight - height) / 2);
    return window.openDialog(
      AppConstants.BROWSER_CHROME_URL,
      `${NAME_PREFIX}${Date.now()}-${++miniCount}`,
      `chrome,dialog=no,all,width=${width},height=${height},left=${left},top=${top}`,
      ...pageToOpen(url)
    );
  }

  // What a new window is told to open: just the address, or for a site with a space of its
  // own also that space (the 6th) and who asks for it (the 9th: Firefox itself)
  function pageToOpen(url) {
    const space = url && !isPrivate ? spaceForSite(siteOf(url)) : null;
    if (!space) return [url || "about:blank"];
    return [url, null, null, null, false, space, null, null, Services.scriptSecurityManager.getSystemPrincipal()];
  }

  // The same for an address you type in a mini window: opened again in its space
  function watchSites() {
    if (isPrivate) return;
    const watcher = {
      observe(channel) {
        try {
          if (!(channel instanceof Ci.nsIChannel)) return;
          const page = pageStarting(channel, window);
          if (!page) return;
          const site = siteOf(page.uri);
          const space = spaceForSite(site);
          if (space == null || page.tab.userContextId == space) return;
          if (siteOf(page.browser.currentURI) == site) return; // already on that site
          channel.cancel(Cr.NS_BINDING_ABORTED);
          const options = page.optionsFor(space);
          setTimeout(() => {
            const old = page.tab;
            const wasSelected = old.isConnected && old.selected;
            const moved = gBrowser.addTab(page.uri.spec, options);
            if (wasSelected) gBrowser.selectedTab = moved;
            // A mini window has no tab bar, so the old page would stay as a tab you cannot see,
            // and "Open in Firefox" would leave the window open
            if (old.isConnected && !old.closing) gBrowser.removeTab(old);
          }, 0);
        } catch (e) {
          console.error("[Little Firefox] couldn't check a page's space:", e);
        }
      },
    };
    Services.obs.addObserver(watcher, "http-on-modify-request");
    onClose(() => Services.obs.removeObserver(watcher, "http-on-modify-request"));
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
    // No normal window open (or the move failed): a new one, which takes the tab. (Firefox's
    // replaceTabWithWindow does nothing for a window's only tab.)
    const args = Cc["@mozilla.org/array;1"].createInstance(Ci.nsIMutableArray);
    args.appendElement(tab);
    BrowserWindowTracker.openWindow({ private: isPrivate, args });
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

  // Esc in a text box of the page: the first one only says that the next one closes the
  // window. (Firefox knows whether a text box has the keyboard, in whatever part of the page.)
  const ESC_AGAIN_MS = 2500;
  let escAt = 0;
  function stillTyping() {
    if (document.activeElement != gBrowser.selectedBrowser) return false;
    const { IMEStatus, IME_STATUS_DISABLED } = window.windowUtils;
    if (IMEStatus == IME_STATUS_DISABLED || Date.now() - escAt < ESC_AGAIN_MS) return false;
    escAt = Date.now();
    showMessage("Press Esc again to close");
    return true;
  }

  // Esc closes the find bar, wherever the keyboard is
  function closeFindBar() {
    const bar = gBrowser.isFindBarInitialized(gBrowser.selectedTab) && gBrowser.getCachedFindBar(gBrowser.selectedTab);
    if (!bar || bar.hidden) return false;
    bar.close();
    return true;
  }

  // The colour of the page's space, as in the main window: a tint, or the glow next to your
  // theme's picture (styles/toolbar/theme-blend.css). A container that isn't a space counts
  // as Home there, so here too.
  function showSpaceColour() {
    const { ContextualIdentityService } = ChromeUtils.importESModule(
      "moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs"
    );
    const spaces = readList("dia.spaces");
    const id = gBrowser.selectedTab.userContextId;
    const colour = id && spaces.some(space => space.id == id)
      ? ContextualIdentityService.getPublicIdentityFromId(id)?.color
      : spaces.find(space => space.id == 0)?.color;
    const root = document.documentElement;
    root.setAttribute("dia-space-color", colour || "toolbar");
    // (the glow is on the side where the main window has its spaces)
    const right = Services.prefs.getStringPref("dia.spaces.place", "left") == "right";
    root.style.setProperty("--dia-blend-glow", right ? "100%" : "0%");
  }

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
          document.querySelector("panel[panelopen], menupopup[open], .dialogOverlay[open], dialog[open], .tabmodalprompt") ||
          event.target.closest?.("findbar") || // closes itself
          closeFindBar() ||
          stillTyping()
        ) {
          return;
        }
        if (typeof window.BrowserCommands?.tryToCloseWindow == "function") {
          window.BrowserCommands.tryToCloseWindow();
        } else if (typeof window.WindowIsClosing != "function" || window.WindowIsClosing()) {
          window.close();
        }
      });
      if (!isPrivate) {
        watchSites();
        showSpaceColour();
        gBrowser.tabContainer.addEventListener("TabSelect", showSpaceColour);
        const spaceObserver = { observe: showSpaceColour };
        Services.prefs.addObserver("dia.spaces", spaceObserver);
        const topics = ["contextual-identity-updated", "contextual-identity-deleted"];
        for (const topic of topics) Services.obs.addObserver(spaceObserver, topic);
        onClose(() => {
          Services.prefs.removeObserver("dia.spaces", spaceObserver);
          for (const topic of topics) Services.obs.removeObserver(spaceObserver, topic);
        });
      }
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
