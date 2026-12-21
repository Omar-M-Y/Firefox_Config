# Copies the setup you're using now from your Firefox profile into this folder, ready to
# commit. Run it after changing something:
#   powershell -ExecutionPolicy Bypass -File save.ps1
param([string]$ProfileDir)
$ErrorActionPreference = 'Stop'
if (-not $ProfileDir) {
    $root = Join-Path $env:APPDATA 'Mozilla\Firefox'
    $section = ''
    $found = @(foreach ($line in Get-Content (Join-Path $root 'profiles.ini')) {
        if ($line -match '^\[(.+)\]') { $section = $Matches[1] }
        elseif ($section -like 'Install*' -and $line -match '^Default=(.+)$') { $Matches[1] }
    }) | Select-Object -Unique
    if (@($found).Count -ne 1) { Write-Host 'Could not tell which profile you use; pass -ProfileDir "<path>"'; exit 1 }
    $ProfileDir = if ([IO.Path]::IsPathRooted($found)) { $found } else { Join-Path $root $found }
}
$from = Join-Path $ProfileDir 'chrome'
$to = Join-Path $PSScriptRoot 'chrome'
# Never mirror from a missing or empty folder: that would empty this copy
if (-not (Test-Path -LiteralPath (Join-Path $from 'userChrome.css'))) { Write-Host "No setup found in $from"; exit 1 }
robocopy $from $to /MIR /NJH /NJS /NDL /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Write-Host "Copying failed (robocopy code $LASTEXITCODE)"; exit 1 }
# The user.js Firefox really uses is the one in the profile folder
$userJs = Join-Path $ProfileDir 'user.js'
if (Test-Path -LiteralPath $userJs) { Copy-Item -LiteralPath $userJs (Join-Path $to 'user.js') -Force }
Write-Host 'Saved. See what changed with: git status'
exit 0
