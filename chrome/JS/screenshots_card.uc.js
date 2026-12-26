// ==UserScript==
// @name           Screenshot card
// @description    After a screenshot (Ctrl+Shift+S), a small card in the bottom corner with
//                 the picture and "Copy", "Save" and "Open". It replaces the big preview
//                 Firefox shows for a whole page.
//                 Until you've copied or saved it, the card stays. After that it leaves by
//                 itself, like the download card, but waits while the mouse is on it.
//                 A saved one can be dragged from the card into an email, an upload box, a
//                 folder or another app.
//                 "Open" on one you haven't saved opens a temporary copy.
//                 Setting (user.js): dia.downloads.card-seconds, how long it stays.
//                 Its look: styles/panels/screenshot-card.css. Firefox's side of it:
//                 lib/screenshots.sys.mjs.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { html, isPrivate, cssTime, cornerCards, dragFile } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);
  const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
  const { BrowserUtils } = ChromeUtils.importESModule("resource://gre/modules/BrowserUtils.sys.mjs");
  const { getFilename } = ChromeUtils.importESModule("chrome://browser/content/screenshots/fileHelpers.mjs");
  ChromeUtils.importESModule("chrome://userscripts/content/lib/screenshots.sys.mjs");

  const staySeconds = () => Services.prefs.getIntPref("dia.downloads.card-seconds", 8);
  const LONGEST_SMALL_PICTURE = 150; // the tallest it gets on the card, in pixels

  // ---------- The card ----------

  /**
   * Shows a card for a picture. already: "copied" when Firefox has copied it, "save" to save
   * it straight away.
   */
  window.diaScreenshotCard = async function (picture, browser, already = "", title = "") {
    const shot = {
      picture,
      browser,
      title: title || browser.contentTitle || "",
      file: null, // the download, once it's saved
      safe: false, // copied or saved, so the card may go
      timer: 0,
      dragging: false,
      status: html("div", "dia-download-status"),
      buttons: html("div", "dia-download-buttons"),
    };
    const { small, size } = await smallPicture(picture);
    shot.size = size;
    shot.element = html("div", {
      class: "dia-download dia-screenshot",
      onmouseenter: () => clearTimeout(shot.timer),
      onmouseleave: () => leaveSoon(shot),
      ondragstart: event => drag(event, shot),
      ondragend: () => dragDone(shot),
    },
      small,
      html("div", "dia-download-text", html("div", "dia-download-name", "Screenshot"), shot.status),
      html("button", { class: "dia-download-hide", title: "Close", onclick: () => remove(shot) }),
      shot.buttons
    );
    shot.element._diaShot = shot;
    say(shot, "Not saved yet");
    showButtons(shot);

    // Keep within the 3-card visual limit: evict oldest safe screenshot first, then finished
    // download card, then oldest screenshot so nothing is silently orphaned in DOM/memory
    const stack = cornerCards();
    const active = () => [...stack.children].filter(el => !el.hasAttribute("closing"));
    while (active().length >= 3) {
      const list = active();
      const victim =
        list.find(el => el._diaShot?.safe) ??
        list.find(el => !el._diaShot && ["done", "failed", "blocked"].includes(el.getAttribute("state"))) ??
        list.find(el => el._diaShot);
      if (!victim) break;
      if (victim._diaShot) remove(victim._diaShot);
      else victim.querySelector(".dia-download-hide")?.click();
    }

    stack.append(shot.element);
    const signal = whileShown(shot);
    window.addEventListener("activate", () => leaveSoon(shot), { signal });
    window.addEventListener("deactivate", () => clearTimeout(shot.timer), { signal });

    if (already == "copied") done(shot, "Copied");
    if (already == "save") await run(save, shot);
  };

  // A small copy for the card: a whole page can be thirty thousand pixels tall
  async function smallPicture(picture) {
    const full = await createImageBitmap(picture);
    try {
      const width = (parseFloat(getComputedStyle(cornerCards()).width) || 300) - 26; // minus the card's edges
      const scale = Math.min(1, (width * devicePixelRatio) / full.width);
      const small = html("canvas", "dia-screenshot-picture");
      small.width = Math.max(1, Math.round(full.width * scale));
      small.height = Math.max(1, Math.round(Math.min(full.height * scale, LONGEST_SMALL_PICTURE * devicePixelRatio)));
      const context = small.getContext("2d");
      context.imageSmoothingQuality = "high";
      context.drawImage(full, 0, 0, full.width, small.height / scale, 0, 0, small.width, small.height);
      const size = `${full.width} × ${full.height}`;
      return { small, size };
    } finally {
      full.close();
    }
  }

  function say(shot, text) {
    shot.status.textContent = `${text} · ${shot.size}`;
  }

  function showButtons(shot) {
    const buttons = shot.file
      ? [["Copy", copy], ["Show in folder", showInFolder], ["Open", open]]
      : [["Copy", copy], ["Save", save], ["Open", open]];
    shot.buttons.replaceChildren(...buttons.map(([label, action]) =>
      html("button", { onclick: () => run(action, shot) }, label)
    ));
  }

  async function run(action, shot) {
    try {
      await action(shot);
    } catch (e) {
      console.error("[Screenshot card]", e);
      say(shot, "That didn't work");
    }
  }

  // ---------- What the buttons do ----------

  async function copy(shot) {
    BrowserUtils.copyImageToClipboard(await shot.picture.arrayBuffer());
    done(shot, "Copied");
  }

  async function save(shot) {
    if (shot.saving || shot.file) return;
    shot.saving = true;
    const address = URL.createObjectURL(shot.picture);
    try {
      // The same name and folder as Firefox's own; asks where if you've set it to
      const { filename, accepted } = await getFilename(shot.title, shot.browser);
      if (!accepted) return;
      const file = await Downloads.createDownload({
        source: { url: address, isPrivate },
        target: filename,
      });
      file._diaCardWindow = "none"; // no download card as well (downloads_card.uc.js)
      const list = await Downloads.getList(isPrivate ? Downloads.PRIVATE : Downloads.PUBLIC);
      await list.add(file);
      await file.start();
      shot.file = file;
    } finally {
      shot.saving = false;
      URL.revokeObjectURL(address);
    }
    shot.element.draggable = true;
    done(shot, "Saved");
    showButtons(shot);
  }

  // Dragging the card drags the saved picture
  function drag(event, shot) {
    if (!shot.file?.target?.path) {
      event.preventDefault();
      return;
    }
    shot.dragging = dragFile(event, shot.file.target.path);
    if (!shot.dragging) say(shot, "Moved or deleted");
  }

  function dragDone(shot) {
    shot.dragging = false;
    leaveSoon(shot);
  }

  async function showInFolder(shot) {
    await shot.file.showContainingDirectory();
    remove(shot);
  }

  async function open(shot) {
    let path = shot.file?.target.path;
    if (!path || !(await IOUtils.exists(path))) path = await temporaryCopy(shot);
    const { FileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");
    new FileUtils.File(path).launch(); // in your picture app
    if (shot.safe) remove(shot);
  }

  // Firefox deletes it when it closes
  async function temporaryCopy(shot) {
    if (shot.temporary && (await IOUtils.exists(shot.temporary))) return shot.temporary;
    const path = await IOUtils.createUniqueFile(PathUtils.tempDir, "Screenshot.png", 0o600);
    await IOUtils.write(path, new Uint8Array(await shot.picture.arrayBuffer()));
    const { FileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");
    const cleaner = Cc["@mozilla.org/uriloader/external-helper-app-service;1"].getService(Ci.nsPIExternalAppLauncher);
    if (isPrivate) cleaner.deleteTemporaryPrivateFileWhenPossible(new FileUtils.File(path));
    else cleaner.deleteTemporaryFileOnExit(new FileUtils.File(path));
    return (shot.temporary = path);
  }

  // ---------- Leaving ----------

  function done(shot, text) {
    shot.safe = true;
    say(shot, text);
    leaveSoon(shot);
  }

  // Once it's copied or saved, and only while you can see it
  function leaveSoon(shot) {
    clearTimeout(shot.timer);
    if (!shot.safe || shot.dragging || shot.element.matches(":hover")) return;
    if (document.documentElement.matches(":-moz-window-inactive")) return;
    shot.timer = setTimeout(() => remove(shot), staySeconds() * 1000);
  }

  function whileShown(shot) {
    shot.gone ??= new AbortController();
    return shot.gone.signal;
  }

  function remove(shot) {
    if (shot.gone?.signal.aborted) return;
    shot.gone?.abort();
    clearTimeout(shot.timer);
    shot.element.setAttribute("closing", "");
    setTimeout(() => shot.element.remove(), cssTime("--dur-micro"));
  }
})();
