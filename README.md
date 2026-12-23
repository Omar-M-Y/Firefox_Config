# Firefox, Dia style

My Firefox setup: a Dia/Arc-style theme plus scripts that add features Firefox doesn't have.
Built on Firefox 162 (release).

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
| Spaces | Dots at the left of the tab bar, with the tab number by the window buttons (`dia.spaces.place` = `toolbar` or `right` moves them); `Ctrl+Alt+1`-`9`. + adds one, right-click a dot to edit it |
| Split view | `Ctrl+Shift+=` split, `Ctrl+Shift+-` unsplit, `Ctrl+Shift+\` swap, `Ctrl+Alt+Left/Right` change side. Each side has its own toolbar in its page's colour |
| Glance | `Alt`+click a link to preview it (`Option` on a Mac) |
| Little Firefox | `Ctrl+Alt+N` (`Cmd+Option+N`); links from other apps open in it. `Ctrl+O` moves the page to the main window. Shows only the site's name until you hover over the address |
| Tab groups | Click the chip to fold; new tabs join the group you're in |
| Tidy tabs | `Ctrl+Alt+G` sorts loose tabs into groups with Firefox's on-device AI; again within a minute undoes it |
| Archive | Tabs unused for 12 hours are archived; `Ctrl+Alt+A` opens the list |
| Tab sleep | Tabs unused for 30 minutes are unloaded and fade; click to wake |
| Copy link | `Ctrl+Shift+C` (`Cmd+Shift+C`), without tracking junk |
| Media player | Right of the address bar while something plays; hover for the big one, middle-click to pause and remove it. Goes by itself after 5 minutes paused |
| AI download names | Messy file names are tidied by a local model |
| Address bar scrolling | Scroll over the address bar to change tab |
| Address bar icons | Only show when you hover over the address bar; warnings always show |
| Settings pages | `about:preferences` and `about:addons` in the same greys (`dia_pages.css`) |
| Ctrl+Tab switcher | Hold Ctrl and press Tab: your last used tabs as a row of page pictures; a quick press flips to the last tab |
| Glass menus | The address bar list, menus and panels are see-through and blurred like the command bar (menus and panels: Windows 11 only, with Transparency effects on) |
| Corners | One size everywhere: `--dia-radius` in `dia_corners.css` |
| Update check | Runs by itself after a Firefox update and only speaks up if a feature broke; `check setup` in the command bar runs it any time |
| Also | Extensions drawer, tab previews, loading line, loading screen, picture-in-picture and PDF viewer styles |

Settings (hours, minutes, on/off) are in `chrome/user.js`, each with a comment.

## Layout

- `chrome/userChrome.css` loads the `dia_*.css` files, one per feature
- `chrome/userContent.css` styles pages: PDF viewer and code fonts
- `chrome/JS/` the scripts; each one explains itself at the top
- `chrome/utils/` and `firefox-program/` the script loader
- `chrome/user.js` settings; the install scripts copy it to the profile folder

Never copy `channel-prefs.js` from one Firefox to another: it belongs to each install.

## Credits

[fx-autoconfig](https://github.com/MrOtherGuy/fx-autoconfig) (script loader),
[Natsumi](https://github.com/greeeen-dev/natsumi-browser) (picture-in-picture and PDF styles),
[WaveFox](https://github.com/QNetITQ/WaveFox) (origin of the tab shape and counter),
[Lucide](https://lucide.dev) (icons).
