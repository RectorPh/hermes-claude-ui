# Install the Claude look (skins + desktop theme) and the UI plugins into Hermes on Windows.
# Safe to re-run: existing copies go to <HERMES_HOME>\backups\ first.
#
#   powershell -ExecutionPolicy Bypass -File install.ps1                     # default set, skin claude-dark
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Skin claude-light  # light skin
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Skin none          # keep the current skin
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Skip excalidraw    # leave plugins out (comma list)
#   powershell -ExecutionPolicy Bypass -File install.ps1 -List | -DryRun | -Uninstall
#
# No clone needed: this one line downloads the repo and runs the installer.
#   irm https://raw.githubusercontent.com/RectorPh/hermes-claude-ui/main/install.ps1 | iex
param(
  [string]$Skin = 'claude-dark',
  [string[]]$Skip = @(),
  [switch]$List,
  [switch]$DryRun,
  [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'  # the progress bar makes Invoke-WebRequest very slow on Windows PowerShell 5.1
function J { [IO.Path]::Combine([string[]]$args) }

$DefaultPlugins = @('claude-theme', 'btw-sidebar', 'scroll-hold', 'composer-click-focus', 'resume-shortcut', 'hide-composer-placeholder', 'excalidraw')
# titlebar-drag-gaps is a macOS-only fix, so it is not offered here.
$Skins = @('claude-dark', 'claude-light')

if ($List) {
  Write-Output "Default plugins : $($DefaultPlugins -join ' ')"
  Write-Output "Skins           : $($Skins -join ' ')"
  Write-Output 'Skill           : excalidraw-canvas (comes with the excalidraw plugin)'
  return
}

# Hermes home: $env:HERMES_HOME, else %LOCALAPPDATA%\hermes (Hermes' Windows default).
if ($env:HERMES_HOME) { $HH = $env:HERMES_HOME }
elseif ($env:LOCALAPPDATA) { $HH = Join-Path $env:LOCALAPPDATA 'hermes' }
else { $HH = Join-Path $HOME '.hermes' }
if (-not (Test-Path -LiteralPath $HH -PathType Container)) {
  Write-Error "Hermes home not found: $HH (install Hermes first, or set HERMES_HOME)."
  return
}

# A terminal opened before Hermes was installed has no hermes on PATH yet: look in the install folders too.
if (-not (Get-Command hermes -ErrorAction SilentlyContinue)) {
  $dirs = @((J $HH 'bin'))
  if ($env:LOCALAPPDATA) { $dirs += (J $env:LOCALAPPDATA 'Microsoft' 'WindowsApps') }
  foreach ($d in $dirs) {
    if (Test-Path -LiteralPath (Join-Path $d 'hermes.exe')) { $env:Path = "$d;$env:Path"; break }
  }
}

function Invoke-Step([string]$Text, [scriptblock]$Action) {
  if ($DryRun) { Write-Output "+ $Text" } else { & $Action }
}

$SkillDst = J $HH 'skills' 'creative' 'excalidraw-canvas'

if ($Uninstall) {
  foreach ($p in $DefaultPlugins + @('titlebar-drag-gaps')) {
    $d = J $HH 'desktop-plugins' $p
    if (Test-Path -LiteralPath $d) { Invoke-Step "remove $d" { Remove-Item -LiteralPath $d -Recurse -Force }; Write-Output "removed plugin $p" }
  }
  foreach ($s in $Skins) {
    $f = J $HH 'skins' "$s.yaml"
    if (Test-Path -LiteralPath $f) { Invoke-Step "remove $f" { Remove-Item -LiteralPath $f -Force }; Write-Output "removed skin $s" }
  }
  if (Test-Path -LiteralPath $SkillDst) { Invoke-Step "remove $SkillDst" { Remove-Item -LiteralPath $SkillDst -Recurse -Force }; Write-Output 'removed skill excalidraw-canvas' }
  if (Get-Command hermes -ErrorAction SilentlyContinue) {
    $cur = (& hermes config get display.skin 2>$null | Out-String).Trim()
    if ($Skins -contains $cur) { Invoke-Step 'hermes config set display.skin default' { & hermes config set display.skin default | Out-Null }; Write-Output 'display.skin -> default' }
  }
  Write-Output 'Done. Desktop plugins unload within a few seconds.'
  return
}

# Repo source: the folder of this script, or a fresh download when run through irm | iex.
$Repo = $null
if ($PSScriptRoot -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'desktop-plugins'))) {
  $Repo = $PSScriptRoot
} else {
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("hermes-claude-ui-" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  $zip = Join-Path $tmp 'repo.zip'
  Write-Output 'Downloading https://github.com/RectorPh/hermes-claude-ui ...'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/RectorPh/hermes-claude-ui/archive/refs/heads/main.zip' -OutFile $zip
  Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
  $Repo = Join-Path $tmp 'hermes-claude-ui-main'
}

# -File passes "a,b" as one string, so split on commas as well.
$SkipList = @($Skip | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$Plugins = @($DefaultPlugins | Where-Object { $SkipList -notcontains $_ })
$Backup = J $HH 'backups' ('hermes-claude-ui-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$script:BackedUp = $false

function Backup-Item([string]$Path, [string]$Name) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $dst = Join-Path $Backup $Name
  Invoke-Step "backup $Path -> $dst" {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dst) | Out-Null
    Copy-Item -LiteralPath $Path -Destination $dst -Recurse -Force
  }
  $script:BackedUp = $true
}

Invoke-Step "mkdir skins, desktop-plugins in $HH" {
  New-Item -ItemType Directory -Force -Path (J $HH 'skins'), (J $HH 'desktop-plugins') | Out-Null
}

foreach ($s in $Skins) {
  $dst = J $HH 'skins' "$s.yaml"
  Backup-Item $dst (J 'skins' "$s.yaml")
  Invoke-Step "copy skin $s" { Copy-Item -LiteralPath (J $Repo 'skins' "$s.yaml") -Destination $dst -Force }
  Write-Output "skin    $s"
}

foreach ($p in $Plugins) {
  $dst = J $HH 'desktop-plugins' $p
  Backup-Item $dst (J 'desktop-plugins' $p)
  Invoke-Step "copy plugin $p" {
    if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Recurse -Force }
    Copy-Item -LiteralPath (J $Repo 'desktop-plugins' $p) -Destination $dst -Recurse -Force
  }
  Write-Output "plugin  $p"
}

