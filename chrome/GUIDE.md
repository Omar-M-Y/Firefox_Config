# Guide

How this setup is put together, and how to change or fix it yourself.

## After any change

| You changed | Do this |
|---|---|
| A `.css` file | Restart Firefox |
| Anything in `JS/` | Open `about:support`, click **Clear startup cache…** (top right). Firefox restarts |
| `user.js` | Restart Firefox. Only the copy next to the `chrome` folder counts, not the one in it |

Copy the `chrome` folder somewhere before a big change. That's all a backup needs to be.

## I want to change…

**A size, colour, corner or speed:** `styles/settings.css`. Everything you're likely to want is in there, with a comment on each line. The most used ones:

| What | Setting |
|---|---|
| How round everything is | `--dia-radius` |
| Speed of all animations (0 = off) | `--dia-motion` |
| Width of a tab | `--dia-tab-width` |
| Frame round the page | `--dia-frame-gap` |
| How see-through the command bar and cards are | `--dia-glass-opacity` |
| How see-through menus are | `--dia-menu-opacity` |
| One fixed accent colour instead of the site's | `--dia-accent` |
| Size of the command bar | `--commandbar-width` |
| Size of the media player | `--dia-media-size`, `--dia-media-card-width` |

**Your theme's picture behind the tabs:** turn on any theme with a picture (`about:addons` → Themes). `--dia-blend-...` in `styles/settings.css` is how strong it is, how far it reaches, how much of its own colour it keeps, and the glow of your space. "theme blend" in the command bar turns it on or off.

**The colour of a space in the frame:** `--dia-space-tint` in `styles/settings.css`, 0% for none.

**How long before a tab sleeps, is archived, or the media player, download and screenshot cards or "Tab closed, Undo" go away:** the top half of `user.js`.

**A keyboard shortcut:** near the top of its script, for example `const SHORTCUT = "Ctrl+Alt+A";` in `JS/tabs_archive.uc.js`. Menus show the new one by themselves. Use uppercase letters, numbers, `-`, `=`, `\`, `Left` or `Right`, with `Ctrl` and `Alt` or `Shift` (on a Mac they become Cmd and Option).

**An icon:** replace its file in `styles/icons/` with another `.svg` of the same name. Icons from [lucide.dev](https://lucide.dev) match. In the new file, set `stroke="context-fill" stroke-opacity="context-fill-opacity" stroke-width="1.75"` (replacing `stroke="currentColor"`) like the others have, or it won't follow the toolbar's colour and weight.

**Which tracking bits are cut from copied links:** the two lists at the top of `JS/lib/clean_links.sys.mjs`.

**The sites you can search from the command bar (`yt cats`):** the list at the top of `JS/commandbar_sites.uc.js`. It says how to add one.

**The names you type for a command:** `words:` in the script of that feature.

## I want to turn something off

**A look:** open `userChrome.css`, go to the folder's `_index.css`, and put the line between comment marks:

```css
/* @import "glance.css"; */
```

**A feature:** add `.off` to the end of its script's name, for example `page_glance.uc.js.off`. Take it away to turn it back on. If a feature has both a script and a style file, the script is the one to turn off, with three exceptions:

- Loading screen: turn off its line in `styles/windows/_index.css` instead. Without its script it would stay for 4 seconds.
- Update check: also turn off `scripts-message.css` there, or it says the scripts aren't running.
- Download card: also set `browser.download.alwaysOpenPanel` back to `true` in `user.js` (and `about:config`), so Firefox's own downloads panel opens again.

## Where everything is

```
chrome/
  userChrome.css       start of all the styles for Firefox's window
  userContent.css      the same for pages inside a tab (Settings, PDFs, reading mode)
  user.js              Firefox settings
  styles/
    settings.css       every value worth changing
    base/              corners, colours and speed that everything uses
    tabs/              the tab bar: tabs, pinned, groups, spaces, counter
    toolbar/           frame, buttons, address bar
    command-bar/       the bar from + or Ctrl+T
    media/             the media player
    page/              round the page: find bar, messages, sidebar, split view, Glance, tab overview, loading line
    panels/            menus, Archive, extensions, downloads, screenshots, tab preview, Ctrl+Tab
    windows/           Little Firefox, loading screen
    firefox-pages/     Settings, Add-ons, error pages, split view's tab chooser, reading mode, PDF viewer, the pop-out button on videos
    icons/             the toolbar icons
  JS/                  one script per feature
    lib/               code that several scripts share
  utils/               what makes Firefox run the scripts. Not mine: leave it alone
