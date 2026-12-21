#!/bin/bash
# Installs this setup into Firefox on a Mac. Quit Firefox first (Cmd+Q).
#   bash install.sh ["/path/to/profile"] ["/path/to/Firefox.app"]
# Your current chrome folder and user.js are kept as backups in the profile folder.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
profile="${1:-}"
app="${2:-/Applications/Firefox.app}"
root="$HOME/Library/Application Support/Firefox"

if pgrep -x firefox >/dev/null 2>&1; then
  echo "Firefox is open. Quit it (Cmd+Q) and run this again."; exit 1
fi
if [ -z "$profile" ]; then
  found="$(awk '{ sub(/\r$/, "") } /^\[/ { inst = /^\[Install/ } inst && /^Default=/ { print substr($0, 9) }' "$root/profiles.ini" 2>/dev/null | sort -u || true)"
  if [ -z "$found" ] || [ "$(printf '%s\n' "$found" | wc -l)" -ne 1 ]; then
    echo "Could not tell which profile you use. Open about:support in Firefox, copy the"
    echo "Profile Folder path and run: bash install.sh \"<path>\""; exit 1
  fi
  case "$found" in /*) profile="$found" ;; *) profile="$root/$found" ;; esac
fi
[ -d "$profile" ] || { echo "No such profile: $profile"; exit 1; }
[ -d "$app/Contents/Resources" ] || { echo "Firefox isn't at $app"; exit 1; }

# 1. The theme and scripts
stamp="$(date +%Y-%m-%d-%H%M%S)"
if [ -e "$profile/chrome" ]; then mv "$profile/chrome" "$profile/chrome-backup-$stamp"; fi
if [ -e "$profile/user.js" ]; then cp "$profile/user.js" "$profile/user.js.backup-$stamp"; fi
cp -R "$here/chrome" "$profile/chrome"
cp "$here/chrome/user.js" "$profile/user.js"
echo "Theme installed in $profile (old files kept with 'backup-$stamp' in their names)"

# 2. The script loader, inside Firefox.app
res="$app/Contents/Resources"
for name in config.js defaults/pref/config-prefs.js; do
  if cmp -s "$here/firefox-program/$name" "$res/$name"; then continue; fi
  if [ -e "$res/$name" ]; then cp "$res/$name" "$profile/$(basename "$name").backup-$stamp"; fi
  if ! { mkdir -p "$(dirname "$res/$name")" && cp "$here/firefox-program/$name" "$res/$name"; }; then
    echo "Could not write inside $app, so the scripts won't run yet."
    echo "Allow Terminal in System Settings > Privacy & Security > App Management, then run this again."
    exit 1
  fi
done
echo "Script loader is in place."
echo "Done. Open Firefox, go to about:support and press \"Clear startup cache...\" once."
