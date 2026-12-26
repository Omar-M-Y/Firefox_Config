// ==UserScript==
// @name           Download card
// @description    A small card in the bottom corner for each download: how far it is, and
//                 when it's done, "Open" and "Show in folder". It leaves by itself a few
//                 seconds after the download is done, but waits while the mouse is on it
//                 or you're in another app. The cross only hides the card: the download
//                 carries on, and the card comes back when it's done.
//                 A finished file can be dragged from the card into an email, an upload
//                 box, a folder or another app.
//                 It appears in the window you're using. All downloads: Ctrl+J.
//                 Setting (user.js): dia.downloads.card-seconds, how long it stays.
//                 Its look: styles/panels/download-card.css
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { html, isPrivate, siteOf, cssTime, onClose, cornerCards, dragFile } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
  const { DownloadUtils } = ChromeUtils.importESModule("resource://gre/modules/DownloadUtils.sys.mjs");

  const { BrowserWindowTracker } = ChromeUtils.importESModule("resource:///modules/BrowserWindowTracker.sys.mjs");

  const staySeconds = () => Services.prefs.getIntPref("dia.downloads.card-seconds", 8);
  const FINISHED = ["done", "failed", "blocked"];

  // ---------- Which window shows it ----------
  // Every window hears about every download. The one in front when it starts takes it, and
  // leaves its number on the download (_diaCardWindow) so the others stay out of it.

  const windowId = window.docShell.outerWindowID;

  function inFront() {
    const front = BrowserWindowTracker.getTopWindow({ private: isPrivate, allowPopups: true });
    return front?.document === document;
  }

  function isMine(download) {
    if (download._diaCardWindow == windowId) return true;
    if (download._diaCardWindow == "none") return false; // a screenshot, which has its own card
    const owner = Services.wm.getOuterWindowWithId(download._diaCardWindow ?? 0);
    if ((owner && !owner.closed) || !inFront()) return false;
    download._diaCardWindow = windowId;
    // its window was closed halfway: show it again here
    if (stateOf(download) == "running") download._diaCardShown = "";
    return true;
  }

  // ---------- What to say about a download ----------

  function stateOf(download) {
    if (download.succeeded) return "done";
    if (download.error?.becauseBlocked || download.hasBlockedData) return "blocked";
    if (download.error) return "failed";
    if (download.canceled) return "canceled"; // or paused
    return "running";
  }

  function textFor(download, state, card) {
    if (state == "failed") return "Download failed";
    if (state == "blocked") return "Blocked: this file may be harmful";
    if (state == "done") {
      const size = download.target.size;
      const from = siteOf(download.source.referrerInfo?.originalReferrer?.spec) || siteOf(download.source.url);
      return [size ? DownloadUtils.convertByteUnits(size).join(" ") : "Done", from].filter(Boolean).join(" · ");
    }
    // "8s left — 1.1 of 11.1 MB"
    const [text, secondsLeft] = DownloadUtils.getDownloadStatusNoRate(
      download.currentBytes,
      download.hasProgress ? download.totalBytes : -1,
      download.speed,
      card.secondsLeft
    );
    card.secondsLeft = secondsLeft;
    return text;
  }

  // ---------- What the buttons do ----------

  async function open(download, card) {
    if (!(await IOUtils.exists(download.target.path))) {
      card.status.textContent = "The file was moved or deleted";
      return;
    }
    // Firefox's own way: a PDF opens in a tab, the rest in its own app
    await window.DownloadsCommon.openDownload(download);
    remove(download);
  }

  // Dragging the card drags the file
  function drag(event, download, card) {
    if (card.state != "done") {
      event.preventDefault();
      return;
    }
    card.dragging = dragFile(event, download.target.path);
    if (!card.dragging) card.status.textContent = "The file was moved or deleted";
  }

  function dragDone(download, card) {
    card.dragging = false;
    leaveSoon(download);
  }

  async function showInFolder(download) {
    await download.showContainingDirectory();
    remove(download);
  }

  async function cancel(download) {
    remove(download);
    await download.cancel();
    await download.removePartialData(); // the unfinished file
  }

  const BUTTONS = {
    running: [["Cancel", cancel]],
    done: [["Open", open], ["Show in folder", showInFolder]],
    failed: [["Try again", download => download.start()]],
    // Allowing a blocked file anyway is left to Firefox's own list, with its warnings
    blocked: [["See all downloads", download => (window.BrowserCommands.downloadsUI(), remove(download))]],
  };

  // ---------- The cards ----------

  const cards = new Map(); // download -> its card

  const stack = cornerCards();

  function create(download) {
    const card = {
      state: "",
      secondsLeft: undefined,
      timer: 0,
      dragging: false,
      icon: html("img", { class: "dia-download-icon", alt: "", draggable: "false" }), // (or it drags only the picture)
      name: html("div", "dia-download-name"),
      status: html("div", "dia-download-status"),
      buttons: html("div", "dia-download-buttons"),
    };
    card.element = html("div", {
      class: "dia-download",
      onmouseenter: () => clearTimeout(card.timer),
      onmouseleave: () => leaveSoon(download),
      ondragstart: event => drag(event, download, card),
      ondragend: () => dragDone(download, card),
    },
      card.icon,
      html("div", "dia-download-text", card.name, card.status),
      html("button", { class: "dia-download-hide", title: "Hide", onclick: () => remove(download) }),
      card.buttons,
      html("div", "dia-download-progress")
    );
    cards.set(download, card);
    stack.append(card.element);
    return card;
  }

  function update(download) {
    const state = stateOf(download);
    if (state == "canceled") {
      remove(download);
      download._diaCardShown = "";
      return;
    }
    if (!download.target?.path) return;
    let card = cards.get(download);
    if (!card) {
      // Already shown in this state, and hidden or gone since
      if (download._diaCardShown == state) return;
      card = create(download);
    }
    const name = PathUtils.filename(download.target.path);
    if (card.name.textContent != name) {
      card.name.textContent = card.name.title = name;
      card.icon.src = `moz-icon://${encodeURIComponent(name)}?size=32`;
    }
    card.status.textContent = textFor(download, state, card);
    card.element.toggleAttribute("unknown-size", state == "running" && !download.hasProgress);
    card.element.style.setProperty("--progress", state == "done" ? 1 : download.progress / 100);

    if (card.state == state) return;
    card.state = download._diaCardShown = state;
    card.element.setAttribute("state", state);
    card.element.draggable = state == "done";
    card.buttons.replaceChildren(...BUTTONS[state].map(([label, run]) =>
      html("button", {
        onclick: () => Promise.resolve(run(download, card)).catch(e => console.error("[Download card]", e)),
      }, label)
    ));
    leaveSoon(download);
  }

  // Once it's finished, and only while you can see it
  function leaveSoon(download) {
    const card = cards.get(download);
    if (!card) return;
    clearTimeout(card.timer);
    if (!FINISHED.includes(card.state) || card.dragging) return;
    if (card.element.matches(":hover") || document.documentElement.matches(":-moz-window-inactive")) return;
    card.timer = setTimeout(() => remove(download), staySeconds() * 1000);
  }

  function remove(download) {
    const card = cards.get(download);
    if (!card) return;
    cards.delete(download);
    clearTimeout(card.timer);
    card.element.setAttribute("closing", "");
    setTimeout(() => card.element.remove(), cssTime("--dur-micro"));
  }

  // Back from another app: now the time starts; going away pauses all timers
  window.addEventListener("activate", () => {
    for (const download of cards.keys()) leaveSoon(download);
  });
  window.addEventListener("deactivate", () => {
    for (const card of cards.values()) clearTimeout(card.timer);
  });

  // ---------- Listening ----------

  let starting = true; // the list first goes through all the old ones
  const view = {
    onDownloadAdded(download) {
      if (!starting && isMine(download)) update(download);
    },
    onDownloadChanged(download) {
      if (starting) return;
      const resumed =
        !download._diaCardWindow &&
        !download.succeeded &&
        !download.canceled &&
        !download.error &&
        !download.stopped;
      if ((download._diaCardWindow || resumed) && isMine(download)) update(download);
    },
    onDownloadRemoved: remove,
  };

  let list;
  Downloads.getList(isPrivate ? Downloads.PRIVATE : Downloads.PUBLIC)
    .then(async found => {
      if (window.closed) return;
      list = found;
      await list.addView(view);
      starting = false;
      window.__diaDownloadCard = true; // for update_check.uc.js
    })
    .catch(e => console.error("[Download card] couldn't start:", e));
  onClose(() => list?.removeView(view));
})();
