// ==UserScript==
// @name           Glance
// @description    Arc/Zen-style link preview: Alt+click a link (Option+click on a Mac)
//                 and it opens in a floating card over the current page instead of
//                 loading in it. Esc or clicking outside closes it; the ↗ button opens
//                 it as a normal tab. Styled by dia_glance.css; the click itself is
//                 caught by JS/glance/DiaGlanceHook.sys.mjs. Delete this file to turn it off.
// ==/UserScript==

(function () {
  "use strict";

  if (!window.gBrowser) {
    return;
  }

  const XHTML = "http://www.w3.org/1999/xhtml";

  // Catches Alt+click on links (once for all windows): see JS/glance/DiaGlanceHook.sys.mjs.
  try {
    ChromeUtils.importESModule(
      "chrome://userscripts/content/glance/DiaGlanceHook.sys.mjs"
    );
  } catch (e) {
    console.error("[Glance] couldn't hook link clicks:", e);
  }

  let overlay = null; // the backdrop holding the card while a glance is open
  let glanceBrowser = null;
  let closing = false;

  function makeButton(className, tooltip, onClick) {
    const button = document.createElementNS(XHTML, "button");
    button.className = "dia-glance-button " + className;
    button.title = tooltip;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      onClick();
    });
    return button;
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

    overlay = document.createElementNS(XHTML, "div");
    overlay.id = "dia-glance";
    // Clicking the dimmed area around the card closes it.
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) {
        close();
      }
    });

    const card = document.createElementNS(XHTML, "div");
    card.className = "dia-glance-card";

    glanceBrowser = document.createXULElement("browser");
    glanceBrowser.setAttribute("type", "content");
    glanceBrowser.setAttribute("remote", "true");
    // Start in the process Firefox would pick for this site, so the page doesn't have
    // to switch process (a noticeable delay) before it starts loading.
    let remoteType = "web";
    try {
      remoteType = ChromeUtils.predictRemoteTypeForURI(uri, { window }) || remoteType;
    } catch (e) {}
    glanceBrowser.setAttribute("remoteType", remoteType);
    glanceBrowser.setAttribute("maychangeremoteness", "true");
    glanceBrowser.setAttribute("nodefaultsrc", "true");
    glanceBrowser.setAttribute("messagemanagergroup", "browsers");
    glanceBrowser.setAttribute("context", "contentAreaContextMenu");
    glanceBrowser.setAttribute("tooltip", "aHTMLTooltip");
    glanceBrowser.setAttribute("autocompletepopup", "PopupAutoComplete");
    const userContextId = sourceBrowser?.getAttribute("usercontextid");
    if (userContextId) {
      glanceBrowser.setAttribute("usercontextid", userContextId);
    }
    card.append(glanceBrowser);

    const buttons = document.createElementNS(XHTML, "div");
    buttons.className = "dia-glance-buttons";
    buttons.append(
      makeButton("dia-glance-close", "Close (Esc)", close),
      makeButton("dia-glance-expand", "Open in a new tab", expand)
    );

    overlay.append(card, buttons);
    // Laid over the page area: added to the window itself and sized to match it, since
    // the page area doesn't show extra elements put inside it.
    document.documentElement.append(overlay);
    placeOverlay();
    document.documentElement.setAttribute("dia-glance-open", "true");

    load(uri, sourceBrowser, principal);
    glanceBrowser.focus();
  }

  function load(uri, sourceBrowser, principal) {
    glanceBrowser.loadURI(uri, {
      triggeringPrincipal:
        principal ??
        sourceBrowser?.contentPrincipal ??
        Services.scriptSecurityManager.createNullPrincipal({}),
    });
  }

  // Matches the card's backdrop to the page area's position and size.
  function placeOverlay() {
    if (!overlay) {
      return;
    }
    const area = document.getElementById("tabbrowser-tabbox").getBoundingClientRect();
    Object.assign(overlay.style, {
      left: area.left + "px",
      top: area.top + "px",
      width: area.width + "px",
      height: area.height + "px",
    });
  }
  window.addEventListener("resize", placeOverlay);

  function close() {
    if (!overlay || closing) {
      return;
    }
    closing = true;
    const closingOverlay = overlay;
    closingOverlay.setAttribute("closing", "true");
    document.documentElement.removeAttribute("dia-glance-open");
    gBrowser.selectedBrowser.focus();
    const time =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--dia-glance-anim-time")) || 0;
    setTimeout(() => {
      closingOverlay.remove();
      if (overlay === closingOverlay) {
        overlay = null;
        glanceBrowser = null;
        closing = false;
      }
    }, time);
  }

  // Opens the page shown in the card as a normal tab next to the current one.
  function expand() {
    const spec = glanceBrowser?.currentURI?.spec;
    if (spec && spec !== "about:blank") {
      const userContextId = Number(glanceBrowser.getAttribute("usercontextid")) || 0;
      gBrowser.selectedTab = gBrowser.addTab(spec, {
        triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
        relatedToCurrent: true,
        userContextId,
      });
    }
    close();
  }

  // Alt key tracking. A click only counts when the mouse button comes up, so letting
  // go of Alt a moment before that makes it an ordinary click (and the page follows
  // the link). A click within ALT_GRACE_MS of letting go of Alt still opens a card.
  const ALT_GRACE_MS = 600;
  let altDownAt = 0;
  let altUpAt = 0;
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Alt" && !event.repeat) {
        altDownAt = Date.now();
      }
    },
    true
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (event.key === "Alt") {
        altUpAt = Date.now();
      }
    },
    true
  );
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
        sendAsyncMessage("DiaGlance:Click", { url: String(link.href) });
      },
      true
    );
  }
  try {
    window.messageManager.addMessageListener("DiaGlance:Click", (message) => {
      const browser = message.target;
      if (glanceBrowser && browser === glanceBrowser) {
        open(message.data.url, browser, browser.contentPrincipal);
      } else if (gBrowser.getTabForBrowser(browser)) {
        open(message.data.url, browser, browser.contentPrincipal);
      }
    });
    window.messageManager.loadFrameScript(
      "data:application/javascript;charset=utf-8," +
        encodeURIComponent(`(${glanceTabScript})();`),
      true
    );
  } catch (e) {
    console.error("[Glance] couldn't add the in-tab Alt+click catcher:", e);
  }
  window.addEventListener(
    "unload",
    () => Services.obs.removeObserver(onGlanceRequest, "dia-glance-open"),
    { once: true }
  );

  // Esc closes the card (when the page in it doesn't use Esc itself).
  window.addEventListener(
    "keydown",
    (event) => {
      if (overlay && !closing && event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        close();
      }
    },
    true
  );

  // Switching or closing tabs closes the card.
  gBrowser.tabContainer.addEventListener("TabSelect", close);
})();
