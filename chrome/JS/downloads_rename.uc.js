// ==UserScript==
// @name           AI download names
// @description    Arc-style tidy downloads: when a download finishes with a name that says
//                 nothing (IMG_4821.jpg, document(3).pdf, 8f3a9c21e7.zip ...), a small AI model
//                 running on this computer suggests a clear name from the file name, the
//                 site, the page you downloaded it from and, for PDFs, the title and
//                 first page inside the file; then the file is renamed.
//                 Nothing is sent online: it's Firefox's own local model (SmolLM2, the
//                 one behind link previews), downloaded once from Mozilla the first time.
//                 Right-click a download in the downloads panel for "Rename…" and
//                 "Undo AI name" (also after a restart).
//                 A file that's open in a tab, like a PDF, gets its new name when you
//                 close that tab: until then the tab needs the old one.
//                 Setting (about:config / user.js): dia.downloads.ai-rename
//                   "messy" (default) - only names without a real word in them
//                   "all"             - every download
//                   "off"             - never (Rename… still works)
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { xul, siteOf, onClose, readList } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
  const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
  const { createEngine } = ChromeUtils.importESModule("chrome://global/content/ml/EngineProcess.sys.mjs");

  const PREF = "dia.downloads.ai-rename";
  const MAX_NAME = 60;
  const AI_TIMEOUT_MS = 30 * 1000;
  const BAD_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
  const RESERVED_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

  // ---------- Which names need tidying ----------

  function splitName(fileName) {
    const dot = fileName.lastIndexOf(".");
    if (dot <= 0) return { base: fileName, ext: "" };
    return { base: fileName.slice(0, dot), ext: fileName.slice(dot) };
  }

  // Words that don't say what's in the file
  const SAYS_NOTHING = new Set(
    ("download downloads downloaded file files document documents doc untitled image images img photo photos " +
     "pic picture scan scanned export attachment unnamed unknown video vid audio dl output temp tmp default " +
     "dsc dscn pxl mvi mov wa copy new final version ver rev null undefined index main data blob content").split(" ")
  );

  // Messy: no real word in it. Dates, numbers and versions don't matter either way:
  // "Invoice 10442" and "python-3.13.1-amd64" are clear, "IMG_4821" and "8f3a9c21e7" aren't.
  function looksMessy(base) {
    // Firefox's and Windows' own: the date is the useful part
    if (/^screen ?shot\b.*\d{4}/i.test(base)) return false;
    const parts = base
      .replace(/\s*\(\d+\)$/, "") // "name (2)" counts as "name"
      .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2") // "MyHoliday" is two words
      .split(/[^\p{L}\p{M}\d]+/u)
      .filter(Boolean);
    const isWord = part => {
      if (/\d/.test(part) || SAYS_NOTHING.has(part.toLowerCase())) return false;
      if (/[^a-z]/i.test(part)) return part.length > 1; // another alphabet, or accents
      if (part.length < 3) return false;
      return /[aeiouy]/i.test(part) && !/[^aeiouy]{6}/i.test(part); // can be said out loud
    };
    if (parts.some(isWord)) return false;
    // Short names made of letters only, like "CV" or "NHS": yours, not a code
    const letters = parts.filter(part => !SAYS_NOTHING.has(part.toLowerCase()));
    return !(letters.length && letters.every(part => /^[a-z]{2,5}$/i.test(part)));
  }

  // ---------- Where it came from ----------

  function pageTitleFor(download) {
    try {
      const bc = download.source.browsingContextId && BrowsingContext.get(download.source.browsingContextId);
      const browser = bc?.top?.embedderElement;
      const tab = (browser?.documentGlobal ?? browser?.ownerGlobal)?.gBrowser?.getTabForBrowser(browser);
      if (tab?.label) return tab.label;
    } catch (e) {}
    // Otherwise a tab showing the page it came from, or the file itself (a PDF open in
    // Firefox's viewer and saved from there)
    const urls = [download.source.referrerInfo?.originalReferrer?.spec, download.source.url].filter(Boolean);
    for (const url of urls) {
      for (const win of Services.wm.getEnumerator("navigator:browser")) {
        const tab = win.gBrowser?.tabs.find(t => t.linkedBrowser.currentURI?.spec == url);
        if (tab?.label && !/^(new tab|loading)/i.test(tab.label)) return tab.label;
      }
    }
    return "";
  }

  // ---------- Reading inside PDFs ----------
  // Firefox's own PDF reader (pdf.js) gives the document's title and the text of its
  // first page; the largest text there is usually the real title.

  let pdfjs;
  async function readPdf(path) {
    try {
      pdfjs ??= ChromeUtils.importESModule("resource://pdf.js/build/pdf.mjs", { global: "current" });
      pdfjs.GlobalWorkerOptions.workerSrc = "resource://pdf.js/build/pdf.worker.mjs";
      const data = await IOUtils.read(path, { maxBytes: 50 * 1024 * 1024 });
      const task = pdfjs.getDocument({ data, isEvalSupported: false });
      try {
        const doc = await task.promise;
        const meta = await doc.getMetadata().catch(() => null);
        const page = await doc.getPage(1);
        const items = (await page.getTextContent()).items.filter(i => i.str?.trim());
        const biggest = Math.max(0, ...items.map(i => i.height || 0));
        const heading = items
          .filter(i => i.height >= biggest * 0.9)
          .map(i => i.str.trim())
          .join(" ")
          .slice(0, 120);
        const text = items.map(i => i.str).join(" ").replace(/\s+/g, " ").slice(0, 400);
        return { metaTitle: (meta?.info?.Title || "").trim(), heading, text };
      } finally {
        try { await task.destroy(); } catch (e) {}
      }
    } catch (e) {
      console.warn("[AI download names] couldn't read the PDF:", e);
      return null;
    }
  }

  // A title that is really just a file name or code says nothing
  const meaningful = s =>
    !!s &&
    (/\p{L}{3,}/u.test(s) || /(?:(?![\x00-\x7f])\p{L}){2,}/u.test(s)) &&
    !/\.(pdf|docx?|html?)$/i.test(s.trim()) &&
    !looksMessy(s);

  // ---------- The local model ----------

  let queue = Promise.resolve(); // one at a time: the model handles one request

  async function suggestName({ fileName, ext, site, title, text: contents }) {
    const system =
      "You give downloaded files short, clear names. Reply with only the new file name: " +
      "2 to 6 plain words separated by spaces, based on the title and the start of the file. " +
      "No file extension, no quotes, no explanation.";
    const user =
      `Original file name: ${fileName}\n` +
      `File type: ${ext.replace(".", "").toUpperCase() || "unknown"}\n` +
      (site ? `Downloaded from: ${site}\n` : "") +
      (title ? `Title: ${title}\n` : "") +
      (contents ? `Start of the file: ${contents}\n` : "") +
      "New file name:";

    // Give up after a while so the page title is used instead (the model can hang when
    // AI is turned off or the engine is stuck). While the model is still downloading the
    // first time, each bit of progress gives it more time.
    const abort = new AbortController();
    let timer;
    let timedOutFlag = false;
    const giveUpIn = ms => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOutFlag = true;
        abort.abort(new Error("the local model took too long"));
      }, ms);
    };
    giveUpIn(AI_TIMEOUT_MS);
    const timedOut = new Promise((_, reject) =>
      abort.signal.addEventListener("abort", () => reject(abort.signal.reason), { once: true })
    );

    let engine;
    const runPromise = run();
    runPromise.catch(() => {}); // prevent unhandled rejection if timedOut wins the race
    try {
      return await Promise.race([timedOut, runPromise]);
    } finally {
      timedOutFlag = true;
      clearTimeout(timer);
      try { await engine?.terminate?.(); } catch (e) {}
    }

    async function run() {
      const created = await createEngine({
        backend: "llama.cpp",
        engineId: "dia-download-rename",
        featureId: "link-preview",
        modelFile: "smollm2-360m-instruct-q8_0.gguf",
        modelHubRootUrl: "https://model-hub.mozilla.org",
        modelId: "HuggingFaceTB/SmolLM2-360M-Instruct-GGUF",
        modelRevision: "main",
        numContext: 1024,
        taskName: "llama-text-generation",
        useMlock: false,
        useMmap: false,
      }, data => {
        if (data?.type == "download" && !timedOutFlag) giveUpIn(AI_TIMEOUT_MS); // still downloading: keep waiting
      }, abort.signal);
      if (timedOutFlag) {
        try { await created?.terminate?.(); } catch (e) {}
        return "";
      }
      engine = created;
      let text = "";
      for await (const chunk of engine.runWithGenerator({
        nPredict: 24,
        prompt: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      })) {
        if (timedOutFlag) break;
        text += chunk.text || "";
      }
      return text;
    }
  }

  function tidy(text, ext) {
    let name = (text || "").split("\n").map(l => l.trim()).find(Boolean) || "";
    name = name
      .replace(/^(new )?file ?name\s*[:\-]\s*/i, "")
      .replace(/[*_`"'“”‘’]/g, "")
      .replace(BAD_CHARS, " ");
    if (ext && name.toLowerCase().endsWith(ext.toLowerCase())) name = name.slice(0, -ext.length);
    name = name.replace(/[. ]+$/, "").replace(/\s+/g, " ").trim();
    if (name.length > MAX_NAME) name = name.slice(0, MAX_NAME).replace(/\s+\S*$/, "").trim();
    name = name.replace(/[. ]+$/, "").trim();
    if (RESERVED_NAME.test(name)) return "";
    return name.length >= 3 && /\p{L}/u.test(name) ? name : "";
  }

  // ---------- Renaming the file ----------

  async function freePath(dir, base, ext) {
    let path = PathUtils.join(dir, base + ext);
    for (let n = 2; await IOUtils.exists(path); n++) {
      path = PathUtils.join(dir, `${base} (${n})${ext}`);
    }
    return path;
  }

  // The names from before, for "Undo AI name": [{ path: <now>, original: "8f3a.zip" }, ...].
  // Not for private downloads: those must leave no trace.
  const NAMES_PREF = "dia.downloads.ai-names";
  const NAMES_KEPT = 50;
  const originalNameOf = download =>
    download._diaOriginalName ?? readList(NAMES_PREF).find(note => note.path == download.target?.path)?.original;
  function noteOriginal(download, path, original) {
    download._diaOriginalName = original;
    if (download.source.isPrivate) return;
    const notes = readList(NAMES_PREF).filter(note => note.path != path && note.path != download.target.path);
    if (original) notes.push({ path, original });
    Services.prefs.setStringPref(NAMES_PREF, JSON.stringify(notes.slice(-NAMES_KEPT)));
  }

  // The tabs that show a file from this computer
  function tabsShowing(path) {
    const address = PathUtils.toFileURI(path);
    return [...Services.wm.getEnumerator("navigator:browser")].flatMap(
      win => win.gBrowser?.tabs.filter(tab => tab.linkedBrowser?.currentURI?.specIgnoringRef == address) ?? []
    );
  }

  // Waits until no tab shows the file. (They can also go to another page.)
  const LOOK_AGAIN_MS = 3000;
  async function untilNotOpen(path) {
    while (!window.closed && tabsShowing(path).length && (await IOUtils.exists(path))) {
      await new Promise(resolve => setTimeout(resolve, LOOK_AGAIN_MS));
    }
  }

  // Firefox keeps where each download went in your history, and lists it from there after a
  // restart: with the old name it would say that the file is missing
  async function tellHistory(download) {
    const url = download.source.originalUrl || download.source.url;
    if (download.source.isPrivate || !/^(https?|ftp|file):/.test(url)) return;
    try {
      if (!(await PlacesUtils.history.fetch(url))) return;
      const address = PathUtils.toFileURI(download.target.path);
      await PlacesUtils.history.update({ url, annotations: new Map([["downloads/destinationFileURI", address]]) });
    } catch (e) {
      console.error("[AI download names] couldn't note the new name:", e);
    }
  }

  async function renameTo(download, base, { keepExt = true, original = null } = {}) {
    const oldPath = download.target.path;
    const dir = PathUtils.parent(oldPath);
    const { ext } = splitName(PathUtils.filename(oldPath));
    const parts = keepExt ? { base, ext } : splitName(base);
    const desiredPath = PathUtils.join(dir, parts.base + parts.ext);
    if (desiredPath === oldPath) return oldPath;
    const caseOnly = oldPath.toLowerCase() === desiredPath.toLowerCase();
    const tabs = tabsShowing(oldPath);

    let newPath;
    if (caseOnly) {
      // Two-step rename through a temp name so case-insensitive filesystems (Windows NTFS)
      // update the casing without colliding with the file itself
      const tempPath = await freePath(dir, `${parts.base}.dia-tmp-${Date.now()}`, parts.ext);
      await IOUtils.move(oldPath, tempPath, { noOverwrite: true });
      try {
        await IOUtils.move(tempPath, desiredPath, { noOverwrite: true });
      } catch (e) {
        try { await IOUtils.move(tempPath, oldPath, { noOverwrite: true }); } catch (_) {}
        throw e;
      }
      newPath = desiredPath;
    } else {
      for (let attempt = 0; ; attempt++) {
        newPath = await freePath(dir, parts.base, parts.ext);
        try {
          await IOUtils.move(oldPath, newPath, { noOverwrite: true });
          break;
        } catch (e) {
          const existsErr = e?.name == "ExistsError" || /exists/i.test(e?.message || "");
          if (!existsErr || attempt >= 5) throw e;
        }
      }
    }
    noteOriginal(download, newPath, original);
    download.target.path = newPath;
    if (download._notifyChange) download._notifyChange(); // updates the downloads panel and saves the list
    else await download.refresh?.(); // (one from before a restart)
    await tellHistory(download);
    // Tabs with the file open go to its new address (preserving any #fragment)
    for (const tab of tabs) {
      if (!tab.isConnected || tab.closing || !tab.linkedBrowser) continue;
      const ref = tab.linkedBrowser.currentURI?.ref;
      const nextURI = PathUtils.toFileURI(newPath) + (ref ? "#" + ref : "");
      tab.linkedBrowser.loadURI(Services.io.newURI(nextURI), {
        triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
        loadFlags: Ci.nsIWebNavigation.LOAD_FLAGS_REPLACE_HISTORY,
      });
    }
    return newPath;
  }

  async function aiRename(download) {
    const oldPath = download.target.path;
    const fileName = PathUtils.filename(oldPath);
    const { base, ext } = splitName(fileName);
    const mode = Services.prefs.getStringPref(PREF, "messy");
    const log = msg => console.log(`[AI download names] "${fileName}": ${msg}`);
    if (mode == "off") return log("skipped, the setting is off");
    if (mode != "all" && !looksMessy(base)) return log("skipped, the name already looks clear");

    // The best title available: the page's, or for a PDF its own title or the biggest
    // text on its first page
    let title = pageTitleFor(download);
    if (!meaningful(title)) title = "";
    let contents = "";
    if (ext.toLowerCase() == ".pdf") {
      const pdf = await readPdf(oldPath);
      if (pdf) {
        contents = pdf.text;
        if (!title) title = meaningful(pdf.metaTitle) ? pdf.metaTitle : meaningful(pdf.heading) ? pdf.heading : "";
      }
    }
    log(`asking the local AI (title "${title}")`);
    let text = "";
    try {
      text = await suggestName({
        fileName,
        ext,
        site: siteOf(download.source.referrerInfo?.originalReferrer?.spec || download.source.url),
        title,
        text: contents,
      });
    } catch (e) {
      // The model couldn't run (not downloaded, AI turned off in Settings, ...):
      // the page title below is used instead
      log(`the local AI didn't answer (${e?.message || e}), using the page title`);
    }
    let name = tidy(text, ext);
    // The model is small and sometimes makes things up. Only keep its name if it
    // shares a word with what it was given; words run together ("sunsetoverlake...")
    // or nothing usable also fall back to the page title.
    const words = s => new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}|(?:(?![\x00-\x7f])\p{L}){2,}/gu) || []));
    const known = words(`${title} ${fileName} ${contents}`);
    const related = [...words(name)].some(w => known.has(w));
    if (!name || !related || (!/\s/.test(name) && name.length > 14)) name = tidy(title, ext);
    log(`title "${title}", AI suggested "${(text || "").trim()}", using "${name}"`);
    if (!name || name.toLowerCase() == base.toLowerCase()) return log("no usable name, left as it is");
    if (tabsShowing(oldPath).length) log("open in a tab, it gets its new name when you close that");
    // (not waited for: other downloads needn't wait for this one)
    untilNotOpen(oldPath)
      .then(async () => {
        if (window.closed || !(await IOUtils.exists(oldPath)) || download.target.path != oldPath) return log("the file was moved or deleted meanwhile");
        const newPath = await renameTo(download, name, { original: fileName });
        return log(`now "${PathUtils.filename(newPath)}"`);
      })
      .catch(e => console.error("[AI download names] couldn't rename:", e));
  }

  // ---------- Watching downloads ----------

  const view = {
    onDownloadChanged(download) {
      if (!download.succeeded || download._diaRenameClaimed) return;
      download._diaRenameClaimed = true; // the first window to see it handles it
      if (download._diaCardWindow == "none" || !download.target?.path) return; // skip screenshots
      queue = queue
        .then(() => aiRename(download))
        .catch(e => console.error("[AI download names] couldn't rename:", e));
    },
  };

  let list;
  Downloads.getList(Downloads.ALL)
    .then(async l => {
      if (window.closed) return;
      list = l;
      // Mark downloads already finished before this window opened, so they're left alone
      const all = await l.getAll();
      if (window.closed) return;
      for (const d of all) if (d.succeeded) d._diaRenameClaimed = true;
      await l.addView(view);
      if (window.closed) {
        l.removeView(view);
        return;
      }
      window.__diaDownloadRename = true; // for update_check.uc.js
    })
    .catch(e => console.error("[AI download names] couldn't start:", e));
  onClose(() => list?.removeView(view));

  // ---------- Right-click menu in the downloads panel ----------

  function selectedDownload() {
    const item = document.getElementById("downloadsListBox")?.selectedItem;
    return item?._shell?.download || null;
  }

  async function promptRename(download) {
    const current = PathUtils.filename(download.target.path);
    const input = { value: current };
    if (!Services.prompt.prompt(window, "Rename download", "New name:", input, null, {})) return;
    let name = input.value.replace(BAD_CHARS, " ").replace(/\s+/g, " ").replace(/[. ]+$/, "").trim();
    if (!name || name == "." || name == ".." || name == current) return;
    // no extension typed: keep the old one
    const { base, ext: typedExt } = splitName(name);
    const cleanBase = base.replace(/[. ]+$/, "").trim();
    if (!cleanBase || cleanBase == "." || cleanBase == "..") return;
    const safeBase = RESERVED_NAME.test(cleanBase) ? `${cleanBase}_` : cleanBase;
    const finalName = typedExt ? safeBase + typedExt : safeBase;
    if (finalName == current) return;
    try {
      await renameTo(download, finalName, { keepExt: !typedExt });
    } catch (e) {
      console.error("[AI download names] rename failed:", e);
      Services.prompt.alert(window, "Rename download", "Couldn't rename the file: " + e.message);
    }
  }

  async function undoAiName(download) {
    const original = originalNameOf(download);
    if (!original) return;
    try {
      await renameTo(download, original, { keepExt: false });
    } catch (e) {
      console.error("[AI download names] undo failed:", e);
    }
  }

  function addMenuItems() {
    const menu = document.getElementById("downloadsContextMenu");
    if (!menu || menu.querySelector("#dia-download-rename")) return;
    const anchor = menu.querySelector(".downloadCommandsSeparator");

    const withSelected = run => () => {
      const download = selectedDownload();
      if (download) run(download);
    };
    const rename = xul("menuitem", {
      id: "dia-download-rename",
      label: "Rename…",
      accesskey: "n",
      oncommand: withSelected(promptRename),
    });
    const undo = xul("menuitem", {
      id: "dia-download-undo-ai",
      label: "Undo AI name",
      oncommand: withSelected(undoAiName),
    });
    menu.insertBefore(rename, anchor);
    menu.insertBefore(undo, anchor);

    menu.addEventListener("popupshowing", e => {
      if (e.target != menu) return;
      const d = selectedDownload();
      const ok = !!(d?.succeeded && d.target?.exists !== false);
      rename.hidden = !ok;
      const original = ok && originalNameOf(d);
      undo.hidden = !original;
      if (original) undo.setAttribute("label", `Undo AI name (${original})`);
    });
  }

  // The downloads panel is built the first time it opens
  addMenuItems();
  document.getElementById("downloads-button")?.addEventListener("command", () => setTimeout(addMenuItems, 0));
  window.addEventListener("popupshowing", e => {
    if (e.target.id == "downloadsContextMenu" || e.target.id == "downloadsPanel") addMenuItems();
  }, true);
})();
