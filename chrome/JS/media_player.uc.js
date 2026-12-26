// ==UserScript==
// @name           Media player
// @description    A small player in the toolbar, right of the address bar, for media
//                 playing in this window's tabs. Normally it's just the artwork and
//                 little bars that move while it plays.
//                 - Hover over it (or click it): a bigger player opens under it with
//                   the artwork melting into it, in the artwork's own colours, a seek
//                   bar (click or drag), previous / play-pause / next (or back/forward
//                   5 seconds when the site has no tracks), picture-in-picture, "go to
//                   tab" and volume (drag or scroll). Other tabs with media are listed
//                   there too (click one to show it, double-click to go to its tab, or
//                   play/pause it from the list). It closes when the mouse leaves.
//                   With the keyboard: Tab to it, then Tab again to reach the buttons;
//                   Esc closes it.
//                 - Mute and pause always match the sound icon on the tab, whichever one
//                   you use, and the page's own mute button.
//                 - Middle-click it: pauses that tab's media and takes it off the
//                   toolbar. It comes back as soon as you play it again.
//                 - Several tabs with media: it looks like a stack of cards; scroll over
//                   it to flip through them.
//                 Media paused for 5 minutes ("dia.media.minutes" in about:config /
//                 user.js, 0 = never) or in a tab that goes to sleep is taken off too.
//                 The bars are an animation: they don't follow the actual sound.
//                 Styles: styles/media/.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const urlbarContainer = document.getElementById("urlbar-container");
  if (!urlbarContainer) return;
  const { html, xul, siteOf, pictureOfPage, onClose } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const { coloursOf } = ChromeUtils.importESModule("chrome://userscripts/content/lib/colours.sys.mjs");
  const SEEK_SECONDS = 5; // (YouTube and some other sites use their own 5 seconds anyway)

  // ---------- The small player ----------
  // Little bars that move while it plays
  const makeBars = () => html("div", "dia-media-bars", html("span"), html("span"), html("span"), html("span"));

  const art = html("img", { class: "dia-media-art", alt: "" });
  const pill = html(
    "div",
    { class: "dia-media-pill", tabindex: "0", role: "button", "aria-label": "Media player" },
    art,
    makeBars()
  );
  // (overflows: in a narrow window Firefox would move it into the » menu, then back to the
  // wrong end)
  const item = xul("toolbaritem", { id: "dia-media", overflows: "false" }, pill);
  item.hidden = true;
  urlbarContainer.after(item);

  // ---------- The big player (hover over the small one) ----------
  // It unfolds under the small one: large artwork, title, a seek bar you can click or drag,
  // the controls, picture-in-picture and "go to tab". With several tabs playing, the others
  // are listed underneath.
  const button = (name, title) => html("button", { class: `dia-media-btn ${name}`, ...(title && { title }) });

  // Along the top: what it's doing, and the site
  const headState = html("span", "dia-media-state");
  const headSite = html("span", "dia-media-site");
  // The artwork fills the card, behind everything else
  const cardArt = html("img", { class: "dia-media-card-art", alt: "" });
  const cardArtBox = html("div", "dia-media-card-artbox", cardArt);
  const cardTitle = html("div", "dia-media-card-title");
  const cardArtist = html("div", "dia-media-card-artist");

  const seekFill = html("div", "dia-media-seek-fill");
  const seek = html("div", "dia-media-seek", seekFill);
  const timeNow = html("span");
  const timeTotal = html("span");

  const pipButton = button("dia-media-pip", "Picture-in-picture");
  const cardPrev = button("dia-media-prev");
  const cardPlay = button("dia-media-play dia-media-big");
  const cardNext = button("dia-media-next");
  const goButton = button("dia-media-go", "Go to the tab");

  // Along the bottom: mute, and the volume
  const muteButton = button("dia-media-mute");
  const volumeFill = html("div", "dia-media-volume-fill");
  const volumeBar = html(
    "div",
    {
      class: "dia-media-volume-bar",
      tabindex: "0",
      role: "slider",
      "aria-label": "Volume",
      "aria-valuemin": "0",
      "aria-valuemax": "100",
    },
    volumeFill
  );
  const volumeText = html("span", "dia-media-volume-text");
  const volumeRow = html("div", "dia-media-volume", muteButton, volumeBar, volumeText);

  const card = html(
    "div",
    "dia-media-card",
    cardArtBox,
    html("div", "dia-media-head", headState, headSite),
    cardTitle,
    cardArtist,
    seek,
    html("div", "dia-media-times", timeNow, timeTotal),
    html("div", "dia-media-card-controls", pipButton, cardPrev, cardPlay, cardNext, goButton),
    volumeRow
  );
  const others = html("div", "dia-media-others"); // the other tabs with media
  const list = html("div", "dia-media-list", html("div", "dia-media-arrow"), card, others);
  document.documentElement.append(list);

  // ---------- State ----------
  let tabs = []; // tabs with media, most recent first
  let current = null;
  const hooked = new WeakSet();
  const controllerToTab = new WeakMap(); // controller -> tab (for deactivated after navigation)
  const positions = new WeakMap(); // controller -> { duration, position, rate, at, playing }
  const ac = new AbortController();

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

  const siteOfTab = tab => siteOf(tab.linkedBrowser?.currentURI);

  function artFor(tab, metadata) {
    const artwork = metadata.artwork?.[0]?.src;
    return artwork && !artwork.endsWith("defaultFavicon.svg")
      ? artwork
      : tab.image || "chrome://global/skin/icons/defaultFavicon.svg";
  }

  // ---------- Muted ----------
  // Two kinds: the whole tab (the sound icon on the tab), or the player in the page
  // (YouTube's own mute button). It shows as muted for either.
  const pageMuted = new WeakMap(); // message manager -> true or false, as told by IN_PAGE

  const isMuted = tab =>
    !!controllerOf(tab)?.isMuted || !!pageMuted.get(tab?.linkedBrowser?.messageManager);

  // (through the tab, not its media: that's what changes the icon on the tab)
  function setMuted(tab, mute) {
    if (!tab?.linkedBrowser) return;
    if (tab.linkedBrowser.audioMuted != mute) tab.toggleMuteAudio();
    const mm = tab.linkedBrowser.messageManager;
    if (!mute && pageMuted.get(mm)) {
      pageMuted.set(mm, false);
      mm.sendAsyncMessage("DiaMedia:Unmute");
    }
    render();
  }

  // Firefox leaves the sound icon on the tab for a few seconds after the sound stops, for
  // short silences. Paused isn't one: take it off straight away
  function clearSoundIcon(c) {
    if (window.closed || isPlaying(c) || c.isAudible) return;
    const tab = [...gBrowser.tabs].find(t => controllerOf(t) === c);
    if (!tab?.hasAttribute("soundplaying")) return;
    const names = ["soundplaying", "soundplaying-scheduledremoval"];
    for (const name of names) tab.removeAttribute(name);
    gBrowser._tabAttrModified(tab, names);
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
    tabs = [tab, ...tabs.filter(t => t !== tab)];
    const busy = seeking != null || settingVolume || list.hasAttribute("open");
    if (!current || !tabs.includes(current) || !busy) {
      const changed = current && current !== tab;
      current = tab;
      render();
      if (changed) swap("up");
    } else {
      render();
    }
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
  const pauseTimer = setInterval(checkPaused, 5000);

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

  const seekTimer = setInterval(() => {
    if (item.hidden || !item.hasAttribute("playing")) return;
    if (list.hasAttribute("open")) updateSeek();
  }, 500);

  // ---------- Listening to a tab's media ----------
  function hook(c, tab) {
    if (!c) return;
    if (tab) controllerToTab.set(c, tab);
    if (hooked.has(c)) return;
    hooked.add(c);

    const opt = { signal: ac.signal };
    const ownTab = () => [...gBrowser.tabs].find(t => controllerOf(t) === c) ?? null;

    // (any tab's change can show in the list, so always redraw)
    c.addEventListener("playbackstatechange", () => {
      if (window.closed) return;
      const found = ownTab();
      if (!found) return;
      controllerToTab.set(c, found);
      rebase(c);
      // Played again after being taken off the toolbar: straight back
      if (isPlaying(c) && !tabs.includes(found)) {
        add(found);
      }
      checkPaused();
      clearSoundIcon(c);
      render();
    }, opt);
    c.addEventListener("audiblechange", () => {
      if (window.closed || !ownTab()) return;
      clearSoundIcon(c);
    }, opt);
    c.addEventListener("metadatachange", () => {
      if (window.closed || !ownTab()) return;
      render();
    }, opt);
    c.addEventListener("supportedkeyschange", () => {
      if (window.closed || !ownTab()) return;
      render();
    }, opt);
    c.addEventListener("positionstatechange", event => {
      if (window.closed || !ownTab()) return;
      positions.set(c, {
        duration: event.duration,
        position: event.position,
        rate: event.playbackRate || 1,
        at: performance.now(),
        playing: isPlaying(c),
      });
      if (c === controllerOf(current) && list.hasAttribute("open")) updateSeek();
    }, opt);
    // The page no longer has media (closed, navigated away)
    c.addEventListener("deactivated", () => {
      if (window.closed) return;
      const found = tabs.find(t => controllerOf(t) === c) || controllerToTab.get(c);
      if (found && tabs.includes(found)) remove(found);
    }, opt);
  }

  // ---------- Drawing ----------
  function render() {
    if (window.closed) return;
    // Forget tabs that were closed, moved to another window, or no longer have media
    // (gBrowser.tabs rather than comparing windows: the script loader wraps `window`,
    // so it never equals a tab's own window)
    const open = gBrowser.tabs;
    // ("pending": the tab was put to sleep)
    tabs = tabs.filter(t => {
      if (!t.isConnected || t.closing || t.hasAttribute("pending") || !open.includes(t)) return false;
      const ctrl = controllerOf(t);
      return !!ctrl && (ctrl.isActive || isPlaying(ctrl) || ctrl.isAudible);
    });
    if (current && !tabs.includes(current)) current = tabs[0] ?? null;

    const c = controllerOf(current);
    if (!current || !c) {
      item.hidden = true;
      closeList(true);
      return;
    }
    // (each time: a tab that goes to another site gets new ones)
    for (const t of tabs) {
      hook(controllerOf(t), t);
      listenIn(t);
    }
    item.hidden = false;

    // Cards stacked behind the player when several tabs have media
    if (tabs.length > 1) item.setAttribute("stacked", Math.min(tabs.length, 3));
    else item.removeAttribute("stacked");

    const metadata = metadataOf(c);
    const src = artFor(current, metadata);
    if (art.getAttribute("src") !== src) art.setAttribute("src", src);

    item.toggleAttribute("playing", isPlaying(c));
    item.toggleAttribute("muted", isMuted(current));
    if (list.hasAttribute("open")) fillList();
  }

  // ---------- Colours from the artwork ----------
  // Its two strongest colours, as hue and strength; the CSS makes the card, seek bar and
  // play button from them. Artwork without colour gives silver.
  const colours = new Map(); // picture -> { hue, chroma, hue2 }

  cardArt.addEventListener("load", () => {
    const src = cardArt.getAttribute("src");
    let found = colours.get(src);
    if (!found) {
      try {
        found = coloursOf(cardArt, document);
      } catch (e) {
        found = { hue: 0, chroma: 0, hue2: 0 };
      }
      if (colours.size > 30) colours.clear();
      colours.set(src, found);
    }
    list.style.setProperty("--hue", found.hue.toFixed(1));
    list.style.setProperty("--hue2", found.hue2.toFixed(1));
    list.style.setProperty("--colour", found.chroma.toFixed(2));
  });
  cardArt.addEventListener("error", () => {
    list.style.setProperty("--hue", "0");
    list.style.setProperty("--hue2", "0");
    list.style.setProperty("--colour", "0");
  });

  // ---------- Volume ----------
  // Firefox can mute a tab's media itself, but the volume belongs to the player in the
  // page, so a small script there reads and sets it, and says when the page changes it.
  const IN_PAGE = `(() => {
    const players = () => {
      const found = [];
      const walk = root => {
        found.push(...root.querySelectorAll("video, audio"));
        for (const el of root.querySelectorAll("*")) {
          const shadow = el.openOrClosedShadowRoot;
          if (shadow) walk(shadow);
        }
      };
      const look = win => {
        try {
          if (win.document) walk(win.document);
          for (let i = 0; i < win.frames.length; i++) look(win.frames[i]);
        } catch (e) {} // a frame from another site
      };
      look(content);
      return found;
    };
    const main = () => {
      const all = players();
      return all.find(p => !p.paused && !p.muted) || all.find(p => !p.paused) || all.find(p => p.currentTime > 0) || all[0];
    };
    const tell = () => {
      const p = main();
      sendAsyncMessage("DiaMedia:Volume", { volume: p ? p.volume : null, muted: !!p && p.muted });
    };
    for (const type of ["volumechange", "play"]) addEventListener(type, tell, true);
    addMessageListener("DiaMedia:Unmute", () => {
      const p = main();
      if (p) p.muted = false;
    });
    addMessageListener("DiaMedia:GetVolume", tell);
    addMessageListener("DiaMedia:SetVolume", ({ data }) => {
      for (const p of players()) p.volume = data;
    });
  })()`;
  const reached = new WeakSet(); // message managers with the script in them
  let volume = null; // of the tab shown, 0 to 1; null = its player can't be reached
  let settingVolume = false; // while dragging

  // Puts the script in a tab's page
  function listenIn(tab) {
    const mm = tab?.linkedBrowser?.messageManager;
    if (!mm || reached.has(mm)) return mm;
    reached.add(mm);
    mm.addMessageListener("DiaMedia:Volume", ({ data, target }) => {
      const changed = !!pageMuted.get(mm) != data.muted;
      pageMuted.set(mm, data.muted);
      if (target === current?.linkedBrowser && !settingVolume) {
        volume = data.volume;
        showVolume();
      }
      if (changed) render();
    });
    mm.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(IN_PAGE), true);
    return mm;
  }

  function askVolume() {
    listenIn(current)?.sendAsyncMessage("DiaMedia:GetVolume");
  }

  function showVolume() {
    const muted = isMuted(current);
    volumeRow.toggleAttribute("muted", muted || volume === 0);
    volumeRow.toggleAttribute("no-volume", volume == null);
    const percent = Math.round((muted ? 0 : (volume ?? 0)) * 100);
    volumeFill.style.width = `${percent}%`;
    volumeBar.setAttribute("aria-valuenow", percent);
    volumeText.textContent = volume == null ? (muted ? "Muted" : "Mute this tab") : `${percent}%`;
    muteButton.setAttribute("title", muted ? "Unmute" : "Mute");
  }

  let checkVolume = null;
  function setVolume(value) {
    if (volume == null) return;
    volume = Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
    if (isMuted(current) && volume > 0) setMuted(current, false);
    current?.linkedBrowser?.messageManager?.sendAsyncMessage("DiaMedia:SetVolume", volume);
    showVolume();
    // Some sites put their own back: show what it really is
    clearTimeout(checkVolume);
    checkVolume = setTimeout(askVolume, 400);
  }

  muteButton.addEventListener("click", () => setMuted(current, !isMuted(current)));

  const volumeAt = event => {
    const r = volumeBar.getBoundingClientRect();
    return (event.clientX - r.left) / r.width;
  };
  volumeBar.addEventListener("pointerdown", event => {
    if (event.button != 0) return;
    volumeBar.setPointerCapture(event.pointerId);
    settingVolume = true;
    setVolume(volumeAt(event));
  });
  volumeBar.addEventListener("pointermove", event => {
    if (settingVolume) setVolume(volumeAt(event));
  });
  for (const type of ["pointerup", "pointercancel"]) {
    volumeBar.addEventListener(type, () => {
      if (!settingVolume) return;
      settingVolume = false;
      if (!list.matches(":hover") && !item.matches(":hover")) closeList(false);
    });
  }
  volumeRow.addEventListener("wheel", event => {
    event.preventDefault();
    if (event.deltaY) setVolume((isMuted(current) ? 0 : volume) - Math.sign(event.deltaY) * 0.05);
  });
  volumeBar.addEventListener("keydown", event => {
    const step = { ArrowRight: 0.05, ArrowUp: 0.05, ArrowLeft: -0.05, ArrowDown: -0.05 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    setVolume((isMuted(current) ? 0 : volume) + step);
  });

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
    const width = tab.linkedBrowser?.getBoundingClientRect().width || 1200;
    const picture = await pictureOfPage(tab.linkedBrowser, {
      scale: Math.min(1, 600 / width),
      background: "black",
    });
    if (!picture) return null;
    const url = picture.toDataURL("image/jpeg", 0.75);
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

  let volumeOf = null; // the tab the volume shown belongs to

  function fillCard() {
    const tab = current;
    const c = controllerOf(tab);
    if (!tab || !c) return;
    const metadata = metadataOf(c);
    cardTitle.textContent = metadata.title || tab.label;
    const site = siteOfTab(tab);
    cardArtist.textContent = [metadata.artist || site, metadata.album].filter(Boolean).join(" • ");
    headState.textContent = isPlaying(c) ? "Now playing" : "Paused";
    headSite.textContent = site;
    if (volumeOf !== tab) {
      // another tab: ask again
      volumeOf = tab;
      volume = null;
      askVolume();
    }
    showVolume();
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

      const row = html("div", "dia-media-row");
      row.style.setProperty("--i", i + 1);
      row.toggleAttribute("playing", isPlaying(c));
      row.toggleAttribute("muted", isMuted(tab));
      row.setAttribute("title", "Click to show it here, double-click to go to the tab");

      row.append(
        html("img", { class: "dia-media-art", alt: "", src: artFor(tab, metadata) }),
        html(
          "div",
          "dia-media-text",
          html("div", "dia-media-title", metadata.title || tab.label),
          html("div", "dia-media-artist", metadata.artist || siteOfTab(tab))
        ),
        makeBars(),
        html("button", {
          class: "dia-media-btn dia-media-play",
          title: isPlaying(c) ? "Pause" : "Play",
          onclick(event) {
            event.stopPropagation();
            togglePlay(c);
          },
        })
      );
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
    // Grows out of the small player, and is joined to it (styles/media/)
    const from = r.left - parseFloat(list.style.left);
    list.style.setProperty("--dia-media-from", `${from + r.width / 2}px`);
    list.style.setProperty("--dia-media-bridge-left", `${from}px`);
    list.style.setProperty("--dia-media-bridge-width", `${r.width}px`);
    list.style.maxHeight = `${window.innerHeight - r.bottom - 8 - EDGE}px`;
  }

  let openTimer = null;
  let closeTimer = null;

  function openList() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (item.hidden || list.hasAttribute("open")) return;
    volumeOf = null; // it may have changed in the page
    fillList();
    placeList();
    list.setAttribute("open", "");
  }

  function closeList(now) {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (seeking != null || settingVolume) return; // not while dragging a bar
    if (now) hideList();
    else {
      closeTimer = setTimeout(() => {
        // still being used with the keyboard
        if (!list.querySelector(":focus-visible") && !pill.matches(":focus-visible")) hideList();
      }, 260);
    }
  }

  function hideList() {
    list.removeAttribute("open");
    // don't leave the keyboard on a button that can't be seen
    if (list.contains(document.activeElement)) document.activeElement.blur();
  }

  // A short pause before opening, so passing the mouse over doesn't set it off, and
  // before closing, so there's time to move onto the big player
  item.addEventListener("mouseenter", () => {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    openTimer = setTimeout(openList, 100);
  });
  item.addEventListener("mouseleave", () => closeList(false));
  list.addEventListener("mouseenter", () => clearTimeout(closeTimer));
  list.addEventListener("mouseleave", () => closeList(false));

  // The same with the keyboard. The big player sits at the end of the window, so Tab is
  // passed on to its buttons by hand.
  pill.addEventListener("focus", () => {
    if (pill.matches(":focus-visible")) openList();
  });
  pill.addEventListener("keydown", event => {
    if (event.key == "Enter" || event.key == " ") openList();
    else if (event.key == "Tab" && !event.shiftKey && list.hasAttribute("open")) pipButton.focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  pipButton.addEventListener("keydown", event => {
    if (event.key != "Tab" || !event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    pill.focus();
  });
  for (const el of [pill, list]) {
    el.addEventListener("focusout", event => {
      if (event.relatedTarget && (pill.contains(event.relatedTarget) || list.contains(event.relatedTarget))) return;
      if (!list.matches(":hover") && !item.matches(":hover")) closeList(false);
    });
  }

  // Click: open it without the pause. Middle-click: pause it and take it off.
  pill.addEventListener("click", event => {
    if (event.button == 0) openList();
  });
  pill.addEventListener("mousedown", event => {
    event.preventDefault(); // a click doesn't take the keyboard away from the page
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

  // ---------- The big player's controls ----------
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
      console.error("[Media player] picture-in-picture:", e);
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
        console.error("[Media player] seek:", e);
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
    } else if (tab === current || (changed.includes("muted") && tabs.includes(tab))) {
      render();
    }
  });

  gBrowser.tabContainer.addEventListener("TabClose", event => remove(event.target));
  // Put to sleep (tabs_sleep.uc.js or Firefox itself)
  gBrowser.tabContainer.addEventListener("TabBrowserDiscarded", event => remove(event.target));

  onClose(() => {
    ac.abort();
    clearInterval(pauseTimer);
    clearInterval(seekTimer);
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    clearTimeout(checkVolume);
  });

  // Tabs already playing when the window opened
  for (const tab of gBrowser.tabs) {
    if (tab.hasAttribute("soundplaying")) add(tab);
  }
})();
