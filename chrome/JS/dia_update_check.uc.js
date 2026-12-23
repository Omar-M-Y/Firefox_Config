// ==UserScript==
// @name           Update check
// @description    After Firefox updates, checks that every feature of this setup still
//                 loads and that the parts of Firefox it relies on are still there. All
//                 fine: it says nothing. Something broke: a small card in the corner says
//                 which features, with a button that copies the technical details.
//                 To run it yourself, type "check setup" in the command bar.
//                 It can't notice a feature that loads but behaves or looks different.
//                 The version last checked is in "dia.check.version".
//                 If an update stops all the scripts, this one can't run either;
//                 dia_check.css shows a message then. Delete both (and the @import line
//                 in userChrome.css) to undo.
// ==/UserScript==

(function () {
  const root = document.documentElement;
  root.setAttribute("dia-scripts", ""); // dia_check.css: the scripts are running
  if (!window.gBrowser || window.diaUpdateCheck) return;

  const PREF = "dia.check.version";
  const WAIT_MS = 6000; // after start-up, so every feature has settled in
  const RETRY_MS = 4000; // a second look before calling something broken
  const HTML = "http://www.w3.org/1999/xhtml";
  const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
    "resource://gre/modules/PrivateBrowsingUtils.sys.mjs"
  );
  // Mini and private windows leave some features out
  const mainWindow = () =>
    root.getAttribute("littlefox") != "true" &&
    window.toolbar.visible &&
    !PrivateBrowsingUtils.isWindowPrivate(window);

  // ---------- What to look for ----------

  const $ = id => document.getElementById(id);
  const fn = (object, ...names) => {
    for (const name of names) {
      if (typeof object?.[name] != "function") throw new Error(`${name}() is missing`);
    }
  };
  const exists = (...ids) => {
    for (const id of ids) if (!$(id)) throw new Error(`#${id} is missing`);
  };
  const yes = (value, message) => {
    if (!value) throw new Error(message);
  };
  const style = (element, property, pseudo) => getComputedStyle(element, pseudo).getPropertyValue(property);
  const provider = name => {
    const { ProvidersManager } = ChromeUtils.importESModule(
      "moz-src:///browser/components/urlbar/UrlbarProvidersManager.sys.mjs"
    );
    yes(ProvidersManager.getInstanceForSap("urlbar").getProvider(name), `${name} isn't registered`);
  };

  // [feature, its script (skipped if that file isn't there or is switched off), check]
  const CHECKS = [
    ["Theme styles", null, () => {
      yes(style(root, "--dia-frame-color").trim(), "dia_frame.css isn't loaded");
      yes(style(root, "--dia-media-size").trim(), "dia_media.css isn't loaded");
    }],
    ["Toolbar icons", null, () => {
      exists("back-button", "reload-button", "PanelUI-menu-button");
      yes(style($("back-button"), "list-style-image").includes("dia_icons"), "the back button doesn't use dia_icons");
    }],
    ["Address bar styling", null, () => exists("urlbar", "urlbar-container", "identity-box", "trust-icon-container", "page-action-buttons")],
    ["Tab counter", "tab_counter.uc.js", () => {
      exists("alltabs-button", "tabbrowser-tabs");
      yes(/counter/.test(style($("alltabs-button"), "content", "::after")), "the number isn't drawn on #alltabs-button");
    }],
    ["Loading screen", "dia_startup.uc.js", () => yes(root.hasAttribute("dia-ready"), "it never lifted by itself")],
    ["Command bar", "command_bar.uc.js", () => {
      yes(window.BrowserCommands?.__commandBarWrapped, "BrowserCommands.openTab isn't taken over");
      yes(window.openLocation?.__commandBar, "Ctrl+L isn't taken over");
      fn(window.gURLBar, "search", "select", "handleRevert");
      fn(gURLBar.view, "autoOpen", "close");
    }],
    ["Command bar: open tabs", "command_bar_tabs.uc.js", () => provider("DiaCommandBarOpenTabs")],
    ["Command bar: commands", "command_bar_commands.uc.js", () => {
      provider("DiaCommandBarCommands");
      yes(window.diaCommandBar?.all().length, "there are no commands");
    }],
    ["Command bar: @t @b @h @a", "command_bar_scopes.uc.js", () => {
      yes(window.__diaCommandBarScopes, "the script stopped early");
      yes("searchMode" in gURLBar, "gURLBar.searchMode is missing");
      fn(gURLBar, "startQuery");
    }],
    ["Command bar: tiles", "command_bar_tiles.uc.js", () => {
      provider("UrlbarProviderTopSites");
      yes(window.__diaCommandBarTiles, "the script stopped early");
      yes(document.querySelector("#urlbar .urlbarView-results"), "the address bar's list has changed");
    }],
    ["Address bar scrolling", "urlbar_scroll_tabs.uc.js", () => fn(gBrowser.tabContainer, "advanceSelectedTab")],
    ["Spaces", "dia_spaces.uc.js", () => {
      exists("dia-spaces", "dia-move-to-space");
      yes($("dia-spaces").childElementCount, "there are no dots");
      fn(gBrowser, "addTab", "hideTab", "showTab");
    }],
    ["Split view", "split_view.uc.js", () => {
      fn(window.BrowserCommands, "addTabSplitView");
      fn(customElements.get("tab-split-view-wrapper")?.prototype, "unsplitTabs", "reverseTabs");
    }],
    ["Split view toolbars", "split_titlebars.uc.js", () => {
      exists("tabbrowser-tabpanels");
      fn(gBrowser, "addTabSplitView");
      yes(customElements.get("tab-split-view-wrapper")?.prototype.__diaKeepReplaced, "replaceTab() isn't taken over");
    }],
    ["Glance", "glance.uc.js", () => {
      const { ClickHandlerParent } = ChromeUtils.importESModule("resource:///actors/ClickHandlerParent.sys.mjs");
      fn(ClickHandlerParent.prototype, "diaGlanceOriginalContentAreaClick");
    }],
    ["Little Firefox", "little_firefox.uc.js", () => yes(window.__diaLittleFirefoxLinks, "it can't catch links from other apps")],
    ["Tab groups", "dia_tab_groups.uc.js", () => yes(window.BrowserCommands?.openTab.__diaGroups, "BrowserCommands.openTab isn't taken over")],
    ["Tidy tabs", "tidy_tabs.uc.js", () => {
      exists("dia-tidy-tabs");
      fn(gBrowser, "addTabGroup");
      yes(ChromeUtils.importESModule("moz-src:///browser/components/tabbrowser/SmartTabGrouping.sys.mjs").SmartTabGroupingManager, "SmartTabGroupingManager is missing");
    }],
    ["Archive", "auto_archive.uc.js", () => {
      exists("dia-archive-tab", "dia-archive-open");
      fn(gBrowser, "removeTab");
    }],
    ["Ctrl+Tab switcher", "ctrl_tab.uc.js", () => {
      exists("ctrlTab-panel", "ctrlTab-previews");
      yes(window.ctrlTab?.__dia, "Firefox's ctrlTab has changed");
    }],
    ["Tab sleep", "tab_sleep.uc.js", () => fn(gBrowser, "discardBrowser")],
    ["Media player", "media_player.uc.js", () => {
      exists("dia-media");
      fn(gBrowser.selectedBrowser.browsingContext.mediaController, "play", "pause", "getMetadata", "seekTo");
    }],
    ["Loading line", "loading_bar.uc.js", () => exists("dia-loading-bar")],
    ["Clean links", "link_cleaner.uc.js", () => {
      const { nsContextMenu } = ChromeUtils.importESModule("chrome://browser/content/nsContextMenu.sys.mjs");
      yes(nsContextMenu.prototype.__diaCleanCopy, "Copy Link isn't taken over");
      fn(gURLBar, "_getSelectedValueForClipboard");
    }],
    ["AI download names", "download_rename.uc.js", () => yes(window.__diaDownloadRename, "the script stopped early")],
    ["Extensions drawer", "dia_drawer.uc.js", () => {
      exists("unified-extensions-button");
      yes(window.CustomizableUI?.AREA_ADDONS, "CustomizableUI.AREA_ADDONS is missing");
    }],
  ];

  // ---------- Checking ----------

  function scripts() {
    const { getScriptData } = ChromeUtils.importESModule("chrome://userchromejs/content/utils.sys.mjs");
    return new Map(getScriptData().map(s => [s.filename, s]));
  }

  // [{ name, reason }] for everything that's broken
  function look() {
    const installed = scripts();
    const problems = [];
    const covered = new Set();
    for (const [name, file, check] of CHECKS) {
      if (file) {
        covered.add(file);
        const script = installed.get(file);
        if (!script || !script.isEnabled) continue;
        if (!script.isRunning) {
          problems.push({ name, reason: `${file} stopped with an error while loading` });
          continue;
        }
      }
      try {
        check();
      } catch (e) {
        problems.push({ name, reason: e.message });
      }
    }
    // Scripts without a check of their own (copy_link, or ones added later)
    for (const [file, script] of installed) {
      if (covered.has(file) || !file.endsWith(".uc.js") || !script.isEnabled || script.isRunning) continue;
      problems.push({ name: script.name || file, reason: `${file} stopped with an error while loading` });
    }
    return problems;
  }

  async function check() {
    let problems = look();
    if (problems.length) {
      await new Promise(resolve => setTimeout(resolve, RETRY_MS));
      problems = look();
    }
    return problems;
  }

  const version = () => `${Services.appinfo.version} (${Services.appinfo.appBuildID})`;

  // Errors from these scripts since Firefox started, without any web addresses in them
  function errors() {
    const lines = new Set();
    for (const message of Services.console.getMessageArray()) {
      try {
        const error = message.QueryInterface(Ci.nsIScriptError);
        if (error.flags & Ci.nsIScriptError.warningFlag) continue;
        const source = error.sourceName || "";
        if (!source.startsWith("chrome://userscripts/")) continue;
        lines.add(`${source.split("/").pop()}:${error.lineNumber} ${error.errorMessage}`);
      } catch (e) {}
    }
    return [...lines].slice(-30).map(l => l.replace(/\b(https?|file|moz-extension):\/\/\S+/g, "[address]"));
  }

  function details(problems, before) {
    const found = errors();
    return [
      `Firefox ${version()} on ${AppConstants.platform}` + (before ? `, updated from ${before}` : ""),
      "",
      "Broken:",
      ...problems.map(p => `- ${p.name}: ${p.reason}`),
      ...(found.length ? ["", "Errors from the scripts:", ...found.map(e => `- ${e}`)] : []),
    ].join("\n");
  }

  // ---------- The card ----------
  // (its styles are here so it still looks right if the theme's own don't load)

  const CSS = `
    #dia-check { position: fixed; inset: auto 20px 20px auto; z-index: 2147483000; box-sizing: border-box;
      width: 340px; max-height: 70vh; display: flex; flex-direction: column; gap: 10px; padding: 16px;
      border-radius: 10px; background: rgb(38 38 43); color: rgb(251 251 254); font: menu; font-size: 13px;
      box-shadow: 0 0 0 1px rgb(255 255 255 / 0.1), 0 12px 32px rgb(0 0 0 / 0.4);
      animation: dia-check-in 220ms cubic-bezier(0.2, 0.9, 0.3, 1); }
    #dia-check.small { width: auto; padding: 11px 18px; border-radius: 10px; }
    #dia-check b { font-size: 14px; font-weight: 650; }
    #dia-check.small b { font-size: 13px; }
    #dia-check p { margin: 0; opacity: 0.72; line-height: 1.4; }
    #dia-check ul { margin: 0; padding: 0; list-style: none; overflow: auto; }
    #dia-check li { padding: 5px 10px; border-radius: 10px; }
    #dia-check li:nth-child(odd) { background: rgb(255 255 255 / 0.05); }
    #dia-check div { display: flex; justify-content: flex-end; gap: 8px; }
    #dia-check button { appearance: none; margin: 0; padding: 7px 14px; border: none; border-radius: 10px;
      background: rgb(255 255 255 / 0.1); color: inherit; font: inherit; font-weight: 600; }
    #dia-check button.main { background: rgb(200 204 212); color: rgb(21 20 26); }
    #dia-check button:hover { filter: brightness(1.15); }
    #dia-check button:focus-visible { outline: 2px solid rgb(200 204 212); outline-offset: 2px; }
    @keyframes dia-check-in { from { opacity: 0; translate: 0 10px; } }
    @media (prefers-reduced-motion: reduce) { #dia-check { animation: none; } }`;

  const make = (tag, text) => {
    const element = document.createElementNS(HTML, tag);
    if (text) element.textContent = text;
    return element;
  };
  let card = null;
  let cardTimer = null;

  function show(...content) {
    clearTimeout(cardTimer);
    card?.remove();
    card = make("div");
    card.id = "dia-check";
    card.append(make("style", CSS), ...content);
    root.append(card);
  }
  const hide = () => {
    card?.remove();
    card = null;
  };

  function say(text) {
    show(make("b", text));
    card.classList.add("small");
    cardTimer = setTimeout(hide, 3500);
  }

  function report(problems, before, onClose) {
    const count = problems.length;
    const what = count == 1 ? "1 feature isn't working" : `${count} features aren't working`;
    const list = make("ul");
    list.append(...problems.map(p => make("li", p.name)));
    const buttons = make("div");
    const close = make("button", "Close");
    close.addEventListener("click", () => {
      hide();
      onClose?.();
    });
    const copy = make("button", "Copy details");
    copy.className = "main";
    copy.addEventListener("click", () => {
      Cc["@mozilla.org/widget/clipboardhelper;1"]
        .getService(Ci.nsIClipboardHelper)
        .copyString(details(problems, before));
      copy.textContent = "Copied";
    });
    buttons.append(close, copy);
    show(
      make("b", before ? `Firefox updated: ${what}` : what[0].toUpperCase() + what.slice(1)),
      make("p", "Copy the details and paste them to Claude to get this fixed. Everything else should work as normal."),
      list,
      buttons
    );
  }

  // ---------- When ----------

  async function afterUpdate() {
    const before = Services.prefs.getStringPref(PREF, "");
    const now = version();
    if (before == now) return;
    // One window is enough
    const claimed = "dia.check.running";
    const session = Services.prefs.getDefaultBranch("");
    if (session.getBoolPref(claimed, false)) return;
    session.setBoolPref(claimed, true);
    const done = () => Services.prefs.setStringPref(PREF, now);
    const problems = await check();
    if (window.closed) return;
    if (!problems.length) {
      done();
      console.log(`[Update check] Firefox ${now}: everything loads`);
      return;
    }
    console.warn("[Update check]\n" + details(problems, before));
    // Comes back at the next start until it's closed
    report(problems, before, done);
  }

  async function now() {
    const problems = await check();
    if (problems.length) report(problems, "");
    else say("Everything in your setup loads");
  }

  (window.diaCommands ??= []).push(() =>
    mainWindow()
      ? [{
          id: "check-setup",
          title: "Check setup",
          words: ["check setup", "check my setup"],
          hint: "See if every feature still loads",
          icon: "chrome://global/skin/icons/check.svg",
          run: now,
        }]
      : []
  );

  window.diaUpdateCheck = { check, now };

  const start = async () => {
    if (!mainWindow()) return;
    try {
      await SessionStore.promiseAllWindowsRestored;
    } catch (e) {}
    setTimeout(() => afterUpdate().catch(e => console.error("[Update check]", e)), WAIT_MS);
  };
  if (window.gBrowserInit?.delayedStartupFinished) start();
  else {
    const observer = subject => {
      if (subject === window || subject?.document === document) {
        Services.obs.removeObserver(observer, "browser-delayed-startup-finished");
        start();
      }
    };
    Services.obs.addObserver(observer, "browser-delayed-startup-finished");
  }
})();
