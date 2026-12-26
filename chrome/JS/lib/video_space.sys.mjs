// Full-screen videos in a Space of their own: patches Firefox once for all windows.
// Used by video_space.uc.js, which says what it does.
//
// The steps:
//   1. A page asks for full screen. Firefox's main process hears that first (onRequest)
//   2. The page is asked if it's for a video (inPage). If not, Firefox carries on as usual
//   3. The page opens the video in Firefox's floating player, which goes full screen
//   4. When you leave full screen, the player puts the video back in the page

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { clearTimeout, setTimeout } from "resource://gre/modules/Timer.sys.mjs";
import { DOMFullscreenParent } from "resource:///actors/DOMFullscreenParent.sys.mjs";
import { PictureInPicture } from "moz-src:///toolkit/components/pictureinpicture/PictureInPicture.sys.mjs";

const PREF = "dia.video.own-space";
const isOn = () => Services.prefs.getBoolPref(PREF, AppConstants.platform == "macosx");

const ANSWER_MS = 2000; // no answer from the page: full screen as usual
const PLAYER_MS = 4000; // no player: the same
const LEAVING_MS = 2000; // the longest to wait for the Mac to finish leaving full screen

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------- In the page ----------
// This function runs in the web pages' processes, so it can't use anything outside itself.
// Pages are known by the number of their browsing context (a tab, or a frame in it).

function inPage() {
  const asked = new Map(); // page number -> the element that wanted to be full screen

  // Every video in a page or element, also inside a site's own components
  function videosIn(root) {
    const videos = root.localName == "video" ? [root] : [...root.querySelectorAll("video")];
    for (const element of [root, ...root.querySelectorAll("*")]) {
      const inside = element.localName?.includes("-") && element.openOrClosedShadowRoot;
      if (inside) videos.push(...videosIn(inside));
    }
    return videos;
  }

  const areaOf = video => {
    const { width, height } = video.getBoundingClientRect();
    return width * height;
  };

  // A video you're watching. Not a video call (srcObject), a silent looping clip, a small one
  // beside something else, or one the site keeps out of the floating player
  const isWatched = (video, window) =>
    video.readyState > 0 && video.videoWidth > 0 && !video.srcObject &&
    !(video.loop && video.muted) && !video.disablePictureInPicture &&
    (!video.paused || video.currentTime > 0) &&
    (video.isCloningElementVisually || areaOf(video) > window.innerWidth * window.innerHeight * 0.15);

  // Sends the video to the floating player, or back when it's there already
  function togglePlayer(video, window) {
    const event = new window.CustomEvent("MozTogglePictureInPicture", { bubbles: true, detail: { reason: "ContextMenu" } });
    window.windowUtils.dispatchEventToChromeOnly(video, event);
  }

  function answer(page) {
    const window = BrowsingContext.get(page)?.docShell?.domWindow;
    if (!window) return null; // in another process, which answers for it
    const { document, windowUtils } = window;
    const [video] = videosIn(document)
      .filter(video => isWatched(video, window))
      .sort((a, b) => b.isCloningElementVisually - a.isCloningElementVisually || areaOf(b) - areaOf(a));
    if (!video) return { is: "something else" };

    // Only the page knows which element it asked for. Make it full screen inside the page
    // alone, look, and undo that at once, before anything is drawn. That also answers the
    // page's request, which would otherwise wait for ever.
    windowUtils.handleFullscreenRequests();
    const element = document.fullscreenElement;
    windowUtils.exitFullscreen();
    if (!element) return { is: "something else" };
    asked.set(page, element);
    if (!videosIn(element).includes(video)) return { is: "something else", askAgain: true };
    if (video.isCloningElementVisually) return { is: "in the player" };
    return { is: "a video", then: () => togglePlayer(video, window) };
  }

  addMessageListener("DiaVideoSpace:Ask", ({ data: { page, question } }) => {
    let result;
    try {
      result = answer(page);
    } catch (e) {
      console.error(e);
      result = { is: "something else" };
    }
    if (!result) return;
    sendAsyncMessage("DiaVideoSpace:Answer", { question, is: result.is, askAgain: !!result.askAgain });
    result.then?.();
  });

  // Full screen as usual after all: ask once more, for the same element
  addMessageListener("DiaVideoSpace:AskAgain", ({ data: { page } }) => {
    const window = BrowsingContext.get(page)?.docShell?.domWindow;
    const element = asked.get(page);
    if (!window || !element) return;
    asked.delete(page);
    if (element.isConnected) element.requestFullscreen().catch(() => {});
  });
}

