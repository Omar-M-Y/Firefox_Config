# Firefox, Dia style

My Firefox setup: a Dia/Arc-style theme plus scripts that add features Firefox doesn't have.
Built on Firefox 162 (release).

To change or fix something, see [chrome/GUIDE.md](chrome/GUIDE.md).

## Install

Close Firefox first. The scripts back up your current `chrome` folder and `user.js` in the
profile folder before replacing them.

**Windows** (in a terminal opened with "Run as administrator"):

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

**Mac:**

```bash
bash install.sh
```

Then open Firefox, go to `about:support` and press **Clear startup cache...** once.

For the toolbar and tab bar to follow each site's colour, also install the **Adaptive Tab Bar
Colour** extension. Extensions, bookmarks, logins and Spaces are not part of this folder.

If a Firefox update ever stops the scripts working, run the install script again: updates can
remove the two loader files from Firefox's program folder. Firefox shows a message at the bottom of the
window when that happens.

## Saving changes

On the Windows PC, after changing anything in the Firefox profile:

```powershell
powershell -ExecutionPolicy Bypass -File save.ps1
git add -A
git commit -m "What changed"
git push
```

On the other computer: `git pull`, then run its install script again.

## What's in it

On a Mac, use `Cmd` for `Ctrl` and `Option` for `Alt`.

