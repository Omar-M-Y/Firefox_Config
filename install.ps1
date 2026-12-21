# Installs this setup into Firefox on Windows. Close Firefox first.
#   powershell -ExecutionPolicy Bypass -File install.ps1
# Your current chrome folder and user.js are kept as backups in the profile folder.
param(
    [string]$ProfileDir,                                        # default: Firefox's own default profile
    [string]$FirefoxDir = "$env:ProgramFiles\Mozilla Firefox"
)
$ErrorActionPreference = 'Stop'

if (Get-Process firefox -ErrorAction SilentlyContinue) {
    Write-Host 'Firefox is open. Close it (every window) and run this again.'; exit 1
}
if (-not $ProfileDir) {
    $root = Join-Path $env:APPDATA 'Mozilla\Firefox'
    $section = ''
    $found = @(foreach ($line in Get-Content (Join-Path $root 'profiles.ini')) {
        if ($line -match '^\[(.+)\]') { $section = $Matches[1] }
        elseif ($section -like 'Install*' -and $line -match '^Default=(.+)$') { $Matches[1] }
    }) | Select-Object -Unique
    if (@($found).Count -ne 1) {
        Write-Host 'Could not tell which profile you use. Open about:support in Firefox, copy the'
        Write-Host 'Profile Folder path and run: install.ps1 -ProfileDir "<path>"'; exit 1
    }
    $ProfileDir = if ([IO.Path]::IsPathRooted($found)) { $found } else { Join-Path $root $found }
}
if (-not (Test-Path -LiteralPath $ProfileDir -PathType Container)) { Write-Host "No such profile: $ProfileDir"; exit 1 }
if (-not (Test-Path -LiteralPath $FirefoxDir -PathType Container)) { Write-Host "Firefox isn't at $FirefoxDir (use -FirefoxDir)"; exit 1 }

# 1. The theme and scripts
$stamp = Get-Date -Format 'yyyy-MM-dd-HHmmss'
$chrome = Join-Path $ProfileDir 'chrome'
$userJs = Join-Path $ProfileDir 'user.js'
if (Test-Path -LiteralPath $chrome) { Rename-Item -LiteralPath $chrome "chrome-backup-$stamp" }
if (Test-Path -LiteralPath $userJs) { Copy-Item -LiteralPath $userJs "$userJs.backup-$stamp" }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'chrome') $chrome -Recurse
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'chrome\user.js') $userJs -Force
Write-Host "Theme installed in $ProfileDir (old files kept with 'backup-$stamp' in their names)"

# 2. The script loader, in Firefox's program folder (needs administrator)
$loader = Join-Path $PSScriptRoot 'firefox-program'
$names = 'config.js', 'defaults\pref\config-prefs.js'
$missing = @($names | Where-Object {
    $to = Join-Path $FirefoxDir $_
    -not (Test-Path -LiteralPath $to) -or
        ((Get-Content -LiteralPath $to -Raw) -replace "`r") -ne ((Get-Content -LiteralPath (Join-Path $loader $_) -Raw) -replace "`r")
})
try {
    foreach ($name in $missing) {
        $to = Join-Path $FirefoxDir $name
        New-Item -ItemType Directory -Force (Split-Path $to) | Out-Null
        if (Test-Path -LiteralPath $to) { Copy-Item -LiteralPath $to (Join-Path $ProfileDir "$(Split-Path $to -Leaf).backup-$stamp") }
        Copy-Item -LiteralPath (Join-Path $loader $name) $to -Force
    }
    Write-Host 'Script loader is in place.'
} catch {
    Write-Host "Could not write to $FirefoxDir, so the scripts won't run yet: $($_.Exception.Message)"
    Write-Host 'Run this again from a terminal opened with "Run as administrator".'; exit 1
}
Write-Host 'Done. Open Firefox, go to about:support and press "Clear startup cache..." once.'