// ---------- In the main process ----------

const questions = new Map(); // question number -> what to do with the answer
let lastQuestion = 0;

function ask(page) {
  return new Promise(resolve => {
    const question = ++lastQuestion;
    const done = result => {
      clearTimeout(timer);
      questions.delete(question);
      resolve(result);
    };
    const timer = setTimeout(done, ANSWER_MS, { is: "no answer" });
    questions.set(question, done);
    Services.ppmm.broadcastAsyncMessage("DiaVideoSpace:Ask", { page, question });
  });
}

const asUsual = new Set(); // pages whose next request is left to Firefox
const waiting = new Map(); // page -> what to do when its player is there
const goesBack = new WeakSet(); // players this opened: they close when you leave full screen

function askAgain(page) {
  asUsual.add(page);
  Services.ppmm.broadcastAsyncMessage("DiaVideoSpace:AskAgain", { page });
}

/** The floating player with a video of this tab. */
function playerOf(browser) {
  const players = [...Services.wm.getEnumerator("Toolkit:PictureInPicture")];
  return players.findLast(player => !player.closed && PictureInPicture.weakWinToBrowser.get(player) == browser);
}

async function makeFullScreen(player) {
  goesBack.add(player);
  player.addEventListener("MozDOMFullscreen:Exited", () => putBack(player), { once: true });
  try {
    await player.document.body.requestFullscreen();
  } catch (e) {
    console.error("[Video space] the player stays small:", e);
  }
}

// The Mac slides out of the Space first; closing the player during that isn't safe
async function putBack(player) {
  goesBack.delete(player);
  for (let waited = 0; player.fullScreen && waited < LEAVING_MS; waited += 100) await wait(100);
  await wait(100);
  if (!player.closed) player.document.getElementById("unpip").click(); // "back to tab"
}

/** A page wants full screen. True: it's taken care of. False: up to Firefox. */
async function takeOver(actor) {
  const page = actor.browsingContext.id;
  const browser = actor.browsingContext.top.embedderElement;
  // (a window that's full screen has a Space of its own already)
  if (asUsual.delete(page) || !isOn() || !browser?.documentGlobal.gBrowser || browser.documentGlobal.fullScreen) return false;

  const { is, askAgain: again } = await ask(page);
  if (is == "in the player") {
    // The page's own button again: out of full screen. Or you opened the player yourself
    const player = playerOf(browser);
    if (player && goesBack.has(player)) await player.document.exitFullscreen();
    else if (player) await makeFullScreen(player);
    return true;
  }
  if (is != "a video") {
    if (again) askAgain(page);
    return !!again;
  }
  const opened = await new Promise(resolve => {
    const timer = setTimeout(resolve, PLAYER_MS, null);
    waiting.set(page, player => {
      clearTimeout(timer);
      resolve(player);
    });
  });
  waiting.delete(page);
  if (opened) await makeFullScreen(opened);
  else askAgain(page);
  return true;
}

if (!DOMFullscreenParent.prototype.__diaVideoSpace) {
  DOMFullscreenParent.prototype.__diaVideoSpace = true;
  Services.ppmm.addMessageListener("DiaVideoSpace:Answer", ({ data }) => questions.get(data.question)?.(data));
  Services.ppmm.loadProcessScript(`data:application/javascript;charset=utf-8,${encodeURIComponent(`(${inPage})();`)}`, true);

  const { receiveMessage } = DOMFullscreenParent.prototype;
  DOMFullscreenParent.prototype.receiveMessage = function (message) {
    if (message.name != "DOMFullscreen:Request" || !isOn()) return receiveMessage.call(this, message);
    takeOver(this)
      .catch(e => {
        console.error("[Video space]", e);
        return false;
      })
      .then(done => {
        if (!done && !this.hasBeenDestroyed()) receiveMessage.call(this, message);
      });
    return undefined;
  };

  // Resolves once the player is there and has the video
  const { handlePictureInPictureRequest } = PictureInPicture;
  PictureInPicture.handlePictureInPictureRequest = async function (wgp, ...rest) {
    const page = wgp.browsingContext.id;
    const browser = wgp.browsingContext.top.embedderElement;
    const result = await handlePictureInPictureRequest.call(this, wgp, ...rest);
    waiting.get(page)?.(playerOf(browser));
    return result;
  };
}
