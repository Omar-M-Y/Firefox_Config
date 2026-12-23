// ==UserScript==
// @name           Dia media player
// @description    A small player in the toolbar, right of the address bar, for media
//                 playing in this window's tabs. Normally it's just the artwork and
//                 little bars that move while it plays.
//                 - Hover over it (or click it): a bigger player opens under it with
//                   large artwork, a seek bar (click or drag), previous / play-pause /
//                   next (or back/forward 5 seconds when the site has no tracks),
//                   picture-in-picture and "go to tab". Other tabs with media are listed
//                   there too (click one to show it, double-click to go to its tab, or
//                   play/pause it from the list). It closes when the mouse leaves.
//                 - Middle-click it: pauses that tab's media and takes it off the
//                   toolbar. It comes back as soon as you play it again.
//                 - Several tabs with media: it looks like a stack of cards; scroll over
//                   it to flip through them.
//                 Media paused for 5 minutes ("dia.media.minutes" in about:config /
//                 user.js, 0 = never) or in a tab that goes to sleep is taken off too.
//                 The bars are an animation: they don't follow the actual sound.
//                 Styles: dia_media.css.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const urlbarContainer = document.getElementById("urlbar-container");
  if (!urlbarContainer) return;

  const SEEK_SECONDS = 5; // (YouTube and some other sites use their own 5 seconds anyway)
  const HTML = "http://www.w3.org/1999/xhtml";
  const make = (tag, cls) => {
    const el = document.createElementNS(HTML, tag);
    if (cls) el.className = cls;
    return el;
  };

  // ---------- Building the player ----------
  const item = document.createXULElement("toolbaritem");
  item.id = "dia-media";
  // In a narrow window Firefox would move it into the » menu, then back to the wrong end
  item.setAttribute("overflows", "false");
  item.hidden = true;

  const pill = make("div", "dia-media-pill");
  const art = make("img", "dia-media-art");
  art.setAttribute("alt", "");

  // Little bars that move while it plays
  const makeBars = () => {
    const bars = make("div", "dia-media-bars");
    bars.append(make("span"), make("span"), make("span"), make("span"));
    return bars;
  };
  pill.append(art, makeBars());
  item.append(pill);

  try {
    urlbarContainer.after(item);
  } catch (e) {
    console.error("[Dia media]", e);
    return;
  }

  // ---------- State ----------
  let tabs = []; // tabs with media, most recent first
  let current = null;
  const hooked = new WeakSet();
  const positions = new WeakMap(); // controller -> { duration, position, rate, at, playing }

  const controllerOf = tab => {
    try {
      return tab?.linkedBrowser?.browsingContext?.mediaController ?? null;
    } catch (e) {
      return null;
    }
  };

  const isPlaying = c => !!c?.isPlaying;

  function metadataOf(c) {
    try {
      return c?.getMetadata() || {};
    } catch (e) {
      return {};
    }
  }

  function hostOf(tab) {
    try {
      return tab.linkedBrowser.currentURI.host;
    } catch (e) {
      return "";
    }
  }

  function artFor(tab, metadata) {
    const artwork = metadata.artwork?.[0]?.src;
    return artwork && !artwork.endsWith("defaultFavicon.svg")
      ? artwork
      : tab.image || "chrome://global/skin/icons/defaultFavicon.svg";
  }

  function togglePlay(c) {
    if (!c) return;
    // Firefox 162 needs a reason for pausing ("user": you pressed it)
    if (isPlaying(c)) c.pause("user");
    else c.play();
  }

  // Slide the artwork and title in from above or below when the media changes
  function swap(direction) {
    pill.classList.remove("dia-media-swap-up", "dia-media-swap-down");
    void pill.offsetWidth; // restart the animation
    pill.classList.add(`dia-media-swap-${direction}`);
  }

  function switchTo(tab) {
    if (!tab || tab === current) return;
    const direction = tabs.indexOf(tab) > tabs.indexOf(current) ? "down" : "up";
    current = tab;
    render();
    swap(direction);
  }

  function add(tab) {
    const changed = current && current !== tab;
    tabs = [tab, ...tabs.filter(t => t !== tab)];
    current = tab;
    render();
    if (changed) swap("up");
  }

  function remove(tab) {
    tabs = tabs.filter(t => t !== tab);
    if (current === tab) current = tabs[0] ?? null;
    render();
  }

  // ---------- Taking it off the toolbar ----------
  // Middle-click: pause it and take it off. Playing it again brings it back (see hook).
  function dismiss(tab) {
    if (!tab) return;
    const c = controllerOf(tab);
    if (isPlaying(c)) togglePlay(c);
    remove(tab);
  }

  // Paused for a while
  const MINUTES_PREF = "dia.media.minutes";
  const DEFAULT_MINUTES = 5;
  const pausedSince = new WeakMap(); // tab -> time

  function checkPaused() {
    if (!tabs.length) return;
    const limit = Services.prefs.getIntPref(MINUTES_PREF, DEFAULT_MINUTES) * 60 * 1000;
    const now = Date.now();
    for (const tab of [...tabs]) {
      if (isPlaying(controllerOf(tab))) {
        pausedSince.delete(tab);
      } else if (!pausedSince.has(tab)) {
        pausedSince.set(tab, now);
      } else if (limit > 0 && now - pausedSince.get(tab) >= limit) {
        // not from under the mouse, or while the big player is open
        if (item.matches(":hover") || list.hasAttribute("open")) continue;
        pausedSince.delete(tab);
        remove(tab);
      }
    }
  }
  setInterval(checkPaused, 5000);

  // ---------- Where it's up to ----------
  function positionNow(c) {
    const s = positions.get(c);
    if (!s || !(s.duration > 0) || !isFinite(s.duration)) return null;
    const elapsed = s.playing ? ((performance.now() - s.at) / 1000) * s.rate : 0;
    return Math.min(s.duration, s.position + elapsed) / s.duration;
  }

  // Freeze or restart the estimate when play/pause changes
  function rebase(c) {
    const s = positions.get(c);
    if (!s) return;
    const p = positionNow(c);
    if (p != null) s.position = p * s.duration;
    s.at = performance.now();
    s.playing = isPlaying(c);
  }

  // Position in seconds: { now, total }, or null when the site doesn't say
  function secondsOf(c) {
    const s = positions.get(c);
    const p = positionNow(c);
    return p == null ? null : { now: p * s.duration, total: s.duration };
  }

  setInterval(() => {
    if (item.hidden || !item.hasAttribute("playing")) return;
    if (list.hasAttribute("open")) updateSeek();
  }, 500);

  // ---------- Listening to a tab's media ----------
  function hook(c) {
    if (!c || hooked.has(c)) return;
    hooked.add(c);

    // (any tab's change can show in the list, so always redraw)
    c.addEventListener("playbackstatechange", () => {
      rebase(c);
      // Played again after being taken off the toolbar: straight back
      if (isPlaying(c) && !tabs.some(t => controllerOf(t) === c)) {
        const tab = [...gBrowser.tabs].find(t => controllerOf(t) === c);
        if (tab) add(tab);
      }
      checkPaused();
      render();
    });
    c.addEventListener("metadatachange", () => render());
    c.addEventListener("supportedkeyschange", () => render());
    c.addEventListener("positionstatechange", event => {
      positions.set(c, {
        duration: event.duration,
        position: event.position,
        rate: event.playbackRate || 1,
        at: performance.now(),
        playing: isPlaying(c),
      });
      if (c === controllerOf(current) && list.hasAttribute("open")) updateSeek();
    });
    // The page no longer has media (closed, navigated away)
    c.addEventListener("deactivated", () => {
      const tab = tabs.find(t => controllerOf(t) === c);
      if (tab) remove(tab);
    });
  }

  // ---------- Drawing ----------
  function render() {
    // Forget tabs that were closed or moved to another window
    // (gBrowser.tabs rather than comparing windows: the script loader wraps `window`,
    // so it never equals a tab's own window)
    const open = gBrowser.tabs;
    // ("pending": the tab was put to sleep)
    tabs = tabs.filter(
      t => t.isConnected && !t.closing && !t.hasAttribute("pending") && open.includes(t)
    );
    if (current && !tabs.includes(current)) current = tabs[0] ?? null;

    const c = controllerOf(current);
    if (!current || !c) {
      item.hidden = true;
      closeList(true);
      return;
    }
    for (const t of tabs) hook(controllerOf(t));
    item.hidden = false;

    // Cards stacked behind the player when several tabs have media
    if (tabs.length > 1) item.setAttribute("stacked", Math.min(tabs.length, 3));
    else item.removeAttribute("stacked");

    const metadata = metadataOf(c);
    const src = artFor(current, metadata);
    if (art.getAttribute("src") !== src) art.setAttribute("src", src);

    item.toggleAttribute("playing", isPlaying(c));
    if (list.hasAttribute("open")) fillList();
  }

  // ---------- The popout (hover over the player) ----------
  // A bigger player that unfolds under the small one: large artwork, title, a seek
  // bar you can click or drag, the controls, picture-in-picture and "go to tab".
  // With several tabs playing, the others are listed underneath.
  const list = make("div", "dia-media-list");
  document.documentElement.append(list);

  const card = make("div", "dia-media-card");
  const cardArt = make("img", "dia-media-card-art");
  cardArt.setAttribute("alt", "");
  const cardTitle = make("div", "dia-media-card-title");
  const cardArtist = make("div", "dia-media-card-artist");

  const seek = make("div", "dia-media-seek");
  const seekFill = make("div", "dia-media-seek-fill");
  seek.append(seekFill);
  const times = make("div", "dia-media-times");
  const timeNow = make("span");
  const timeTotal = make("span");
  times.append(timeNow, timeTotal);

  const controls = make("div", "dia-media-card-controls");
  const pipButton = make("button", "dia-media-btn dia-media-pip");
  pipButton.setAttribute("title", "Picture-in-picture");
  const cardPrev = make("button", "dia-media-btn dia-media-prev");
  const cardPlay = make("button", "dia-media-btn dia-media-play dia-media-big");
  const cardNext = make("button", "dia-media-btn dia-media-next");
  const goButton = make("button", "dia-media-btn dia-media-go");
  goButton.setAttribute("title", "Go to the tab");
  controls.append(pipButton, cardPrev, cardPlay, cardNext, goButton);

  // Fills the card, behind everything else
  const cardArtBox = make("div", "dia-media-card-artbox");
  cardArtBox.append(cardArt);
  card.append(cardArtBox, cardTitle, cardArtist, seek, times, controls);

  const others = make("div", "dia-media-others");
  list.append(card, others);

  const clock = s => {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  };

  // A picture of the page, for media without artwork (cached for a few seconds)
  const pictures = new WeakMap(); // tab -> { url, at }
  async function pictureOf(tab) {
    const cached = pictures.get(tab);
    if (cached && performance.now() - cached.at < 5000) return cached.url;
    const wg = tab.linkedBrowser?.browsingContext?.currentWindowGlobal;
    if (!wg) return null;
    const width = 600;
    const scale = width / Math.max(1, tab.linkedBrowser.getBoundingClientRect().width || 1200);
    const bitmap = await wg.drawSnapshot(null, Math.min(1, scale), "black");
    const canvas = make("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const url = canvas.toDataURL("image/jpeg", 0.75);
    pictures.set(tab, { url, at: performance.now() });
    return url;
  }

  function realArtwork(metadata) {
    const src = metadata.artwork?.at(-1)?.src || metadata.artwork?.[0]?.src;
    return src && !src.endsWith("defaultFavicon.svg") ? src : null;
  }

  let seeking = null; // fraction while dragging the seek bar

  function updateSeek() {
    const c = controllerOf(current);
    const s = c ? secondsOf(c) : null;
    const canSeek = !!s && (c.supportedKeys || []).includes("seekto");
    card.toggleAttribute("no-seek", !s);
    seek.toggleAttribute("disabled", !canSeek);
    if (!s) return;
    const fraction = seeking ?? s.now / s.total;
    seekFill.style.width = `${fraction * 100}%`;
    timeNow.textContent = clock(fraction * s.total);
    timeTotal.textContent = clock(s.total);
  }

  function fillCard() {
    const tab = current;
    const c = controllerOf(tab);
    if (!tab || !c) return;
    const metadata = metadataOf(c);
    cardTitle.textContent = metadata.title || tab.label;
    cardArtist.textContent = metadata.artist || hostOf(tab);
    cardTitle.setAttribute("title", cardTitle.textContent);

    // Artwork, or else a picture of the page, or else the site icon
    const artwork = realArtwork(metadata);
    const show = (src, kind) => {
      if (cardArt.getAttribute("src") !== src) cardArt.setAttribute("src", src);
      card.setAttribute("art", kind);
    };
    if (artwork) {
      show(artwork, "artwork");
    } else {
      if (card.getAttribute("art") != "page" || card.dataset.tab != tab.linkedPanel) {
        show(tab.image || "chrome://global/skin/icons/defaultFavicon.svg", "icon");
      }
      pictureOf(tab)
        .then(url => {
          if (url && current === tab && !realArtwork(metadataOf(controllerOf(tab)))) show(url, "page");
        })
        .catch(() => {});
    }
    card.dataset.tab = tab.linkedPanel;

    const keys = c.supportedKeys || [];
    const tracks = keys.includes("nexttrack") || keys.includes("previoustrack");
    card.toggleAttribute("tracks", tracks);
    card.toggleAttribute("playing", isPlaying(c));
    cardPrev.disabled = !keys.includes(tracks ? "previoustrack" : "seekbackward");
    cardNext.disabled = !keys.includes(tracks ? "nexttrack" : "seekforward");
    cardPrev.setAttribute("title", tracks ? "Previous" : `Back ${SEEK_SECONDS} seconds`);
    cardNext.setAttribute("title", tracks ? "Next" : `Forward ${SEEK_SECONDS} seconds`);
    cardPlay.setAttribute("title", isPlaying(c) ? "Pause" : "Play");
    updateSeek();
  }

  function fillOthers() {
    const rows = tabs.filter(tab => tab !== current).map((tab, i) => {
      const c = controllerOf(tab);
      const metadata = metadataOf(c);

      const row = make("div", "dia-media-row");
      row.style.setProperty("--i", i + 1);
      row.toggleAttribute("playing", isPlaying(c));
      row.setAttribute("title", "Click to show it here, double-click to go to the tab");

      const rowArt = make("img", "dia-media-art");
      rowArt.setAttribute("alt", "");
      rowArt.setAttribute("src", artFor(tab, metadata));

      const rowText = make("div", "dia-media-text");
      const rowTitle = make("div", "dia-media-title");
      rowTitle.textContent = metadata.title || tab.label;
      const rowArtist = make("div", "dia-media-artist");
      rowArtist.textContent = metadata.artist || hostOf(tab);
      rowText.append(rowTitle, rowArtist);

      const bars = makeBars();

      const rowPlay = make("button", "dia-media-btn dia-media-play");
      rowPlay.setAttribute("title", isPlaying(c) ? "Pause" : "Play");
      rowPlay.addEventListener("click", event => {
        event.stopPropagation();
        togglePlay(c);
      });

      row.append(rowArt, rowText, bars, rowPlay);
      row.addEventListener("click", () => switchTo(tab));
      // Double-click: go to the tab
      row.addEventListener("dblclick", () => {
        gBrowser.selectedTab = tab;
        closeList(true);
      });
      return row;
    });
    others.replaceChildren(...rows);
    others.hidden = !rows.length;
  }

  function fillList() {
    fillCard();
    fillOthers();
  }

  // Centred under the small player, and always fully inside the window
  function placeList() {
    const EDGE = 10;
    const r = pill.getBoundingClientRect();
    const width = list.offsetWidth; // --dia-media-card-width, padding included
    const left = Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - width - EDGE);
    list.style.left = `${Math.max(EDGE, left)}px`;
    list.style.top = `${r.bottom + 8}px`;
    list.style.maxHeight = `${window.innerHeight - r.bottom - 8 - EDGE}px`;
  }

  let openTimer = null;
  let closeTimer = null;

  function openList() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (item.hidden || list.hasAttribute("open")) return;
    // Same text colour as the toolbar
    list.style.color = getComputedStyle(document.getElementById("nav-bar")).color;
    fillList();
    placeList();
    list.setAttribute("open", "");
  }

  function closeList(now) {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (seeking != null) return; // not while dragging the seek bar
    if (now) list.removeAttribute("open");
    else closeTimer = setTimeout(() => list.removeAttribute("open"), 260);
  }

  // A short pause before opening, so passing the mouse over doesn't set it off, and
  // before closing, so there's time to move onto the big player
  item.addEventListener("mouseenter", () => {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    openTimer = setTimeout(openList, 200);
  });
  item.addEventListener("mouseleave", () => closeList(false));
  list.addEventListener("mouseenter", () => clearTimeout(closeTimer));
  list.addEventListener("mouseleave", () => closeList(false));

  // Click: open it without the pause. Middle-click: pause it and take it off.
  pill.addEventListener("click", event => {
    if (event.button == 0) openList();
  });
  pill.addEventListener("mousedown", event => {
    if (event.button == 1) event.preventDefault();
  });
  pill.addEventListener("auxclick", event => {
    if (event.button != 1) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss(current);
  });

  // Close it with a click anywhere else, or Esc
  window.addEventListener("mousedown", event => {
    if (!list.hasAttribute("open")) return;
    if (!list.contains(event.target) && !item.contains(event.target)) closeList(true);
  }, true);
  window.addEventListener("keydown", event => {
    if (event.key != "Escape" || !list.hasAttribute("open")) return;
    event.preventDefault();
    event.stopPropagation();
    closeList(true);
  }, true);
  window.addEventListener("deactivate", () => closeList(true)); // another window in front
  window.addEventListener("resize", () => closeList(true));

  // ---------- The popout's controls ----------
  cardPlay.addEventListener("click", () => togglePlay(controllerOf(current)));
  cardPrev.addEventListener("click", () => {
    const c = controllerOf(current);
    if (!c) return;
    if (card.hasAttribute("tracks")) c.prevTrack();
    else c.seekBackward(SEEK_SECONDS);
  });
  cardNext.addEventListener("click", () => {
    const c = controllerOf(current);
    if (!c) return;
    if (card.hasAttribute("tracks")) c.nextTrack();
    else c.seekForward(SEEK_SECONDS);
  });
  goButton.addEventListener("click", () => {
    if (current) gBrowser.selectedTab = current;
    closeList(true);
  });
  cardArtBox.addEventListener("click", () => goButton.click());

  // Picture-in-picture for the video in that tab (the same as Firefox's own shortcut)
  pipButton.addEventListener("click", () => {
    try {
      current.linkedBrowser.browsingContext.currentWindowGlobal
        .getActor("PictureInPictureLauncher")
        .sendAsyncMessage("PictureInPicture:KeyToggle");
    } catch (e) {
      console.error("[Dia media] picture-in-picture:", e);
    }
  });

  // Seek bar: click or drag
  function fractionAt(event) {
    const r = seek.getBoundingClientRect();
    return Math.min(1, Math.max(0, (event.clientX - r.left) / r.width));
  }
  seek.addEventListener("pointerdown", event => {
    if (seek.hasAttribute("disabled") || event.button != 0) return;
    seek.setPointerCapture(event.pointerId);
    seeking = fractionAt(event);
    seek.setAttribute("dragging", "");
    updateSeek();
  });
  seek.addEventListener("pointermove", event => {
    if (seeking == null) return;
    seeking = fractionAt(event);
    updateSeek();
  });
  const endSeek = event => {
    if (seeking == null) return;
    const c = controllerOf(current);
    const s = c && secondsOf(c);
    const fraction = seeking;
    seeking = null;
    seek.removeAttribute("dragging");
    if (s && event.type == "pointerup") {
      const time = fraction * s.total;
      try {
        c.seekTo(time);
        // show the new place straight away (the site confirms it a moment later)
        const state = positions.get(c);
        Object.assign(state, { position: time, at: performance.now() });
      } catch (e) {
        console.error("[Dia media] seek:", e);
      }
    }
    updateSeek();
    if (!list.matches(":hover") && !item.matches(":hover")) closeList(false);
  };
  seek.addEventListener("pointerup", endSeek);
  seek.addEventListener("pointercancel", endSeek);

  // Scroll over the player to switch between tabs with media
  item.addEventListener("wheel", event => {
    if (tabs.length < 2) return;
    event.preventDefault();
    const step = event.deltaY > 0 || event.deltaX > 0 ? 1 : -1;
    const i = tabs.indexOf(current);
    const tab = tabs[(i + step + tabs.length) % tabs.length];
    const direction = step > 0 ? "down" : "up";
    current = tab;
    render();
    swap(direction);
  });

  // ---------- Which tabs have media ----------
  // A tab starts making sound: Firefox marks it "soundplaying" (the speaker icon on
  // the tab). Watching that is more reliable than the audio events, which this
  // script doesn't receive.
  gBrowser.tabContainer.addEventListener("TabAttrModified", event => {
    const tab = event.target;
    const changed = event.detail?.changed || [];
    if (changed.includes("soundplaying") && tab.hasAttribute("soundplaying")) {
      if (tab !== tabs[0]) add(tab);
      else render();
    } else if (tab === current) {
      render();
    }
  });

  gBrowser.tabContainer.addEventListener("TabClose", event => remove(event.target));
  // Put to sleep (tab_sleep.uc.js or Firefox itself)
  gBrowser.tabContainer.addEventListener("TabBrowserDiscarded", event => remove(event.target));

  // Tabs already playing when the window opened
  for (const tab of gBrowser.tabs) {
    if (tab.hasAttribute("soundplaying")) add(tab);
  }
})();
