// Text you typed in a page and haven't sent yet. Used by tabs_sleep.uc.js and
// tabs_archive.uc.js, so they don't throw it away.
//
// Firefox brings back what's in ordinary text boxes when a sleeping tab wakes up, but not
// what's in the rich ones (with bold, pictures and so on) of email and chat sites.
//
// A small script in every page notes which boxes you typed in, and answers when asked if
// there's still text in them. (Boxes in an embedded page from another site aren't seen.)

const ASK = "DiaTyped:Ask";
const ANSWER = "DiaTyped:Answer";
const LONGEST_WAIT_MS = 1500;

// Runs in the page. Passed on as text, since pages can't read files from the profile.
function pageScript() {
  let typedIn = [];
  addEventListener("input", event => {
    if (!event.isTrusted) return;
    const element = event.originalTarget; // also inside a page's own components
    if (element?.nodeType != 1) return;
    const rich = element.isContentEditable;
    if (!rich && element.localName != "textarea") return;
    let top = element;
    while (rich && top.parentElement?.isContentEditable) top = top.parentElement;
    typedIn = typedIn.filter(note => note.box.deref()?.isConnected);
    if (!typedIn.some(note => note.box.deref() == top)) typedIn.push({ box: new WeakRef(top), rich });
  }, true);
  addMessageListener("DiaTyped:Ask", ({ data }) => {
    const left = typedIn.filter(({ box }) => {
      const element = box.deref();
      // (some editors keep an invisible character in an empty box)
      const text = element?.isConnected ? (element.value ?? element.textContent) : "";
      return /[^\s\u200B-\u200D\uFEFF]/.test(text);
    });
    sendAsyncMessage("DiaTyped:Answer", { id: data.id, any: left.length > 0, rich: left.some(note => note.rich) });
  });
}

/** Starts noting it in this window's pages. (Doing it twice has no effect.) */
export function watchTyping(window) {
  if (window.diaWatchesTyping) return;
  window.diaWatchesTyping = true;
  window.messageManager.loadFrameScript(
    "data:application/javascript;charset=utf-8," + encodeURIComponent(`(${pageScript})();`),
    true
  );
}

let lastId = 0;

/**
 * What's typed in a tab's page and not sent: { any, rich }. rich: some of it is in a box that
 * Firefox can't bring back. A page that doesn't answer in time counts as having some.
 */
export function typedIn(tab) {
  const nothing = { any: false, rich: false };
  if (tab.hasAttribute("pending")) return Promise.resolve(nothing); // not loaded
  const window = tab.documentGlobal;
  const mm = tab.linkedBrowser?.messageManager;
  if (!mm || tab.linkedBrowser.isRemoteBrowser === false) return Promise.resolve(nothing);
  const id = ++lastId;
  return new Promise(resolve => {
    const done = answer => {
      window.clearTimeout(timer);
      mm.removeMessageListener(ANSWER, listener);
      resolve(answer);
    };
    const listener = ({ data }) => data.id == id && done(data);
    const timer = window.setTimeout(() => done({ any: true, rich: true }), LONGEST_WAIT_MS);
    mm.addMessageListener(ANSWER, listener);
    mm.sendAsyncMessage(ASK, { id });
  });
}
