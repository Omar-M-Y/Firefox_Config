// ==UserScript==
// @name           Command bar: tiles for your most used sites
// @description    The empty command bar (+ / Ctrl+T) shows the sites you use most as a
//                 row of tiles, with other pages you use and recent searches as a list
//                 below. They go as soon as you type.
//                   Click: open. Middle-click or Ctrl+click: open behind, bar stays open.
//                   Arrow keys: Down to reach the tiles, Left / Right along them, Down
//                   again for the list; Enter opens.
//                   Right-click: keep a site first, or take it off the tiles.
//                 "Show hidden tiles" in the command bar brings back the ones taken off.
//                 Which sites: lib/tiles.sys.mjs. Styles: styles/command-bar/.
// ==/UserScript==

(function () {
  const { html, xul, addCommands, onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  if (typeof gURLBar == "undefined") return;

  const urlbar = document.getElementById("urlbar");
  if (!urlbar) return;
  window.__diaCommandBarTiles = true; // for update_check.uc.js
  const { DiaTiles } = ChromeUtils.importESModule("chrome://userscripts/content/lib/tiles.sys.mjs");
  const root = document.documentElement;
  const inCommandBar = () => root.hasAttribute("commandbar-open");

  let row = null; // the row of tiles
  let menu = null;
  let menuTile = null;
  let drawn = []; // the sites the tiles stand for right now
  let selected = -1; // the tile reached with the arrow keys

  const showing = () =>
    !!row?.children.length && inCommandBar() && gURLBar.view?.isOpen && row.getBoundingClientRect().height > 0;

  function select(index) {
    selected = index;
    [...(row?.children ?? [])].forEach((el, i) => {
      el.toggleAttribute("selected", i == index);
      el.setAttribute("aria-selected", i == index);
    });
    if (index >= 0 && row?.children[index]) {
      gURLBar.inputField.setAttribute("aria-activedescendant", row.children[index].id);
    } else {
      gURLBar.inputField?.removeAttribute("aria-activedescendant");
    }
  }

  function open(tile, behind, flip = false) {
    if (!tile) return;
    const inNewTab = !!window.diaOpensInNewTab?.(); // (commandbar.uc.js)
    if (behind) {
      openTrustedLinkIn(tile.url, "tab", { inBackground: true });
      return;
    }
    let where = inNewTab && !gBrowser.selectedTab.isEmpty ? "tab" : "current";
    if (flip) where = where == "tab" ? "current" : "tab";
    // Close the bar first, as Esc does, without reverting the URL on blur
    window.diaMarkCommandBarPick?.();
    try { gURLBar.view.close(); } catch (e) {}
    try { gURLBar.handleRevert(); } catch (e) {}
    gBrowser.selectedBrowser.focus();
    openTrustedLinkIn(tile.url, where, { inBackground: false });
  }

  function build() {
    const view = urlbar.querySelector(".urlbarView");
    if (!view) return false;
    if (row?.isConnected) return true;
    row = html("div", { id: "dia-cb-tiles", role: "listbox", "aria-label": "Most used sites" });
    // above the list: before whichever part of the view holds the results
    const list = [...view.children].find(
      el => el.matches(".urlbarView-results") || el.querySelector(".urlbarView-results")
    );
    view.insertBefore(row, list ?? null);
    // mousedown would move the focus out of the bar and close it
    row.addEventListener("mousedown", event => {
      event.preventDefault();
      event.stopPropagation();
    });
    return true;
  }

  // A black icon (GitHub's) can't be seen on a dark tile, nor a white one on a light
  // tile: those get a square of the opposite shade ([backing], styles/command-bar/)
  const shades = new Map(); // icon address -> how light it is (0-1), or -1: leave alone
  function pixels(img) {
    const canvas = html("canvas");
    canvas.width = canvas.height = 24;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, 24, 24);
    return ctx.getImageData(0, 0, 24, 24).data;
  }
  // Firefox's globe, for sites without an icon: it already takes the bar's text colour
  let globe = null;
  function globePixels() {
    return (globe ??= (async () => {
      const img = html("img", { src: "page-icon:https://no-icon.invalid/" });
      await img.decode();
      return pixels(img).join();
    })().catch(() => {
      globe = null;
      return null;
    }));
  }
  async function shadeOf(img) {
    if (shades.has(img.src)) return shades.get(img.src);
    let shade = -1;
    try {
      await img.decode();
      const data = pixels(img);
      const globeData = await globePixels();
      if (globeData && data.join() == globeData) return -1; // not kept: it may get an icon later
      let sum = 0, n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        sum += (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
        n++;
      }
      // an icon that fills its square has its own background
      if (n && n < 24 * 24 * 0.95) shade = sum / n;
    } catch (e) {
      return -1;
    }
    shades.set(img.src, shade);
    return shade;
  }
  async function backing(box, img) {
    const shade = await shadeOf(img);
    if (shade < 0 || !box.isConnected || !row?.isConnected || !inCommandBar()) return;
    const rgb = getComputedStyle(row).color.match(/[\d.]+/g);
    if (!rgb || rgb.length < 3) return;
    const [r, g, b] = rgb.map(Number);
    const darkBar = (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.5; // light text
    if (darkBar && shade < 0.25) box.setAttribute("backing", "light");
    else if (!darkBar && shade > 0.88) box.setAttribute("backing", "dark");
  }

  function draw() {
    if (!build()) return;
    const tiles = (drawn = DiaTiles.current?.tiles ?? []);
    row.replaceChildren(...tiles.map((tile, i) => {
      const el = html(
        "div",
        { id: `dia-cb-tile-${i}`, class: "dia-cb-tile", role: "option", title: tile.host },
        html("span", "dia-cb-tile-icon", html("img", { src: tile.icon, alt: "" })),
        html("span", "dia-cb-tile-name", tile.name)
      );
      el.toggleAttribute("pinned", tile.pinned);
      el.addEventListener("click", event => open(tile, event.ctrlKey || event.metaKey));
      el.addEventListener("auxclick", event => event.button == 1 && open(tile, true));
      el.addEventListener("contextmenu", event => {
        event.preventDefault();
        event.stopPropagation();
        openMenu(tile, event);
      });
      return el;
    }));
    for (const box of row.querySelectorAll(".dia-cb-tile-icon")) backing(box, box.firstChild);
    urlbar.toggleAttribute("dia-tiles", !!tiles.length);
    select(-1);
  }

  // ---------- Right-click menu ----------
  function afterMenuChange() {
    draw();
    if (inCommandBar() && gURLBar.view?.isOpen) {
      gURLBar.startQuery({ allowAutofill: false, event: null });
    }
  }

  function openMenu(tile, event) {
    if (!menu) {
      menu = xul(
        "menupopup",
        { id: "dia-cb-tile-menu" },
        xul("menuitem", {
          id: "dia-cb-tile-pin",
          oncommand: () => DiaTiles.pin(menuTile.host, !menuTile.pinned).then(afterMenuChange),
        }),
        xul("menuitem", {
          id: "dia-cb-tile-hide",
          oncommand: () => DiaTiles.hide(menuTile.host).then(afterMenuChange),
        })
      );
      urlbar.append(menu); // inside the bar, so using it doesn't count as clicking away
    }
    menuTile = tile;
    menu.querySelector("#dia-cb-tile-pin").setAttribute("label", tile.pinned ? "Don't keep first" : "Keep first");
    menu.querySelector("#dia-cb-tile-hide").setAttribute("label", `Take ${tile.name} off the tiles`);
    menu.openPopupAtScreen(event.screenX, event.screenY, true, event);
  }

  // ---------- Keyboard ----------
  urlbar.addEventListener("keydown", event => {
    if (event.isComposing || !showing()) return;
    const modified = event.ctrlKey || event.altKey || event.metaKey || event.shiftKey;
    if (modified) {
      if (selected >= 0 && event.key == "Enter" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        const behind = event.ctrlKey || event.metaKey;
        const flip = !behind && event.altKey;
        open(drawn[selected], behind, flip);
      }
      return;
    }
    const last = row.children.length - 1;
    const stop = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const inList = gURLBar.view.selectedRowIndex ?? -1;
    if (selected < 0) {
      if (event.key == "ArrowDown" && inList < 0) {
        stop();
        select(0);
      } else if (event.key == "ArrowUp" && inList == 0) {
        stop();
        gURLBar.view.clearSelection();
        gURLBar.value = "";
        select(0);
      }
      return;
    }
    switch (event.key) {
      case "ArrowRight":
        stop();
        select(selected == last ? 0 : selected + 1);
        break;
      case "ArrowLeft":
        stop();
        select(selected == 0 ? last : selected - 1);
        break;
      case "ArrowUp":
        stop();
        select(-1);
        break;
      case "Enter":
        stop();
        open(drawn[selected], false);
        break;
      default: // Down goes on to the list; anything else is for the bar itself
        select(-1);
    }
  }, true);
  urlbar.addEventListener("input", () => selected >= 0 && select(-1));

  // ---------- When ----------
  const observer = new MutationObserver(() => {
    if (inCommandBar()) {
      draw();
      if (!DiaTiles.current) DiaTiles.refresh().then(draw);
    } else {
      select(-1);
      // For the next time, so the tiles never change while you look at them
      setTimeout(() => inCommandBar() || DiaTiles.refresh(), 1500);
    }
  });
  observer.observe(root, { attributes: true, attributeFilter: ["commandbar-open"] });
  onClose(() => observer.disconnect());
  setTimeout(() => DiaTiles.current ?? DiaTiles.refresh(), 2500);

  addCommands(() =>
    DiaTiles.hiddenCount
      ? [{
          id: "restore-tiles",
          title: "Show hidden tiles",
          words: ["show hidden tiles", "restore tiles", "reset tiles"],
          hint: "Bring back the sites taken off the command bar's tiles",
          run: () => DiaTiles.restoreHidden(),
        }]
      : []
  );
})();
