// Firefox settings for this Dia-style setup.
//
// HOW TO USE: this file only works one level up, in the profile folder itself (next to
// prefs.js), not inside the chrome folder. After copying the chrome folder to a new
// computer, move this file up into the profile folder and restart Firefox.
//
// Firefox applies these every time it starts, so a change made in about:config to one of
// them is undone at the next start: change it here instead (both copies, if you keep one in
// the chrome folder). To stop using it, delete this file (settings keep their last values).
//
// Colours, sizes and animation speed aren't here: they're in chrome/styles/settings.css.

// ==================== Yours to change ====================

// Tabs unused for this many minutes are put to sleep to free memory. 0: never
user_pref("dia.sleep.minutes", 30);

// Tabs unused for this many hours close and go to the Archive. 0: never
user_pref("dia.archive.hours", 12);

// "Tab closed, Undo" shows for this many seconds after you close a tab. 0: never
user_pref("dia.tabs.undo-seconds", 5);

// The media player leaves the toolbar after this many minutes paused. 0: never
user_pref("dia.media.minutes", 5);

// AI names for downloads, from a model on this computer.
// "messy": only code-like names, "all": every download, "off": never
user_pref("dia.downloads.ai-rename", "messy");

// The download card stays this many seconds after a download is done, and the screenshot
// card after you've copied or saved the picture
user_pref("dia.downloads.card-seconds", 8);
// It replaces Firefox's own downloads panel, which would open at every download. If you turn
// the card off (JS/downloads_card.uc.js), set this to true
user_pref("browser.download.alwaysOpenPanel", false);

// Ctrl+Tab shows your last used tabs as pictures. false: plain Ctrl+Tab, left to right
user_pref("browser.ctrlTab.sortByRecentlyUsed", true);

// Hovering over a tab shows a preview, with a picture of the page
user_pref("browser.tabs.hoverPreview.enabled", true);
user_pref("browser.tabs.hoverPreview.showThumbnails", true);
// The same for the tabs in a folded group
user_pref("browser.tabs.groups.hoverPreview.enabled", true);

// A playing video goes on in the floating player when you go to another tab, and back into the
// page when you return
user_pref("media.videocontrols.picture-in-picture.enable-when-switching-tabs.enabled", true);

// Picture-in-picture: rounded corners, controls tinted with the accent ("": plain)
user_pref("dia.pip.rounded", true);
user_pref("dia.pip.material", "tinted-haze");
// The pop-out button on videos is only its small icon, without Firefox's "Pop out this video" label
user_pref("media.videocontrols.picture-in-picture.video-toggle.has-used", true);

// PDF viewer: small toolbar, that shrinks until you hover over it, tinted with the accent
user_pref("dia.pdf.compact", true);
user_pref("dia.pdf.compact-dynamic", true);
user_pref("dia.pdf.material", "tinted-haze");

// More options, shown with what they do when they're not set. Take the // away to change one.
// Copied links lose their tracking junk:
// user_pref("dia.clean-links", true);
// A new tab joins the tab group you're in:
// user_pref("dia.groups.new-tabs-join", true);
// Where the spaces' dots are: "left", "right" or "toolbar"
// user_pref("dia.spaces.place", "left");
// The picture of the theme you turned on, behind the tabs and tinted by the page:
// user_pref("dia.theme-blend", true);

// ==================== Needed: leave these as they are ====================

// Lets Firefox load the chrome folder at all
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);

// Horizontal tabs (the theme is built for these)
user_pref("sidebar.verticalTabs", false);

// Lets the toolbar icons (chrome/styles/icons) take the toolbar's colour. Without it
// Firefox draws them with no colour, so they're invisible.
user_pref("svg.context-properties.content.enabled", true);

// What you pick in the address bar opens in the current tab. The command bar turns this on
// only while it's open; this resets it if it was ever left on.
user_pref("browser.urlbar.openintab", false);

// Pressing Alt doesn't open the menu bar (File, Edit, View...), so Alt+click on a link
// opens Glance instead. The menu bar is still under right-click on the tab bar, or F10.
user_pref("ui.key.menuAccessKeyFocuses", false);

// Spaces are built on Firefox's containers
user_pref("privacy.userContext.enabled", true);
user_pref("privacy.userContext.ui.enabled", true);

// The extensions (puzzle) button is always shown: every extension lives in it
user_pref("extensions.unifiedExtensions.button.always_visible", true);

// Remember more closed tabs (Firefox keeps 25) so archived ones can be brought back
user_pref("browser.sessionstore.max_tabs_undo", 50);

// No rough drawing of the default theme before Firefox has loaded: it flashed before the
// loading screen
user_pref("browser.startup.preXulSkeletonUI", false);

// Windows blurs what's behind menus and panels. 0: solid menus
user_pref("widget.windows.mica.popups", 1);

// On a Mac, a video fades to full screen, as it does on Windows. true: macOS slides the whole
// window to a Space of its own instead, without the fade. Windows ignores this.
user_pref("full-screen-api.macos-native-full-screen", false);

// No sliding from Firefox when the sidebar opens, because that resizes the page. It floats
// over the page and has its own animation (styles/page/sidebar.css).
user_pref("sidebar.animation.enabled", false);