```

It branches like a tree. `userChrome.css` loads each folder's `_index.css`, and that loads the files in the folder. To add a file, put it in a folder and add an `@import` line to that folder's `_index.css`.

### The scripts

The first word is the area, so they sort together. Each starts with a description of what it does.

| Script in `JS/` | What it does | Its look |
|---|---|---|
| `commandbar` | + and Ctrl+T open the command bar; Ctrl+L edits the address in it | `command-bar/bar.css` |
| `commandbar_commands` | Commands you can type | `command-bar/commands.css` |
| `commandbar_scopes` | `@t` `@b` `@h` `@a` | `command-bar/scopes.css` |
| `commandbar_sites` | `yt cats`: searches a site directly | |
| `commandbar_tabs` | Finds your open tabs | |
| `commandbar_tiles` | Tiles for your most used sites | `command-bar/tiles.css` |
| `downloads_card` | The card in the corner while something downloads; drag the finished file out of it | `panels/download-card.css` |
| `downloads_rename` | AI names for downloads whose name says nothing; right-click one to rename it or undo | |
| `links_clean` | Copied links lose their tracking junk | |
| `links_copy` | Ctrl+Shift+C copies the page's link | `page/message.css` |
| `media_player` | The media player | `media/` |
| `page_accent` | Takes the accent colour from the site's icon | `base/colours.css` |
| `page_glance` | Alt+click: a quick look at a link | `page/glance.css` |
| `page_loading_line` | The line while a page loads; in a split, one on each side | `page/loading-line.css` |
| `page_sidebar` | Lets you drag the floating sidebar's edge | `page/sidebar.css` |
| `page_zoom` | "110%" with Reset when you zoom | `page/message.css` |
| `screenshots_card` | The card after a screenshot (Ctrl+Shift+S); drag a saved one out of it | `panels/screenshot-card.css` |
| `small_animations` | The bookmark star's pop, split view settling in, new tabs when the tab bar is full | |
| `split_chooser` | Pictures of your tabs, two in a row, when you start a split | `firefox-pages/split-chooser.css` |
| `split_links` | A link beside the page you're on: right-click it, or from Glance | |
| `split_shortcuts` | Ctrl+Alt+= splits, Ctrl+Alt+- unsplits, Ctrl+Shift+\ swaps the sides, Ctrl+Alt+Left/Right switches sides | |
| `split_toolbars` | A toolbar on each side of a split; the main one's buttons go beside the window buttons | `page/split-view.css` |
| `tabs_archive` | Archives old tabs; Ctrl+Alt+A | `panels/archive.css` |
| `tabs_counter` | Keeps the tab counter in its place | `tabs/counter.css` |
| `tabs_groups` | New tabs join the group you're in | `tabs/groups.css` |
| `tabs_overview` | Ctrl+Alt+O: all your tabs as pictures, by space | `page/tab-overview.css` |
| `tabs_pins` | Tabs spring when you pin, unpin or close a pinned one | `tabs/pinned.css` |
| `tabs_sleep` | Puts unused tabs to sleep, but not ones with text you typed | `tabs/faded.css` |
| `tabs_spaces` | Spaces: their tabs, pinned tabs and sites | `tabs/spaces.css` |
| `tabs_switcher` | Ctrl+Tab with pictures | `panels/tab-switcher.css` |
| `tabs_tidy` | Sorts tabs into groups with AI; Ctrl+Alt+G | `tabs/faded.css` |
| `tabs_undo` | "Tab closed, Undo" for a few seconds | `page/message.css` |
| `toolbar_extensions` | Keeps extensions in the puzzle button | `panels/extensions.css` |
| `toolbar_scroll_tabs` | Scroll on the address bar to switch tabs | |
| `toolbar_site_name` | Only the site's name in the address bar | `toolbar/address-bar-name.css` |
| `toolbar_theme_blend` | The picture of your theme behind the tabs, tinted by the page; in Little Firefox too | `toolbar/theme-blend.css` |
| `update_check` | Checks everything after a Firefox update | `windows/scripts-message.css` |
| `video_pop_out` | Playing videos pop out when you leave their tab; this puts them back in a split too | `page/picture-in-picture.css` |
| `window_loading_screen` | Lifts the loading screen | `windows/loading-screen.css` |
| `window_mini` | Little Firefox | `windows/mini-window.css` |

## Something broke

**1. Type `check setup` in the command bar.** It names the feature that isn't working, or a style file it can't find. **Copy details** gives you the technical part.

**2. Match what you see:**

| What you see | Usually |
|---|---|
| Everything looks like normal Firefox | `userChrome.css` is missing, or `toolkit.legacyUserProfileCustomizations.stylesheets` is off in `about:config` |
| It looks right, but the command bar and other features are gone | Firefox isn't running the scripts. Clear the startup cache. If that doesn't help, see "New computer" |
| One area looks wrong after your change | A missing `;` or `}` in the file you changed |
| A script change does nothing | The startup cache wasn't cleared |
| The toolbar icons are invisible | `svg.context-properties.content.enabled` must be true (it's in `user.js`) |

**3. Look for the error.** Ctrl+Shift+J opens the Browser Console. Errors name the file and line, like `tabs_spaces.uc.js:120`.

**4. Find the cause by halves.** Turn off half the lines in `userChrome.css`. Still wrong? It's in the other half. Repeat with that folder's `_index.css`. For scripts, do the same with `.off`.

**5. Get everything back.** Quit Firefox and put a copy of the `chrome` folder back, yours or the one on GitHub. Your tabs, bookmarks, passwords and spaces aren't in this folder, so replacing it can't lose them.

### Finding the name of something on screen

1. In `about:config`, set `devtools.chrome.enabled` and `devtools.debugger.remote-enabled` to true.
2. Press Ctrl+Alt+Shift+I and accept the question.
3. Click the arrow at the top left, then the thing you want. You'll see its name (`#nav-bar`) and which file and line styles it.

Turn both settings off again afterwards.

Two things to know when you write styles: most lines need `!important` to win over Firefox's own, and `:root` is the window itself.

## New computer

1. Copy the `chrome` folder into the profile folder (`about:support` > **Profile Folder** > **Open Folder**).
2. Move `user.js` from the `chrome` folder up into the profile folder.
3. Put the two loader files into Firefox's program folder. `install.ps1` (Windows) or `install.sh` (Mac) from the GitHub project does all of this for you.
4. Clear the startup cache.

If a Firefox update ever stops the scripts, step 3 is what to redo.
