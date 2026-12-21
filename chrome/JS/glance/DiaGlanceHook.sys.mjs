// Glance: catches Alt+click on links. Used by JS/glance.uc.js.
//
// Every link click in a web page is reported to Firefox's ClickHandlerParent, which
// decides where the link opens. Alt+click normally does nothing there (the page
// doesn't follow modified clicks itself), so this announces left-clicked web links as
// a "dia-glance-open" notification instead; the window that holds the page shows it
// in its Glance card and marks the notification handled. Every other click, or one
// no window handles, goes to Firefox exactly as before.
// Lives in a module so the change is made once and outlives any single window.

import { ClickHandlerParent } from "resource:///actors/ClickHandlerParent.sys.mjs";

const proto = ClickHandlerParent.prototype;

if (!proto.diaGlanceOriginalContentAreaClick) {
  proto.diaGlanceOriginalContentAreaClick = proto.contentAreaClick;

  proto.contentAreaClick = function (data) {
    try {
      if (
        !data.ctrlKey &&
        !data.metaKey &&
        !data.shiftKey &&
        data.button === 0 &&
        /^https?:/i.test(data.href ?? "")
      ) {
        const request = {
          browser: this.manager.browsingContext.top.embedderElement,
          url: data.href,
          principal: data.triggeringPrincipal,
          // Alt held when the mouse button came up. If not, the window still shows a
          // card when Alt was pressed just before (see glance.uc.js).
          altKey: !!data.altKey,
          handled: false,
        };
        Services.obs.notifyObservers({ wrappedJSObject: request }, "dia-glance-open");
        if (request.handled) {
          return;
        }
      }
    } catch (e) {
      console.error("[Glance]", e);
    }
    return this.diaGlanceOriginalContentAreaClick(data);
  };
}

export const DiaGlanceHook = true;
