// ==UserScript==
// @name           Glance
// @description    Arc/Zen-style link preview: Alt+click a link (Option+click on a Mac)
//                 and it opens in a floating card over the current page instead of
//                 loading in it. Esc, Ctrl+W or clicking outside closes it; the ↗ button
//                 makes it a normal tab, just as it is (what you typed or were watching
//                 goes on), and the one under it puts it beside the current page (a split
//                 view: split_links.uc.js). In a split view it covers only the side the
//                 link is in. Styled by styles/page/glance.css; the click itself is caught
//                 by lib/glance_clicks.sys.mjs.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { html, xul, cssTime, onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  // Catches Alt+click on links (once for all windows): see lib/glance_clicks.sys.mjs.
  try {
    ChromeUtils.importESModule(
      "chrome://userscripts/content/lib/glance_clicks.sys.mjs"
    );
  } catch (e) {
    console.error("[Glance] couldn't hook link clicks:", e);
  }

  let overlay = null; // the backdrop holding the card while a glance is open
  let glanceBrowser = null;
  let closing = false;
  let page = null; // in a split view, the side the card is over
  let sourceTab = null; // the tab Glance was opened from
  let pendingUrl = null; // the URL requested while still loading about:blank
  let sourcePrincipal = null; // safe triggering principal for fallback tab creation

  // For links_copy.uc.js and split_links.sys.mjs
  window.diaGlance = {
    /** The page shown in the card, or null. */
    get browser() {
      return overlay && !closing ? glanceBrowser : null;
    },
    /** The tab Glance was opened from, or null. */
    get sourceTab() {
      return overlay && !closing ? sourceTab : null;
    },
  };

  function makeButton(className, tooltip, onClick) {
    return html("button", {
      class: "dia-glance-button " + className,
      title: tooltip,
      onclick(event) {
        event.stopPropagation();
        onClick();
      },
    });
  }

  function open(url, sourceBrowser, principal) {
    let uri;
    try {
      uri = Services.io.newURI(url);
    } catch (e) {
      return;
    }

    // Alt+click inside a glance: show the new link in the same card.
    if (overlay && glanceBrowser && !closing) {
      load(uri, sourceBrowser, principal);
      return;
    }
    if (overlay) {
      overlay.remove();
      overlay = null;
    }
    closing = false;

    overlay = html("div", {
      id: "dia-glance",
      // Clicking the dimmed area around the card closes it.
      onclick: event => event.target === overlay && close(),
    });

    // Start in the process Firefox would pick for this site, so the page doesn't have
    // to switch process (a noticeable delay) before it starts loading.
    let remoteType = "web";
    try {
      remoteType = ChromeUtils.predictRemoteTypeForURI(uri, { window }) || remoteType;
    } catch (e) {}
    glanceBrowser = xul("browser", {
      type: "content",
      remote: "true",
      remoteType,
      maychangeremoteness: "true",
      nodefaultsrc: "true",
      messagemanagergroup: "browsers",
      context: "contentAreaContextMenu",
      tooltip: "aHTMLTooltip",
      autocompletepopup: "PopupAutoComplete",
    });
    const userContextId = sourceBrowser?.getAttribute("usercontextid");
    if (userContextId) glanceBrowser.setAttribute("usercontextid", userContextId);

    const tab = gBrowser.getTabForBrowser(sourceBrowser) ?? gBrowser.selectedTab;
    sourceTab = tab;

    overlay.append(
      html("div", "dia-glance-card", glanceBrowser),
      html(
        "div",
        "dia-glance-buttons",
        makeButton("dia-glance-close", "Close (Esc)", close),
        makeButton("dia-glance-expand", "Open in a new tab", expand),
        window.diaSplit?.canJoin(sourceTab)
          ? makeButton("dia-glance-split", "Open in split view", split)
          : null
      )
    );
    // Laid over the page area, or over the link's side of a split view: added to the window
    // itself and sized to match it, since the page area doesn't show extra elements put
    // inside it.
    page = tab?.splitview ? tab.linkedBrowser : null;
    overlay.toggleAttribute("in-split", !!page);
    pageSize.disconnect();
    if (page) pageSize.observe(page);
    document.documentElement.append(overlay);
    placeOverlay();
    document.documentElement.setAttribute("dia-glance-open", "true");

    load(uri, sourceBrowser, principal);
    glanceBrowser.focus();
  }

  function load(uri, sourceBrowser, principal) {
    pendingUrl = uri.spec;
    const userContextId = Number(glanceBrowser?.getAttribute("usercontextid")) || 0;
    let triggeringPrincipal =
      principal ??
      sourceBrowser?.contentPrincipal ??
      Services.scriptSecurityManager.createNullPrincipal({ userContextId });
    if (triggeringPrincipal.isSystemPrincipal) {
      triggeringPrincipal = Services.scriptSecurityManager.createNullPrincipal({ userContextId });
    }
    sourcePrincipal = triggeringPrincipal;
    glanceBrowser.loadURI(uri, { triggeringPrincipal });
  }

  // Matches the card's backdrop to the page area's position and size.
  function placeOverlay() {
    if (!overlay) return;
    const area = (page ?? document.getElementById("tabbrowser-tabbox")).getBoundingClientRect();
    if (!area.width) return; // the split is closing
    Object.assign(overlay.style, {
      left: area.left + "px",
      top: area.top + "px",
      width: area.width + "px",
      height: area.height + "px",
    });
  }
  function syncOverlayLayout() {
    if (!overlay || closing) return;
    const nextPage = sourceTab?.isConnected && sourceTab.splitview ? sourceTab.linkedBrowser : null;
    if (nextPage !== page) {
      pageSize.disconnect();
      page = nextPage;
      overlay.toggleAttribute("in-split", !!page);
      if (page) pageSize.observe(page);
    }
    placeOverlay();
  }
  window.addEventListener("resize", placeOverlay);
  const pageSize = new ResizeObserver(placeOverlay); // dragging the middle of a split
  const splitObserver = new MutationObserver(syncOverlayLayout);
  if (gBrowser.tabpanels) {
    splitObserver.observe(gBrowser.tabpanels, {
      attributes: true,
      subtree: true,
      attributeFilter: ["splitview", "class", "column"],
    });
  }

  function close() {
    if (!overlay || closing) return;
    closing = true;
    pageSize.disconnect();
    page = null;
    sourceTab = null;
    pendingUrl = null;
    sourcePrincipal = null;
    const closingOverlay = overlay;
    closingOverlay.setAttribute("closing", "true");
    document.documentElement.removeAttribute("dia-glance-open");
    gBrowser.selectedBrowser.focus();
    setTimeout(() => {
      closingOverlay.remove();
      if (overlay === closingOverlay) {
        overlay = null;
        glanceBrowser = null;
        closing = false;
      }
    }, cssTime("--dur-micro"));
  }

  // The page shown in the card, in a tab next to the current one
  function makeTab() {
    const currentSpec = glanceBrowser?.currentURI?.spec;
    const spec = currentSpec && currentSpec != "about:blank" ? currentSpec : pendingUrl;
    if (!spec || spec == "about:blank") return null;
    const userContextId = Number(glanceBrowser.getAttribute("usercontextid")) || 0;
    const baseOptions = {
      relatedToCurrent: true,
      userContextId,
    };
    try {
      return moveToTab({
        ...baseOptions,
        triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
      });
    } catch (e) {
      console.error("[Glance] couldn't move the page to a tab, opening it again:", e);
      const fallbackPrincipal =
        sourcePrincipal && !sourcePrincipal.isSystemPrincipal
          ? sourcePrincipal
          : Services.scriptSecurityManager.createNullPrincipal({ userContextId });
      return gBrowser.addTab(spec, {
        ...baseOptions,
        triggeringPrincipal: fallbackPrincipal,
      });
    }
  }

  // Moves the page itself, so nothing on it is lost: makes an empty tab, and swaps what the
  // two hold. Firefox does the same when you drag a tab to another window, but only between
  // two tabs, so the tab's listener (which gives it its address, title and loading state) is
  // moved to the new page here.
  function moveToTab(options) {
    let listener = null;
    let stubbedBrowser = null;
    // (Firefox asks for the panel of a new page right before it adds the listener)
    const prevGetPanelDesc = Object.getOwnPropertyDescriptor(gBrowser, "getPanel");
    const { getPanel } = gBrowser;
    gBrowser.getPanel = function (browser) {
      if (browser.isConnected) return getPanel.call(this, browser);
      stubbedBrowser = browser;
      Object.defineProperty(browser, "webProgress", {
        configurable: true,
        get: () => ({
          addProgressListener(added, flags) {
            listener = added;
            delete browser.webProgress; // seen it: back to normal
            stubbedBrowser = null;
            browser.webProgress.addProgressListener(added, flags);
          },
        }),
      });
      return getPanel.call(this, browser);
    };
    let tab;
    try {
      tab = gBrowser.addTab("about:blank", {
        ...options,
        skipLoad: true,
        preferredRemoteType: glanceBrowser.remoteType,
        initialBrowsingContextGroupId: glanceBrowser.browsingContext.group.id,
      });
    } finally {
      if (prevGetPanelDesc) Object.defineProperty(gBrowser, "getPanel", prevGetPanelDesc);
      else delete gBrowser.getPanel;
      if (stubbedBrowser && Object.prototype.hasOwnProperty.call(stubbedBrowser, "webProgress")) {
        delete stubbedBrowser.webProgress;
      }
    }
    const browser = tab.linkedBrowser;
    const { id } = glanceBrowser.browsingContext;
    try {
      if (!listener) throw new Error("the tab's listener wasn't found");
      browser.webProgress.removeProgressListener(listener);
      browser.swapDocShells(glanceBrowser);
      browser.webProgress.addProgressListener(listener, Ci.nsIWebProgress.NOTIFY_ALL);
      if (browser.browsingContext.id != id) throw new Error("the page didn't move");
    } catch (e) {
      gBrowser.removeTab(tab, { animate: false });
      throw e;
    }
    browser.docShellIsActive = false; // until Firefox switches to the tab
    gBrowser.setTabTitle(tab);
    if (browser.browsingContext.mediaController?.isAudible) {
      tab.toggleAttribute("soundplaying", true); // its sound icon
      gBrowser._tabAttrModified(tab, ["soundplaying"]);
    }
    // Its icon: Firefox only looks for one while a page loads, so read it without mutating the page DOM
    browser.messageManager.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(`(${findIcon})();`), false);
    return tab;
  }

  // Runs in the page (read-only so SPAs don't lose their <link> nodes)
  function findIcon() {
    const { document } = content;
    const icon = document.querySelector('link[rel~="icon" i][href]');
    const href =
      icon?.href ||
      (/^https?:/i.test(document.location?.protocol || "")
        ? new URL("/favicon.ico", document.location.origin).href
        : "");
    if (href) sendAsyncMessage("DiaGlance:Icon", { href });
  }

  function expand() {
    const tab = makeTab();
    if (tab) gBrowser.selectedTab = tab;
    close();
  }

  function split() {
    const target = sourceTab && sourceTab.isConnected && !sourceTab.closing ? sourceTab : gBrowser.selectedTab;
    const tab = makeTab();
    if (tab && target) window.diaSplit.join(target, tab);
    close();
  }

  // Alt key tracking. A click only counts when the mouse button comes up, so letting
  // go of Alt a moment before that makes it an ordinary click (and the page follows
  // the link). A click within ALT_GRACE_MS of letting go of Alt still opens a card.
  const ALT_GRACE_MS = 600;
  let altDownAt = 0;
  let altUpAt = 0;
  window.addEventListener("keydown", event => {
    if (event.key != "Alt") altDownAt = 0; // Alt was for a shortcut
    else if (!event.repeat && document.hasFocus()) altDownAt = Date.now();
  }, true);
  // Alt+Tab or menu bar activation: Alt was not for a click
  window.addEventListener("deactivate", () => (altDownAt = 0));
  window.addEventListener("DOMMenuBarActive", () => (altDownAt = 0));
  window.addEventListener("keyup", event => {
    if (event.key == "Alt") altUpAt = Date.now();
  }, true);
  function altJustUsed() {
    const now = Date.now();
    if (!altDownAt || now - altDownAt > 5000) {
      return false; // not pressed recently (also guards against a missed key-up)
    }
    return altUpAt < altDownAt || now - altUpAt <= ALT_GRACE_MS;
  }

  // Link clicks announced by the hook: show the link if it was an Alt+click and the
  // page is one of this window's tabs (or the card itself), and mark it handled so
  // Firefox does nothing more with it.
  const onGlanceRequest = (subject) => {
    const request = subject.wrappedJSObject;
    if (!request || request.handled) {
      return;
    }
    const inCard = !!glanceBrowser && request.browser === glanceBrowser;
    if (!inCard && !gBrowser.getTabForBrowser(request.browser)) {
      return;
    }
    if (!request.altKey && !altJustUsed()) {
      return; // an ordinary click
    }
    request.handled = true;
    altDownAt = 0;
    if (!request.altKey) {
      // Alt was let go just before the click, so the page has started following the
      // link itself: stop that, and show the link in the card instead.
      try {
        request.browser.stop();
      } catch (e) {}
    }
    try {
      open(request.url, request.browser, request.principal);
    } catch (e) {
      console.error("[Glance] opening the card failed:", e);
    }
  };
  Services.obs.addObserver(onGlanceRequest, "dia-glance-open");

  // Inside each tab: catch Alt+click on a link before the page itself sees it, so
  // sites that handle clicks with their own code (YouTube and other web apps) can't
  // take it first. Alt only has to be down when the mouse button goes down. Passed
  // to the tab as text (a data: URL), since tabs can't read files from the profile.
  function glanceTabScript() {
    const findLink = (event) =>
      event.composedPath().find(
        (node) => (node.localName === "a" || node.localName === "area") && node.href
      );
    let altPressedLink = null;
    addEventListener(
      "mousedown",
      (event) => {
        altPressedLink = event.button === 0 && event.altKey ? findLink(event) : null;
      },
      true
    );
    addEventListener(
      "click",
      (event) => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) {
          return;
        }
        const link = findLink(event);
        const altClick = !!link && (event.altKey || link === altPressedLink);
        altPressedLink = null;
        if (!altClick || !/^https?:/i.test(String(link.href))) {
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        sendAsyncMessage("DiaGlance:Click", {
          url: String(link.href),
          origin: link.ownerDocument?.location?.origin || "",
        });
      },
      true
    );
  }
  try {
    window.messageManager.addMessageListener("DiaGlance:Click", (message) => {
      const browser = message.target;
      const inSidebar = browser?.id == "webext-panels-browser" || !!browser?.closest?.("#sidebar-box");
      if (browser === glanceBrowser || gBrowser.getTabForBrowser(browser) || inSidebar) {
        let principal = browser.contentPrincipal;
        const attrs = principal?.originAttributes ?? {
          userContextId: Number(browser.getAttribute("usercontextid")) || 0,
        };
        const origin = message.data?.origin;
        if (origin == "null") {
          principal = Services.scriptSecurityManager.createNullPrincipal(attrs);
        } else if (origin && origin !== principal?.origin) {
          try {
            principal = Services.scriptSecurityManager.createContentPrincipal(Services.io.newURI(origin), attrs);
          } catch (e) {
            principal = Services.scriptSecurityManager.createNullPrincipal(attrs);
          }
        }
        if (!principal || principal.isSystemPrincipal) {
          principal = Services.scriptSecurityManager.createNullPrincipal(attrs);
        }
        open(message.data.url, browser, principal);
      }
    });
    window.messageManager.addMessageListener("DiaGlance:Icon", (message) => {
      const tab = gBrowser.getTabForBrowser(message.target);
      const href = message.data?.href;
      if (!tab || !href || !/^(https?|data):/i.test(href)) return;
      try {
        gBrowser.setIcon(tab, href, tab.linkedBrowser?.contentPrincipal);
      } catch (e) {}
    });
    window.messageManager.loadFrameScript(
      "data:application/javascript;charset=utf-8," +
        encodeURIComponent(`(${glanceTabScript})();`),
      true
    );
  } catch (e) {
    console.error("[Glance] couldn't add the in-tab Alt+click catcher:", e);
  }
  onClose(() => {
    Services.obs.removeObserver(onGlanceRequest, "dia-glance-open");
    splitObserver.disconnect();
    pageSize.disconnect();
  });

  // Esc closes the card (when the page in it doesn't use Esc itself).
  window.addEventListener("keydown", event => {
    if (!overlay || closing || event.key != "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    close();
  }, false);

  // Ctrl+W closes the card, not the page behind it
  const { closeTabOrWindow } = BrowserCommands;
  BrowserCommands.closeTabOrWindow = function (event) {
    if (overlay && !closing) close();
    else closeTabOrWindow.call(this, event);
  };

  // Switching or closing tabs closes the card.
  gBrowser.tabContainer.addEventListener("TabSelect", close);
})();
