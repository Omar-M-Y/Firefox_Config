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
//                 Which sites: dia_tiles.sys.mjs. Styles: dia_commandbar.css.
// ==/UserScript==

(function () {
  if (window.__diaCommandBarTiles || typeof gURLBar == "undefined") return;
  window.__diaCommandBarTiles = true;

  const urlbar = document.getElementById("urlbar");
  if (!urlbar) return;
  const { DiaTiles } = ChromeUtils.importESModule("chrome://userscripts/content/dia_tiles.sys.mjs");
  const XHTML = "http://www.w3.org/1999/xhtml";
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
    if (index >= 0) {
      gURLBar.inputField.setAttribute("aria-activedescendant", row.children[index].id);
    }
  }

  function open(tile, behind) {
    const inNewTab = Services.prefs.getBoolPref("browser.urlbar.openintab", false);
    if (behind) {
      openTrustedLinkIn(tile.url, "tab", { inBackground: true });
      return;
    }
    const where = inNewTab && !gBrowser.selectedTab.isEmpty ? "tab" : "current";
    // Close the bar first, as Esc does
    try { gURLBar.view.close(); } catch (e) {}
    try { gURLBar.handleRevert(); } catch (e) {}
    gBrowser.selectedBrowser.focus();
    openTrustedLinkIn(tile.url, where, { inBackground: false });
  }

  function build() {
    const view = urlbar.querySelector(".urlbarView");
    if (!view) return false;
    if (row?.isConnected) return true;
    row = document.createElementNS(XHTML, "div");
    row.id = "dia-cb-tiles";
    row.setAttribute("role", "listbox");
    row.setAttribute("aria-label", "Most used sites");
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
  // tile: those get a square of the opposite shade ([backing], dia_commandbar.css)
  const shades = new Map(); // icon address -> how light it is (0-1), or -1: leave alone
  function pixels(img) {
    const canvas = document.createElementNS(XHTML, "canvas");
    canvas.width = canvas.height = 24;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, 24, 24);
    return ctx.getImageData(0, 0, 24, 24).data;
  }
  // Firefox's globe, for sites without an icon: it already takes the bar's text colour
  let globe = null;
  function globePixels() {
    return (globe ??= (async () => {
      const img = document.createElementNS(XHTML, "img");
      img.src = "page-icon:https://no-icon.invalid/";
      await img.decode();
      return pixels(img).join();
    })());
  }
  async function shadeOf(img) {
    if (shades.has(img.src)) return shades.get(img.src);
    let shade = -1;
    try {
      await img.decode();
      const data = pixels(img);
      if (data.join() == (await globePixels())) return -1; // not kept: it may get an icon later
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
    if (shade < 0 || !box.isConnected) return;
    const [r, g, b] = getComputedStyle(row).color.match(/[\d.]+/g).map(Number);
    const darkBar = (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.5; // light text
    if (darkBar && shade < 0.25) box.setAttribute("backing", "light");
    else if (!darkBar && shade > 0.88) box.setAttribute("backing", "dark");
  }

  function draw() {
    if (!build()) return;
    const tiles = (drawn = DiaTiles.current?.tiles ?? []);
    row.replaceChildren(...tiles.map((tile, i) => {
      const el = document.createElementNS(XHTML, "div");
      el.id = `dia-cb-tile-${i}`;
      el.className = "dia-cb-tile";
      el.setAttribute("role", "option");
      el.title = tile.host;
      el.toggleAttribute("pinned", tile.pinned);
      const box = document.createElementNS(XHTML, "span");
      box.className = "dia-cb-tile-icon";
      const icon = document.createElementNS(XHTML, "img");
      icon.src = tile.icon;
      icon.alt = "";
      box.append(icon);
      const name = document.createElementNS(XHTML, "span");
      name.className = "dia-cb-tile-name";
      name.textContent = tile.name;
      el.append(box, name);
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
  function openMenu(tile, event) {
    if (!menu) {
      menu = document.createXULElement("menupopup");
      menu.id = "dia-cb-tile-menu";
      const item = (id, run) => {
        const el = document.createXULElement("menuitem");
        el.id = id;
        el.addEventListener("command", run);
        menu.append(el);
      };
      item("dia-cb-tile-pin", () => DiaTiles.pin(menuTile.host, !menuTile.pinned).then(draw));
      item("dia-cb-tile-hide", () => DiaTiles.hide(menuTile.host).then(draw));
      urlbar.append(menu); // inside the bar, so using it doesn't count as clicking away
    }
    menuTile = tile;
    menu.querySelector("#dia-cb-tile-pin").setAttribute("label", tile.pinned ? "Don't keep first" : "Keep first");
    menu.querySelector("#dia-cb-tile-hide").setAttribute("label", `Take ${tile.name} off the tiles`);
    menu.openPopupAtScreen(event.screenX, event.screenY, true, event);
  }

  // ---------- Keyboard ----------
  urlbar.addEventListener("keydown", event => {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || !showing()) return;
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
        gURLBar.inputField.removeAttribute("aria-activedescendant");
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
  new MutationObserver(() => {
    if (inCommandBar()) {
      draw();
      if (!DiaTiles.current) DiaTiles.refresh().then(draw);
    } else {
      select(-1);
      // For the next time, so the tiles never change while you look at them
      setTimeout(() => inCommandBar() || DiaTiles.refresh(), 1500);
    }
  }).observe(root, { attributes: true, attributeFilter: ["commandbar-open"] });
  setTimeout(() => DiaTiles.current ?? DiaTiles.refresh(), 2500);

  (window.diaCommands ??= []).push(() =>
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