| Feature | How to use it |
|---|---|
| Command bar | `Ctrl+T` or +; `Ctrl+L` edits the current address. `@t` `@b` `@h` `@a` and a space search only tabs, bookmarks, history or actions. Type a command, such as "split" or "tidy tabs", to run it |
| Command bar tiles | The empty command bar shows your 8 most used sites as tiles, other pages below. Down and Left/Right to reach them; right-click a tile to keep it first or take it off; `show hidden tiles` brings them back |
| Site search | In the command bar, a short word, a space and your search: `yt cats` (YouTube), `gh` (GitHub), `amz` (Amazon), `eb` (eBay), `rd` (Reddit), `wiki`, `maps`, `img`. The list is at the top of `chrome/JS/commandbar_sites.uc.js` |
| Spaces | Dots at the left of the tab bar, with the tab number by the window buttons (`dia.spaces.place` = `toolbar` or `right` moves them); `Ctrl+Alt+1`-`9`. + adds one, right-click a dot to edit it. Each space has its own pinned tabs (right-click a pin to keep it in every space), and a site can always open in one (right-click its tab). Closing a space's last tab leaves a new tab in it; closing that one goes to the space you used before |
| Split view | `Ctrl+Alt+=` split, `Ctrl+Alt+-` unsplit, `Ctrl+Shift+\` swap, `Ctrl+Alt+Left/Right` change side. Each side has its own toolbar in its page's colour, and its own loading line and messages; the media player, extensions and menu buttons sit by the window buttons meanwhile. A new split shows your open tabs as pictures, two in a row, to pick from; right-click a link > "Open Link in Split View" also works inside a split |
| Glance | `Alt`+click a link to preview it (`Option` on a Mac); its buttons put the page in a new tab or in split view just as it is, typed text included. `Ctrl+W` or `Esc` closes it |
| Little Firefox | `Ctrl+Alt+N` (`Cmd+Option+N`); links from other apps open in it. `Ctrl+O` moves the page to the main window. `Esc` closes it (twice while you're typing in the page). Its address bar shows only the security icon, and it has the theme blend too |
| Tab groups | Click the chip to fold; new tabs join the group you're in |
| Tidy tabs | `Ctrl+Alt+G` sorts loose tabs into groups with Firefox's on-device AI; again within a minute undoes it |
| Archive | Tabs unused for 12 hours are archived; `Ctrl+Alt+A` opens the list, and a tab comes back in the space it was in |
| Tab sleep | Tabs unused for 30 minutes are unloaded and fade; click to wake. Tabs with text you typed that would be lost stay awake |
| Copy link | `Ctrl+Shift+C` (`Cmd+Shift+C`), without tracking junk |
| Media player | Right of the address bar while something plays; hover for the big one, a card in the colours of the artwork; middle-click to pause and remove it. Mute and pause match the sound icon on the tab. Goes by itself after 5 minutes paused |
| Pop-out button on videos | A small faint icon in the top right corner of a video; click it to float the video in its own window |
| Download card | A card in the corner while something downloads, with buttons to open it or show its folder; drag the finished file out of it into an email, upload box or folder |
| Screenshot card | `Ctrl+Shift+S`: the picture lands in a card with copy, save and open; drag a saved one out of it |
| Undo for closed tabs | "Tab closed, Undo" at the top of the page for 5 seconds; `Ctrl+Shift+T` still works after that |
| Zoom message | Zooming shows "110%" at the top of the page for a moment, with a Reset button |
| Find bar | `Ctrl+F` is a small pill over the page, which doesn't move; hover for the options |
| Reading mode | Firefox's reading mode in the same style |
| AI download names | File names that say nothing (`IMG_4821.jpg`) are replaced by a local model; right-click a download to rename it or undo. A file open in a tab waits until you close that |
| Simple address | The address bar shows only the site's name, centred; hover for the full address |
| Address bar scrolling | Scroll over the address bar to change tab |
| Address bar icons | Only show when you hover over the address bar; warnings always show |
| Settings pages | `about:preferences` and `about:addons` in the same greys |
| Error pages | "This site can't be reached", certificate warnings and the like as a card in the same greys |
| Ctrl+Tab switcher | Hold Ctrl and press Tab: your last used tabs as a row of page pictures; a quick press flips to the last tab |
| Glass | The command bar, menus, panels, Ctrl+Tab and tab previews are see-through and blurred, in the tab's colour (all but the command bar: Windows 11 only, with Transparency effects on) |
| Animations | Tabs bounce when they open and close, and the sidebar is bouncy too; menus open at once. `--dia-motion` in `settings.css` is the speed of all of them (0 = off) |
| Theme blend | Turn on any theme with a picture (`about:addons` > Themes), animated ones too: the picture melts into the tab bar and toolbar in the page's colour, with a glow in the colour of your space. `theme blend` in the command bar turns it on or off; `--dia-blend-...` in `settings.css` tunes it. Needs the Adaptive Tab Bar Colour extension for the page's colour |
| Pinned tabs | Small floating squares that spring when you pin, unpin or close them; the tab bar stays the same height |
| Accent colour | Follows the site you're on, taken from its icon |
| Floating sidebar | Firefox's sidebar as cards over the page, which never moves or resizes |
| Tab sound icon | Three small moving bars while a tab plays; click to mute |
| Corners | One size everywhere: `--dia-radius` in `settings.css` |
| Update check | Runs by itself after a Firefox update and only speaks up if a feature broke or a style file is missing; `check setup` in the command bar runs it any time |
| Also | Extensions drawer, tab previews, loading line, loading screen, picture-in-picture and PDF viewer styles |

Settings (hours, minutes, on/off) are in `chrome/user.js`, each with a comment.

## Layout

- `chrome/GUIDE.md` how to change things, turn them off, and fix them
- `chrome/styles/settings.css` every size, colour, corner and speed
- `chrome/styles/` the look, one folder per area; each folder's `_index.css` lists its parts
- `chrome/userChrome.css` loads those folders for Firefox's window, `chrome/userContent.css` for
  pages (settings, PDF viewer, code fonts)
- `chrome/JS/` one script per feature, named by area; each explains itself at the top
- `chrome/utils/` and `firefox-program/` the script loader
- `chrome/user.js` settings; the install scripts copy it to the profile folder

Never copy `channel-prefs.js` from one Firefox to another: it belongs to each install.

## Credits

[fx-autoconfig](https://github.com/MrOtherGuy/fx-autoconfig) (script loader),
[Natsumi](https://github.com/greeeen-dev/natsumi-browser) (picture-in-picture and PDF styles),
[WaveFox](https://github.com/QNetITQ/WaveFox) (origin of the tab shape and counter),
[Lucide](https://lucide.dev) (icons).