if ($Plugins -contains 'excalidraw') {
  Backup-Item $SkillDst (J 'skills' 'excalidraw-canvas')
  Invoke-Step 'copy skill excalidraw-canvas' {
    New-Item -ItemType Directory -Force -Path $SkillDst | Out-Null
    Copy-Item -LiteralPath (J $Repo 'skills' 'excalidraw-canvas' 'SKILL.md') -Destination (Join-Path $SkillDst 'SKILL.md') -Force
  }
  Write-Output 'skill   excalidraw-canvas'
}

if ($Skin -ne 'none') {
  if (Get-Command hermes -ErrorAction SilentlyContinue) {
    Invoke-Step "hermes config set display.skin $Skin" { & hermes config set display.skin $Skin | Out-Null }
    Write-Output "display.skin -> $Skin"
  } else {
    Write-Output "hermes CLI not on PATH: set the skin later with  hermes config set display.skin $Skin"
  }
}

if ($script:BackedUp -and -not $DryRun) { Write-Output "Backup of replaced files: $Backup" }
Write-Output @'

Done. Next steps in the Hermes desktop app:
  1. Wait a few seconds. If a plugin does not show, press Ctrl+K -> "Reload desktop plugins".
  2. The app follows display.skin. If the colors did not change: Settings -> Appearance -> claude-dark.
     The "Claude" theme there has a light/dark pair.
  3. Settings -> Plugins lists every plugin; turn off any you do not want.
'@
