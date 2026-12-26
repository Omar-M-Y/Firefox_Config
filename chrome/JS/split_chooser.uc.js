// ==UserScript==
// @name           Tab chooser in a new split
// @description    The empty side of a new split view shows your open tabs as pictures, two in
//                 a row, like the card when you rest the mouse on a tab. Click one to put it
//                 there; the arrow keys move between them. The cursor starts in the search box above.
//                 The page is Firefox's own (about:opentabs). It still decides which tabs
//                 to offer and does the switching; only its list is replaced.
//                 Its look: styles/firefox-pages/split-chooser.css
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const COLUMNS = 2; // (also in the style file)
  const { PageThumbs } = ChromeUtils.importESModule("resource://gre/modules/PageThumbs.sys.mjs");

  window.addEventListener("DOMContentLoaded", event => {
    if (event.target.documentURI != "about:opentabs") return;
    fillPage(event.target.defaultView).catch(e => console.error("[Split chooser]", e));
  }, true);

  async function fillPage(pageWindow) {
    const { document, customElements, IntersectionObserver } = pageWindow; // the page's, not this window's
    await customElements.whenDefined("splitview-opentabs");
    const page = document.querySelector("splitview-opentabs"); // Firefox's title, search box and list
    if (!page) return;

    const make = (tag, className, ...children) => {
      const element = document.createElement(tag);
      element.className = className;
      element.append(...children);
      return element;
    };
    const grid = make("div", "dia-chooser");
    const cards = new Map(); // tab -> its card

    // ---------- A card ----------

    function makeCard(tab) {
      const picture = make("span", "dia-chooser-picture");
      const title = make("span", "dia-chooser-title");
      const site = make("span", "dia-chooser-site");
      const card = make("button", "dia-chooser-card", picture, title, site);
      card.addEventListener("click", () => page.onTabListRowClick({ originalTarget: { tabElement: tab } }));
      return Object.assign(card, { tab, picture, titleText: title, siteText: site });
    }

    function siteOf(address) {
      const url = URL.parse(address);
      return url?.hostname.replace(/^www\./, "") || address;
    }

    function updateCard(card) {
      const { tab } = card;
      const address = tab.linkedBrowser?.currentURI?.spec ?? "";
      card.titleText.textContent = tab.label;
      card.siteText.textContent = siteOf(address);

      // In the middle until there's a picture, and for tabs that are asleep
      const icon = /^(data|chrome|page-icon):/.test(tab.image ?? "") ? tab.image : "chrome://global/skin/icons/defaultFavicon.svg";
      card.picture.style.setProperty("--dia-tab-icon", `url("${CSS.escape(icon)}")`);

      // A new picture only when the page has changed
      const showing = `${address} ${tab.hasAttribute("pending")} ${tab.hasAttribute("busy")}`;
      if (card.showing == showing) return;
      card.showing = showing;
      onScreen.unobserve(card); // looking again reports it again
      onScreen.observe(card);
    }

    // ---------- Pictures ----------

    // Taken when a card comes into view, so a hundred open tabs don't slow it down
    const onScreen = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        onScreen.unobserve(target);
        takePicture(target);
      }
    }, { rootMargin: "200px" });

    async function takePicture(card) {
      const { tab, picture, showing } = card;
      if (tab.closing || !tab.isConnected || !tab.linkedBrowser?.isConnected) return;
      if (tab.hasAttribute("pending")) {
        picture.replaceChildren();
        return;
      }
      if (!picture.clientWidth || !picture.clientHeight) {
        card.showing = ""; // not laid out yet: retry next time it updates
        return;
      }
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(picture.clientWidth * pageWindow.devicePixelRatio);
      canvas.height = Math.round(picture.clientHeight * pageWindow.devicePixelRatio);
      try {
        const taken = await PageThumbs.captureTabPreviewThumbnail(tab.linkedBrowser, canvas);
        if (taken && card.showing == showing) picture.replaceChildren(canvas);
      } catch (e) {
        console.error("[Split chooser] couldn't take a picture:", e); // (its icon stays)
      }
    }

    // ---------- The grid ----------

    function update() {
      const list = page.renderRoot.querySelector("moz-card");
      if (!list) {
        for (const card of cards.values()) onScreen.unobserve(card);
        cards.clear();
        grid.replaceChildren();
        return; // nothing to choose from
      }
      const tabs = page.nonSplitViewUnpinnedTabs; // the ones that match the search
      for (const [tab, card] of cards) {
        if (tabs.includes(tab)) continue;
        onScreen.unobserve(card);
        card.remove();
        cards.delete(tab);
      }
      tabs.forEach((tab, index) => {
        if (!cards.has(tab)) cards.set(tab, makeCard(tab));
        const card = cards.get(tab);
        if (grid.children[index] != card) grid.insertBefore(card, grid.children[index] ?? null);
        updateCard(card);
      });
      if (!grid.isConnected) page.renderRoot.append(grid);
      // Firefox's list, but not when it says that nothing was found
      list.style.display = tabs.length ? "none" : "";
    }

    grid.addEventListener("keydown", event => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS }[event.key];
      if (!step) return;
      event.preventDefault();
      const all = [...grid.children];
      all[all.indexOf(event.target.closest(".dia-chooser-card")) + step]?.focus();
    });

    // Firefox calls this each time a tab opens, closes or changes, and as you search
    const { updated } = page;
    page.updated = function (...args) {
      updated.apply(this, args);
      try {
        update();
      } catch (e) {
        console.error("[Split chooser]", e);
      }
    };
    update();

    // The cursor in the search box, unless you've gone somewhere else meanwhile
    const browser = pageWindow.browsingContext.embedderElement;
    await customElements.whenDefined("moz-input-search"); // Firefox builds it a little later
    const search = page.renderRoot.querySelector("moz-input-search");
    await search?.updateComplete;
    if (!search || browser != gBrowser.selectedBrowser || window.document.documentElement.hasAttribute("commandbar-open")) return;
    browser.focus();
    search.focus();
  }
})();
