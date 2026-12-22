// Firefox settings for this Dia-style setup.
//
// HOW TO USE: this file only works one level up, in the profile folder itself
// (next to prefs.js), not inside the chrome folder. After copying the chrome folder
// to a new computer, move this file up into the profile folder and restart Firefox.
//
// Firefox applies these every time it starts, so a change made in about:config to
// one of them is undone at the next start: change it here instead.
// To stop using it, delete this file (the settings keep their last values).

// Let Firefox load the chrome folder at all
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);

// Horizontal tabs (the theme is built for these)
user_pref("sidebar.verticalTabs", false);

// Address bar opens things in the current tab as normal. The command bar script turns
// this on only while the bar is open; this resets it if it was ever left on.
user_pref("browser.urlbar.openintab", false);

// Lets the Lucide toolbar icons (chrome/dia_icons) take the toolbar's colour. Without
// it Firefox draws them with no colour, so they're invisible.
user_pref("svg.context-properties.content.enabled", true);

// Pressing Alt doesn't open the menu bar (File, Edit, View...), so Alt+click on a link
// opens Glance instead of the menu. The menu bar is still under right-click on the
// tab bar, or press F10.
user_pref("ui.key.menuAccessKeyFocuses", false);

// Picture-in-picture and PDF viewer styles from Natsumi (chrome/natsumi/pip.css and
// pdfjs.css). Renamed from Natsumi's own natsumi.* settings; the full list of options
// is at the top of each file. Change them here - user.js sets them on every start.
//   Picture-in-picture: rounded corners, controls tinted with the accent colour
user_pref("dia.pip.rounded", true);
user_pref("dia.pip.material", "tinted-haze");
//   PDF viewer: small toolbar that shrinks until you hover it, tinted with the accent
user_pref("dia.pdf.compact", true);
user_pref("dia.pdf.compact-dynamic", true);
user_pref("dia.pdf.material", "tinted-haze");

// Tab hover previews with a picture of the page (styled by chrome/dia_tabpreview.css)
user_pref("browser.tabs.hoverPreview.enabled", true);
user_pref("browser.tabs.hoverPreview.showThumbnails", true);

// Auto-archive (chrome/JS/auto_archive.uc.js): tabs unused for this many hours close by
// themselves and go to History > Recently Closed Tabs. 0 turns it off.
user_pref("dia.archive.hours", 12);
// No "skeleton" window: Windows Firefox draws a rough copy of the default theme before
// it has loaded, which flashed before this theme's loading screen (dia_startup.css)
user_pref("browser.startup.preXulSkeletonUI", false);

// Containers on: Spaces (chrome/JS/dia_spaces.uc.js) are built on them
user_pref("privacy.userContext.enabled", true);
user_pref("privacy.userContext.ui.enabled", true);

// Extensions drawer (chrome/JS/dia_drawer.uc.js): the puzzle button is always shown
user_pref("extensions.unifiedExtensions.button.always_visible", true);

// Tab sleep (chrome/JS/tab_sleep.uc.js): tabs unused for this many minutes are unloaded
// to free memory but stay in the tab bar. 0 turns it off.
user_pref("dia.sleep.minutes", 30);

// Firefox's preview of a folded tab group's tabs when hovering its chip
user_pref("browser.tabs.groups.hoverPreview.enabled", true);

// Remember more closed tabs (Firefox keeps 25) so archived ones can be brought back
user_pref("browser.sessionstore.max_tabs_undo", 50);

// AI download names (chrome/JS/download_rename.uc.js), run by a local model on this PC:
// "messy" renames only code-like names, "all" every download, "off" never
user_pref("dia.downloads.ai-rename", "messy");

// Media player in the toolbar (chrome/JS/media_player.uc.js): taken off the toolbar after
// this many minutes paused (0 = never).
user_pref("dia.media.minutes", 5);

// Ctrl+Tab shows your last used tabs as pictures (chrome/JS/ctrl_tab.uc.js).
// false: plain Ctrl+Tab, left to right.
user_pref("browser.ctrlTab.sortByRecentlyUsed", true);

// Windows blurs the page behind menus and panels (chrome/dia_menus.css). 0: solid menus.
user_pref("widget.windows.mica.popups", 1);
