// ==UserScript==
// @name           Theme blend
// @description    Mixes the picture of the theme you have turned on (about:addons -> Themes,
//                 animated ones too) with the colour of the page. Firefox uses one theme at
//                 a time, and Adaptive Tab Bar Colour's own replaces yours, picture included.
//                 This puts your theme's picture back behind the tabs, tinted by the page,
//                 with a glow in the colour of your space at the end where the spaces are.
//                 The picture moves only in the window you're using. Turning on another
//                 theme keeps the page's colour, so the new picture goes straight behind it.
//                 Little Firefox has it too, behind its one row.
//                   How strong:  --dia-blend-... in styles/settings.css
//                   On or off:   "theme blend" in the command bar, or dia.theme-blend
//                 The look itself: styles/toolbar/theme-blend.css. Themes with only
//                 colours have nothing to blend and change nothing.
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  const { isMini, isPrivate, html, onClose, motionSpeed, addCommands, showMessage } = ChromeUtils.importESModule(
    "chrome://userscripts/content/lib/helpers.sys.mjs"
  ).helpersFor(window);

  const PREF = "dia.theme-blend";
  const THEME_CHANGED = "lightweight-theme-styling-update";
  const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  const { LightweightThemeManager } = ChromeUtils.importESModule(
    "resource://gre/modules/LightweightThemeManager.sys.mjs"
  );
  const root = document.documentElement;
  const isOn = () => Services.prefs.getBoolPref(PREF, true);

  // ---------- Keeping the page's colour when you turn on another theme ----------
  // A theme you turn on goes over everything, also over the colours the extension gave this
  // window, and the extension only paints again when you change tabs. So its colours are
  // put back at once, before the window is drawn.

  const windowId = window.docShell.outerWindowID;
  let pageColours = null; // what the extension painted last in this window
  let resetting = false;

  function keepPageColours(subject) {
    if (resetting) return;
    const change = subject?.wrappedJSObject;
    if (change?.window == windowId) {
      pageColours = change.theme ? change : null;
    } else if (!change?.window && pageColours) {
      // (this runs before Firefox has given the window the new theme; a microtask runs after)
      queueMicrotask(() => pageColours && Services.obs.notifyObservers(pageColours, THEME_CHANGED));
    }
  }

  // The extension turned off or removed: its colours go too, as Firefox no longer knows
  // they're there
  const extensions = {
    gone(addon) {
      if (!pageColours || addon.id != pageColours.theme?.id) return;
      pageColours = null;
      const yours = { ...LightweightThemeManager.themeData, window: windowId };
      yours.wrappedJSObject = yours; // (Firefox reads the theme through this)
      resetting = true;
      try {
        Services.obs.notifyObservers(yours, THEME_CHANGED);
      } finally {
        resetting = false;
      }
    },
    onDisabled: addon => extensions.gone(addon),
    onUninstalled: addon => extensions.gone(addon),
  };

  Services.obs.addObserver(keepPageColours, THEME_CHANGED);
  AddonManager.addAddonListener(extensions);
  onClose(() => {
    Services.obs.removeObserver(keepPageColours, THEME_CHANGED);
    AddonManager.removeAddonListener(extensions);
  });

  if (isPrivate) return; // private windows should look private

  // A mini window has no loading screen, so your whole theme would show until the extension
  // has painted. It starts with the colours of the window you used last instead.
  Object.defineProperty(window, "diaPageColours", { get: () => pageColours });
  if (isMini) {
    const { BrowserWindowTracker } = ChromeUtils.importESModule("resource:///modules/BrowserWindowTracker.sys.mjs");
    const last = BrowserWindowTracker.orderedWindows.find(win => win != window && !win.closed && win.diaPageColours);
    if (last) {
      const colours = { ...last.diaPageColours, window: windowId };
      colours.wrappedJSObject = colours; // (Firefox reads the theme through this)
      Services.obs.notifyObservers(colours, THEME_CHANGED);
    }
  }

  // ---------- The theme's pictures ----------

  const darkQuery = window.matchMedia("(-moz-system-dark-theme)");

  /** The pictures of the theme that's turned on, the top one first; [] if it has none. */
  function themePictures() {
    // (themeData is the theme you turned on, not the colours an extension puts over it)
    const { theme, darkTheme } = LightweightThemeManager.themeData;
    const dark = darkTheme && darkQuery.matches;
    const used = dark ? darkTheme : theme;
    if (!used) return [];
    const list = value => value?.split(",").map(part => part.trim()) ?? [];
    const [places, tilings, sizes] =
      [used.backgroundsAlignment, used.backgroundsTiling, used.backgroundsSize].map(list);
    const pictures = (used.additionalBackgrounds ?? []).map((source, i) => ({
      source,
      place: places[i] || "right top",
      tiling: tilings[i] || "no-repeat",
      size: sizes[i] || "auto",
    }));
    if (used.headerImage) {
      pictures.unshift({ source: used.headerImage, place: "right top", tiling: "no-repeat", size: "auto" });
    }
    return pictures;
  }

  /** The picture as CSS. A theme can also describe a gradient: { "linear-gradient": "..." } */
  function asCss(source) {
    if (typeof source == "string") return `url("${CSS.escape(source)}")`;
    if (source && typeof source == "object") {
      const entry = Object.entries(source)[0];
      if (entry) return `${entry[0]}(${entry[1]})`;
    }
    return "none";
  }

  const load = source =>
    new Promise(done => {
      if (typeof source != "string") return done(null);
      const image = new Image();
      image.onload = () => done(image);
      image.onerror = () => done(null);
      image.src = source;
    });

  /**
   * How bright the pictures are on average, and how much that varies (both 0 to 1), so that
   * dark and light themes can be evened out. Looks at the top right, where themes begin.
   */
  function measure(images) {
    const WIDTH = 300, HEIGHT = 24, SCALE = 0.25;
    const canvas = html("canvas", { width: WIDTH, height: HEIGHT });
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.scale(SCALE, SCALE);
    for (const image of [...images].reverse()) { // the lowest one first
      if (image?.naturalWidth) context.drawImage(image, WIDTH / SCALE - image.naturalWidth, 0);
    }
    const { data } = context.getImageData(0, 0, WIDTH, HEIGHT);
    let count = 0, sum = 0, squares = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue; // see-through
      const light = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      count++;
      sum += light;
      squares += light * light;
    }
    if (!count) return { average: 0.5, spread: 0.18 };
    const average = sum / count;
    return { average, spread: Math.sqrt(Math.max(0, squares / count - average * average)) };
  }

  // ---------- Showing them ----------

  const clamp = (low, value, high) => Math.min(high, Math.max(low, value));
  let shown = ""; // what's on screen now
  let turn = 0;

  async function update() {
    const pictures = isOn() ? themePictures() : [];
    const key = JSON.stringify(pictures);
    if (key == shown) return;
    const mine = ++turn;
    if (!pictures.length) {
      root.removeAttribute("dia-theme-blend");
      shown = key;
      return;
    }
    const images = await Promise.all(pictures.map(picture => load(picture.source)));
    if (mine != turn || window.closed) return; // another theme in the meantime

    const set = (name, value) => root.style.setProperty(name, value);
    set("--dia-blend-pictures", pictures.map(picture => asCss(picture.source)).join(", "));
    set("--dia-blend-place", pictures.map(picture => picture.place).join(", "));
    set("--dia-blend-tiling", pictures.map(picture => picture.tiling).join(", "));

    // Evened out: middle grey on average, because that's what blending leaves as it is
    let level = { average: 0.5, spread: 0.18 };
    try {
      level = measure(images);
    } catch (e) {} // a picture that can't be read
    const brightness = clamp(0.5, 0.5 / Math.max(level.average, 0.01), 6);
    set("--dia-blend-brightness", brightness.toFixed(2));
    set("--dia-blend-contrast", clamp(0.5, 0.18 / Math.max(level.spread * brightness, 0.01), 2).toFixed(2));

    // A picture that doesn't fill the window is made bigger until it reaches far enough
    const narrow = pictures.every(
      (picture, i) => images[i]?.naturalWidth > 0 && picture.tiling == "no-repeat" && picture.size == "auto"
    );
    const widest = Math.max(0, ...images.map(image => image?.naturalWidth ?? 0));
    const scale = narrow && widest > 0;
    set("--dia-blend-width", scale ? `max(${widest}px, var(--dia-blend-reach))` : "100vw");
    set("--dia-blend-size", pictures.map((picture, i) =>
      scale ? `calc(var(--dia-blend-width) * ${images[i].naturalWidth / widest}) auto` : picture.size
    ).join(", "));
    root.setAttribute("dia-theme-blend", "");
    shown = key;
  }

  // The picture goes down to the bottom of the toolbar (or of the tab bar, when a split view
  // hides the toolbar), and its two parts have to line up
  const toolbox = document.getElementById("navigator-toolbox");
  const toolbar = document.getElementById("nav-bar");
  if (toolbox && toolbar) {
    const sizes = new ResizeObserver(() => {
      const whole = toolbox.getBoundingClientRect();
      const bar = toolbar.getBoundingClientRect();
      root.style.setProperty("--dia-blend-bar-top", bar.top - whole.top + "px");
      root.style.setProperty("--dia-blend-height", (bar.height ? bar.bottom - whole.top : whole.height) + "px");
    });
    sizes.observe(toolbox);
    sizes.observe(toolbar);
    onClose(() => sizes.disconnect());
  }

  // ---------- Moving only in the window you're using ----------
  // (This is for all moving pictures of the window itself; pages have their own)

  const MOVE = Ci.imgIContainer.kNormalAnimMode;
  const ONCE = Ci.imgIContainer.kLoopOnceAnimMode;
  const REST = Ci.imgIContainer.kDontAnimMode;
  const prefAnimMode = () => {
    const mode = Services.prefs.getStringPref("image.animation_mode", "normal");
    return mode == "none" ? REST : mode == "once" ? ONCE : MOVE;
  };

  let inUse = Services.focus.activeWindow == window;
  let paused = false;

  function moveOrRest() {
    const pref = prefAnimMode();
    const rest = root.hasAttribute("dia-theme-blend") && !(inUse && motionSpeed() > 0);
    if (rest) {
      if (pref == MOVE) {
        window.windowUtils.imageAnimationMode = REST;
        paused = true;
      }
    } else if (paused) {
      window.windowUtils.imageAnimationMode = pref;
      paused = false;
    }
  }

  const refresh = () => update().then(moveOrRest).catch(e => console.error("[Theme blend]", e));

  Services.obs.addObserver(refresh, THEME_CHANGED);
  Services.prefs.addObserver(PREF, refresh);
  darkQuery.addEventListener("change", refresh);
  onClose(() => {
    Services.obs.removeObserver(refresh, THEME_CHANGED);
    Services.prefs.removeObserver(PREF, refresh);
    darkQuery.removeEventListener("change", refresh);
  });
  for (const type of ["activate", "deactivate"]) {
    window.addEventListener(type, event => {
      if (event.target != window) return;
      inUse = type == "activate";
      moveOrRest();
    });
  }
  refresh();

  addCommands(() => [{
    id: "theme-blend",
    title: isOn() ? "Turn theme blend off" : "Turn theme blend on",
    words: ["theme blend", "blend theme", "blend"],
    run() {
      Services.prefs.setBoolPref(PREF, !isOn());
      const noPicture = isOn() && !themePictures().length;
      showMessage(noPicture ? "Theme blend on: turn on a theme with a picture" : `Theme blend ${isOn() ? "on" : "off"}`);
    },
  }]);
})();
