// ==UserScript==
// @name           Command bar: commands
// @description    Type a command in the command bar (+ / Ctrl+T / Ctrl+L) and press Enter:
//                   split, unsplit, swap sides
//                   tidy, undo tidy
//                   archive (the panel), archive tab
//                   copy link, little firefox, new space
//                   a space's name (or "home space" ...) to go to it
//                 The whole command typed: it's the first row, so Enter runs it, with a
//                 normal web search for the same words right under it. Part of one (2+
//                 letters): it's listed under the first row. The Actions chip (or "@a ")
//                 lists every command. Only commands that can be used right now show.
//                 Each command is added by the script of its own feature, with
//                 window.diaCommands (a list of functions, each returning its commands:
//                 { id, title, words, hint, shortcut, icon, run }).
//                 Row styles: dia_commandbar.css.
// ==/UserScript==

(function () {
  if (window.__diaCommandBarCommands || typeof gBrowser == "undefined") return;
  window.__diaCommandBarCommands = true;

  const NAME = "DiaCommandBarCommands";
  const DYNAMIC_TYPE = "diaCommand";
  const MIN_LISTED_LENGTH = 2; // letters needed before part of a command is listed
  const MAX_LISTED = 3; // most part-matches listed while searching everything

  const { ProvidersManager } = ChromeUtils.importESModule(
    "moz-src:///browser/components/urlbar/UrlbarProvidersManager.sys.mjs"
  );
  const { UrlbarProvider } = ChromeUtils.importESModule(
    "moz-src:///browser/components/urlbar/UrlbarUtils.sys.mjs"
  );
  const { UrlbarSearchUtils } = ChromeUtils.importESModule(
    "moz-src:///browser/components/urlbar/UrlbarSearchUtils.sys.mjs"
  );
  const { UrlbarResult } = ChromeUtils.importESModule(
    "chrome://browser/content/urlbar/UrlbarResult.mjs"
  );
  const { UrlbarShared } = ChromeUtils.importESModule(
    "chrome://browser/content/urlbar/UrlbarShared.mjs"
  );
  const { BrowserWindowTracker } = ChromeUtils.importESModule(
    "resource:///modules/BrowserWindowTracker.sys.mjs"
  );

  const manager = ProvidersManager.getInstanceForSap("urlbar");
  const SOURCE = UrlbarShared.RESULT_SOURCE;

  // ---------- This window's commands ----------

  const clean = text => text.trim().toLowerCase().replace(/\s+/g, " ");

  function allCommands() {
    const list = [];
    for (const source of window.diaCommands ?? []) {
      try {
        list.push(...source());
      } catch (e) {
        console.error("[command bar commands]", e);
      }
    }
    return list;
  }

  // 2: the whole command was typed, 1: the start of one of its words, 0: no match
  function score(command, query) {
    const words = command.words.map(clean);
    if (words.includes(query)) return 2;
    return [clean(command.title), ...words].some(w => w.startsWith(query) || w.includes(` ${query}`)) ? 1 : 0;
  }

  // Used by the provider below, which serves every window
  window.diaCommandBar = {
    find(text) {
      const query = clean(text);
      if (!query) return [];
      return allCommands()
        .map(command => ({ command, score: score(command, query) }))
        .filter(m => m.score > 0)
        .sort((a, b) => b.score - a.score);
    },
    all: allCommands,
    // command_bar_tabs.uc.js asks this, so a tab doesn't take the first row too
    isCommand(text) {
      return this.find(text)[0]?.score == 2;
    },
    run,
  };

  // Close the bar first, as clicking away does, then run the command
  function run(id) {
    const command = allCommands().find(c => c.id == id);
    if (!command) return;
    gBrowser.selectedBrowser.focus();
    const root = document.documentElement;
    const started = performance.now();
    const go = () => {
      if (root.hasAttribute("commandbar-open") && performance.now() - started < 1000) {
        setTimeout(go, 10);
        return;
      }
      try {
        command.run();
      } catch (e) {
        console.error(`[command bar commands] "${command.title}" failed:`, e);
      }
    };
    setTimeout(go, 0);
  }

  // In the Actions list nothing is selected while you type, so Enter would do nothing:
  // run the best match (the first one listed)
  document.getElementById("urlbar")?.addEventListener("keydown", event => {
    if (event.key != "Enter" || event.isComposing) return;
    if (!document.documentElement.hasAttribute("commandbar-open")) return;
    if (gURLBar.searchMode?.source != SOURCE.ACTIONS || gURLBar.view?.selectedElement) return;
    const best = window.diaCommandBar.find(gURLBar.value)[0];
    if (!best) return;
    event.preventDefault();
    event.stopPropagation();
    run(best.command.id);
  }, true);

  // ---------- The provider ----------

  const topWindow = () => BrowserWindowTracker.getTopWindow();

  class DiaCommandsProvider extends UrlbarProvider {
    get name() {
      return NAME;
    }

    // HEURISTIC: Firefox asks it before filling the first row
    get type() {
      return UrlbarShared.PROVIDER_TYPE.HEURISTIC;
    }

    async isActive(queryContext) {
      const win = topWindow();
      if (!win?.diaCommandBar || !win.document.documentElement.hasAttribute("commandbar-open")) return false;
      if (queryContext.searchMode) return queryContext.searchMode.source == SOURCE.ACTIONS;
      return queryContext.trimmedSearchString.length >= MIN_LISTED_LENGTH;
    }

    startQuery(queryContext, addCallback) {
      const bar = topWindow()?.diaCommandBar;
      if (!bar) return;
      const inActions = !!queryContext.searchMode;
      const text = queryContext.trimmedSearchString;

      let matches = text ? bar.find(text) : bar.all().map(command => ({ command, score: 0 }));
      if (!matches.length) return;

      let index = 1;
      if (!inActions && matches[0].score == 2) {
        addCallback(this, this.#row(matches[0].command, {
          heuristic: true,
          // Ranked ahead of Firefox's own first-row candidates
          group: UrlbarShared.RESULT_GROUP.HEURISTIC_TEST,
        }));
        matches = matches.slice(1);
        // Firefox drops its own search row when something else is first: keep one, so
        // the word can still be searched for
        const engine = UrlbarSearchUtils.getDefaultEngine(queryContext.isPrivate);
        if (engine) {
          addCallback(this, new UrlbarResult({
            type: UrlbarShared.RESULT_TYPE.SEARCH,
            source: SOURCE.SEARCH,
            suggestedIndex: index++,
            hideRowLabel: true, // no "Google suggestions" heading over it
            payload: {
              engine: engine.name,
              icon: UrlbarShared.ICON.SEARCH_GLASS,
              query: queryContext.searchString.trim(),
              title: queryContext.searchString.trim(),
            },
          }));
        }
      }
      if (!inActions) matches = matches.slice(0, MAX_LISTED);
      for (const { command } of matches) {
        addCallback(this, this.#row(command, inActions ? {} : { suggestedIndex: index++ }));
      }
    }

    #row(command, options) {
      return new UrlbarResult({
        type: UrlbarShared.RESULT_TYPE.DYNAMIC,
        source: SOURCE.ACTIONS,
        payload: {
          dynamicType: DYNAMIC_TYPE,
          commandId: command.id,
          title: command.title,
          hint: command.hint || "",
          shortcut: command.shortcut || "",
          icon: command.icon || "chrome://browser/skin/window.svg",
          colour: command.colour || "",
        },
        ...options,
      });
    }

    getViewTemplate() {
      return {
        attributes: { selectable: true },
        children: [
          {
            name: "content",
            tag: "span",
            attributes: { class: "urlbarView-no-wrap" },
            children: [
              { name: "icon", tag: "img", attributes: { class: "urlbarView-favicon" } },
              { name: "title", tag: "span" },
              { name: "hint", tag: "span" },
              { name: "shortcut", tag: "span" },
            ],
          },
        ],
      };
    }

    getViewUpdate(result) {
      const { title, hint, shortcut, icon, colour } = result.payload;
      return {
        icon: { attributes: { src: icon, "data-colour": colour || null } },
        title: { textContent: title },
        hint: { textContent: hint },
        shortcut: { textContent: shortcut },
      };
    }

    onEngagement(queryContext, controller, details) {
      topWindow()?.diaCommandBar?.run(details.result.payload.commandId);
    }
  }

  // ---------- One provider for all windows ----------
  // The provider belongs to whichever window registered it. When that window closes,
  // it's removed and another open window registers a new one.
  const TOPIC = "dia-command-bar-commands-reregister";

  function register() {
    try {
      if (manager.providers.some(p => p.name == NAME)) return;
      const provider = new DiaCommandsProvider();
      manager.registerProvider(provider);
      window.addEventListener("unload", () => {
        try {
          manager.unregisterProvider(provider);
        } catch (e) {}
        Services.obs.notifyObservers(null, TOPIC);
      }, { once: true });
    } catch (e) {
      console.error("[command bar commands] couldn't add the commands:", e);
    }
  }

  Services.obs.addObserver(register, TOPIC);
  window.addEventListener("unload", () => Services.obs.removeObserver(register, TOPIC), { once: true });
  register();
})();
