// ==UserScript==
// @name           Command bar
// @description    Arc/Zen-style command bar: the + button and Ctrl+T open a floating
//                 address bar instead of a blank tab. What you pick opens in a new tab.
//                 Esc, clicking away or pressing + / Ctrl+T again closes it.
//                 Ctrl+L / Alt+D opens it with the current address selected, to edit;
//                 what you pick then opens in the same tab.
//                 Delete this file to go back to normal tabs.
// ==/UserScript==

(function () {
  const { whenReady, cssTime, cssValue } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  function init() {
    if (!window.toolbar.visible) return;
    const urlbar = window.gURLBar;
    const commands = window.BrowserCommands;
    if (!urlbar || !commands || commands.__commandBarWrapped) return;

    let isOpen = false;
    let forNewTab = false; // opened with + or Ctrl+T: what you pick opens in a new tab
    let picked = false; // a result/URL was picked, so blur shouldn't revert the address

    // Firefox asks this for everything you pick, with the mouse or with Enter. (Its setting
    // "browser.urlbar.openintab" does the same, but for all windows at once.)
    const { controller } = urlbar;
    const whereToOpen = controller.whereToOpen;
    controller.whereToOpen = function (event) {
      const where = whereToOpen.call(this, event);
      if (!isOpen) return where;
      picked = true;
      if (!forNewTab) return where;
      if (where == "tab" && event?.altKey && !event?.button && !event?.ctrlKey && !event?.metaKey) {
        return "current"; // Alt+Enter: the other way round
      }
      return where == "current" && !gBrowser.selectedTab.isEmpty ? "tab" : where;
    };
    controller.whereToOpen.__commandBar = true; // for update_check.uc.js
    // The tiles ask this (commandbar_tiles.uc.js)
    window.diaOpensInNewTab = () => isOpen && forNewTab;
    window.diaMarkCommandBarPick = () => {
      picked = true;
    };

    const urlbarElement = () => urlbar.textbox || document.getElementById("urlbar");

    // ---------- Gliding out of the toolbar and back ----------
    // The bar is in the middle of the page from the first moment. Only what you see of it, its
    // glass and its row, starts at the toolbar and moves over (the --dia-bar-... in
    // styles/command-bar/bar.css). So its card never moves or changes size.
    // [commandbar-glide] is "in" or "out" meanwhile. When the toolbar's address bar isn't
    // there to come from (split view, full screen) it fades instead: [commandbar-fade].
    let moving = []; // the animations going on
    const glass = () => urlbarElement().querySelector(":scope > .urlbar-background");
    const row = () => urlbarElement().querySelector(":scope > .urlbar-input-container");

    function stopMoving() {
      for (const animation of moving) animation.cancel();
      moving = [];
      urlbarElement().removeAttribute("commandbar-glide");
    }

    // The address bar's place in the toolbar, or null when it can't be seen
    function toolbarPlace() {
      const container = document.getElementById("urlbar-container");
      const style = container && getComputedStyle(container);
      if (!container || style.visibility != "visible") return null;
      const box = container.getBoundingClientRect();
      const space = side => parseFloat(style["padding" + side]) + parseFloat(style[`border${side}Width`]);
      const left = box.left + space("Left");
      const top = box.top + space("Top");
      const width = box.right - space("Right") - left;
      return width > 100 && box.height > 0 && box.bottom > 0 ? { left, top, width } : null;
    }

    // `opacity`: of the glass, on the way. (The address bar in the toolbar has none.)
    function glide(way, from, to, opacity) {
      const place = urlbarElement().getBoundingClientRect();
      const at = ({ left, top, width }) => ({
        "--dia-bar-x": `${left + width / 2 - place.left - place.width / 2}px`,
        "--dia-bar-y": `${top - place.top}px`,
        "--dia-bar-grow": `${width - place.width}px`,
      });
      const timing = {
        duration: cssTime("--commandbar-glide"),
        easing: cssValue("--dia-glide-ease").trim() || "ease-out",
        fill: "both",
      };
      urlbarElement().setAttribute("commandbar-glide", way);
      moving = [glass(), row()].map(part => part.animate([at(from), at(to)], timing));
      moving.push(glass().animate(opacity, { duration: timing.duration, fill: "both" }));
      return moving[0].finished;
    }

    // Closing: the bar stays floating with [commandbar-closing] until it's back at the
    // toolbar (or has faded), then it's part of the toolbar again.
    let closingTimer = null;
    function finishClosing() {
      clearTimeout(closingTimer);
      closingTimer = null;
      const el = urlbarElement();
      if (!el) return;
      const landing = el.getAttribute("commandbar-glide") == "out";
      stopMoving();
      for (const name of ["commandbar-closing", "commandbar-list", "commandbar-fade", "commandbar-had-name", "commandbar"]) {
        el.removeAttribute(name);
      }
      if (!landing) return;
      // It already looks as it does in the toolbar: no fading or sliding there once more
      for (const part of [glass(), el.querySelector(".dia-site"), urlbar.inputField]) {
        for (const animation of part?.getAnimations() ?? []) {
          if (animation instanceof CSSTransition) animation.finish();
        }
      }
    }

    // The tab you were on when the bar opened, to tell "clicked away" from "picked
    // something" when it closes.
    let tabAtOpen = null;

    function show() {
      // Where it is now: in the toolbar, or on its way back there when reopened mid-close
      const place = toolbarPlace();
      const from = place && row().getBoundingClientRect();
      const wasGlass = closingTimer ? Number(getComputedStyle(glass()).opacity) : 0;
      const name = urlbarElement().querySelector(".dia-site");
      const hadName = !!name && Number(getComputedStyle(name).opacity) > 0.5;
      finishClosing();
      isOpen = true;
      picked = false;
      tabAtOpen = gBrowser.selectedTab;
      const el = urlbarElement();
      el.setAttribute("commandbar", "true");
      document.documentElement.setAttribute("commandbar-open", "true");
      if (!cssTime("--commandbar-glide") || !from) {
        el.setAttribute("commandbar-fade", "true");
        return;
      }
      el.toggleAttribute("commandbar-had-name", hadName);
      glide("in", from, el.getBoundingClientRect(), { opacity: [wasGlass, 1, 1], offset: [0, 0.4, 1] }).then(stopMoving, () => {});
    }

    function open() {
      forNewTab = true;
      show();
      try {
        urlbar.search(""); // empty bar, focused, suggestions shown
      } catch (e) {
        urlbar.focus();
        urlbar.select();
      }
    }

    function close() {
      if (!isOpen) return;
      isOpen = false;
      forNewTab = false;
      document.documentElement.removeAttribute("commandbar-open"); // page un-dims now
      const el = urlbarElement();
      const place = toolbarPlace();
      const glides = place && !el.hasAttribute("commandbar-fade");
      const time = cssTime(glides ? "--commandbar-glide" : "--dur-micro");
      if (!(time > 0)) {
        finishClosing();
        return;
      }
      if (glides) {
        const from = row().getBoundingClientRect(); // (it may still be on its way in)
        const wasGlass = Number(getComputedStyle(glass()).opacity);
        stopMoving();
        glide("out", from, place, { opacity: [wasGlass, wasGlass, 0, 0], offset: [0, 0.35, 0.9, 1] });
      }
      el.setAttribute("commandbar-closing", "true");
      closingTimer = setTimeout(finishClosing, time);
    }

    // Switching tabs takes Firefox a moment, and then it moves the focus to the page. A bar
    // opened before that would lose the focus and close again, so wait for the switch to
    // finish: mostly a few hundredths of a second. Asking again meanwhile calls it off.
    const LONGEST_WAIT_MS = 1000;
    let waiting = null;
    function onceSwitched(run) {
      if (waiting) {
        clearTimeout(waiting);
        waiting = null;
        return;
      }
      const started = performance.now();
      const look = () => {
        waiting = null;
        const switching = !gBrowser.selectedTab.hasAttribute("visuallyselected");
        if (switching && performance.now() - started < LONGEST_WAIT_MS) waiting = setTimeout(look, 10);
        else run();
      };
      look();
    }

    const hasFocus = () => urlbar.focused ?? document.activeElement === urlbar.inputField;

    // The + button, Ctrl+T and double-clicking the tab strip all call this.
    const originalOpenTab = commands.openTab.bind(commands);
    commands.openTab = function (options) {
      options ??= {};
      // Anything opening a specific address or container gets a normal tab.
      if (options.url || options.userContextId != null) {
        return originalOpenTab(options);
      }
      // + or Ctrl+T again while the bar is open: close it (a toggle), opening nothing.
      if (isOpen) {
        dismiss();
        return;
      }
      onceSwitched(() => openForNewTab(options));
    };
    function openForNewTab(options) {
      // Never leave you without a tab: if the bar fails to open or doesn't get
      // focus, undo it and open a normal tab instead.
      const fallBack = (error) => {
        if (error) console.error("[command bar] couldn't open, using a normal tab:", error);
        try { close(); } catch (e) {}
        originalOpenTab(options);
      };
      try {
        open();
      } catch (error) {
        fallBack(error);
        return;
      }
      setTimeout(() => {
        if (isOpen && !hasFocus()) {
          fallBack(new Error("address bar didn't take focus"));
        }
      }, 150);
    }
    commands.__commandBarWrapped = true;

    // Close without opening anything and put the page's address back
    function dismiss() {
      // Its card fades out by itself (Firefox takes it away at once)
      const card = urlbarElement().querySelector(":scope > .urlbarView");
      if (isOpen && urlbar.view?.isOpen && card) {
        card.style.setProperty("--dia-card-height", `${card.offsetHeight}px`);
        const tiles = document.getElementById("dia-cb-tiles");
        urlbarElement().setAttribute("commandbar-list", tiles?.offsetHeight ? "tiles" : "true");
      }
      try { urlbar.view?.close?.(); } catch (e) {}
      try { urlbar.handleRevert(); } catch (e) {}
      close();
      gBrowser.selectedBrowser.focus();
    }

    // Ctrl+L / Alt+D (Cmd+L on a Mac): the command bar with the current page's
    // address, selected, to edit or replace. Unlike + / Ctrl+T, what you pick opens
    // in this tab. Pressing it again closes the bar.
    function openEdit(event) {
      show();
      try { urlbar.handleRevert(); } catch (e) {} // the page's own address
      urlbar.select();
      try { urlbar.view.autoOpen({ event }); } catch (e) {}
    }

    // Firefox's Ctrl+L / Alt+D command calls openLocation() by name, so replacing it
    // here changes what those keys do.
    const originalOpenLocation = window.openLocation;
    if (typeof originalOpenLocation == "function" && !originalOpenLocation.__commandBar) {
      const openLocation = function (event) {
        if (isOpen) {
          if (!forNewTab && gBrowser.selectedTab !== tabAtOpen) {
            try {
              openEdit(event);
            } catch (error) {
              console.error("[command bar] Ctrl+L: couldn't re-open, closing:", error);
              dismiss();
            }
            return;
          }
          dismiss();
          return;
        }
        onceSwitched(() => {
          try {
            openEdit(event);
          } catch (error) {
            console.error("[command bar] Ctrl+L: couldn't open, using the normal address bar:", error);
            try { close(); } catch (e) {}
            originalOpenLocation(event);
          }
        });
      };
      openLocation.__commandBar = true;
      window.openLocation = openLocation;
    }

    // Close when focus leaves the bar (also happens after a result is opened,
    // which is after Firefox has asked where to open it).
    urlbar.inputField.addEventListener("blur", () => {
      // Let Firefox finish handling the pick first.
      setTimeout(() => {
        if (isOpen && !hasFocus()) {
          // Clicked away without opening anything (still on the same tab): put the
          // page's address back, as Esc does. If a result opened or switched tabs,
          // Firefox shows the new tab's address itself.
          if (!picked && gBrowser.selectedTab === tabAtOpen) {
            try { urlbar.handleRevert(); } catch (e) {}
          }
          close();
        }
      }, 0);
    });

    // Other ways to close it, so it can't get stuck open when focus doesn't leave the
    // bar (dragging a tab doesn't move focus, for example):
    // - a click anywhere outside it (except + / Ctrl+T's own button, which toggles it)
    const insideBar = (target) =>
      !!target?.closest?.(
        "#urlbar, #dia-cb-scopes, #tabs-newtab-button, #new-tab-button, .dia-pane-address, .urlbarView-result-menu, #urlbar-results, menupopup"
      );
    window.addEventListener(
      "mousedown",
      (event) => {
        if (isOpen && !insideBar(event.target)) dismiss();
      },
      true
    );
    // - starting to drag something outside the bar (a tab, a link)
    window.addEventListener("dragstart", (event) => isOpen && !insideBar(event.target) && dismiss(), true);
    // - switching tabs, once the switch has settled, if the bar no longer has focus
    gBrowser.tabContainer.addEventListener("TabSelect", () => {
      setTimeout(() => {
        if (isOpen && !hasFocus()) {
          close();
        }
      }, 300);
    });

    // Esc: close the bar and put the page's address back.
    urlbar.inputField.addEventListener(
      "keydown",
      (event) => {
        if (!isOpen || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      },
      true
    );
  }

  whenReady(init);
})();
