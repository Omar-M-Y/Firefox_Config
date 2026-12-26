// ==UserScript==
// @name           Full-screen videos in their own Space (Mac)
// @description    A video's full-screen button sends only the video to a Space of its own, like
//                 in Safari. Firefox stays where it is, and the page says that the video is
//                 playing in picture-in-picture. Esc, or the page's full-screen button
//                 again, puts the video back.
//                 It's Firefox's floating player (page/picture-in-picture.css) made full
//                 screen, so it has that player's buttons and not the site's.
//                 As usual, with the whole window: games, slides, video calls, sites that
//                 don't allow the player, and when the window is full screen already.
//                 Only on a Mac. "dia.video.own-space" in about:config / user.js: false turns
//                 it off, true turns it on for Windows too.
//                 The Space needs "full-screen-api.macos-native-full-screen" (in user.js).
// ==/UserScript==

(function () {
  if (!window.gBrowser) return;
  // Patches Firefox once for all windows
  ChromeUtils.importESModule("chrome://userscripts/content/lib/video_space.sys.mjs");
})();
