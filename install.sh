#!/usr/bin/env bash
# Install the Claude look (skins + desktop theme) and the UI plugins into Hermes.
# Safe to re-run: existing copies go to $HERMES_HOME/backups/ first.
#
#   ./install.sh                     # default set, skin claude-dark
#   ./install.sh --skin claude-light # pick the light skin
#   ./install.sh --skin none         # do not change display.skin
#   ./install.sh --skip excalidraw   # leave one plugin out (repeatable)
#   ./install.sh --with-dragfix      # also install titlebar-drag-gaps
#   ./install.sh --list              # show what is in this repo
#   ./install.sh --uninstall         # remove what this repo installs
#   ./install.sh --dry-run           # print the actions only
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HH="${HERMES_HOME:-$HOME/.hermes}"
# Git Bash / MSYS on Windows: Hermes lives in %LOCALAPPDATA%\hermes, not ~/.hermes
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*)
    if [ -z "${HERMES_HOME:-}" ] && [ -n "${LOCALAPPDATA:-}" ] && command -v cygpath >/dev/null 2>&1; then
      HH="$(cygpath -u "$LOCALAPPDATA")/hermes"
    fi ;;
esac

DEFAULT_PLUGINS=(claude-theme btw-sidebar scroll-hold composer-click-focus resume-shortcut hide-composer-placeholder excalidraw)
OPTIONAL_PLUGINS=(titlebar-drag-gaps)
SKINS=(claude-dark claude-light)

SKIN="claude-dark"; DRY=0; UNINSTALL=0; DRAGFIX=0; SKIP=()

while [ $# -gt 0 ]; do
  case "$1" in
    --skin) SKIN="${2:?--skin needs a value}"; shift 2 ;;
    --skip) SKIP+=("${2:?--skip needs a plugin name}"); shift 2 ;;
    --with-dragfix) DRAGFIX=1; shift ;;
    --dry-run) DRY=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --list)
      echo "Default plugins : ${DEFAULT_PLUGINS[*]}"
      echo "Optional plugins: ${OPTIONAL_PLUGINS[*]} (--with-dragfix)"
      echo "Skins           : ${SKINS[*]}"
      echo "Skill           : excalidraw-canvas (comes with the excalidraw plugin)"
      exit 0 ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

run() { if [ "$DRY" = 1 ]; then echo "+ $*"; else "$@"; fi; }
skipped() { local x; for x in "${SKIP[@]:-}"; do [ "$x" = "$1" ] && return 0; done; return 1; }

PLUGINS=()
for p in "${DEFAULT_PLUGINS[@]}"; do skipped "$p" || PLUGINS+=("$p"); done
[ "$DRAGFIX" = 1 ] && PLUGINS+=("${OPTIONAL_PLUGINS[@]}")

if [ ! -d "$HH" ]; then
  echo "Hermes home not found: $HH (install Hermes first, or set HERMES_HOME)." >&2
  exit 1
fi

SKILL_DST="$HH/skills/creative/excalidraw-canvas"

if [ "$UNINSTALL" = 1 ]; then
  for p in "${DEFAULT_PLUGINS[@]}" "${OPTIONAL_PLUGINS[@]}"; do
    [ -d "$HH/desktop-plugins/$p" ] && run rm -rf "$HH/desktop-plugins/$p" && echo "removed plugin $p"
  done
  for s in "${SKINS[@]}"; do
    [ -f "$HH/skins/$s.yaml" ] && run rm -f "$HH/skins/$s.yaml" && echo "removed skin $s"
  done
  [ -d "$SKILL_DST" ] && run rm -rf "$SKILL_DST" && echo "removed skill excalidraw-canvas"
  if command -v hermes >/dev/null 2>&1; then
    cur="$(hermes config get display.skin 2>/dev/null || true)"
    case "$cur" in claude-dark|claude-light) run hermes config set display.skin default && echo "display.skin -> default" ;; esac
  fi
  echo "Done. Desktop plugins unload within a few seconds."
  exit 0
fi

BACKUP="$HH/backups/hermes-claude-ui-$(date +%Y%m%d-%H%M%S)"
backup() {  # $1 = existing path, $2 = name inside the backup folder
  [ -e "$1" ] || return 0
  run mkdir -p "$BACKUP/$(dirname "$2")"
  run cp -R "$1" "$BACKUP/$2"
}

run mkdir -p "$HH/skins" "$HH/desktop-plugins"

for s in "${SKINS[@]}"; do
  backup "$HH/skins/$s.yaml" "skins/$s.yaml"
  run cp "$REPO/skins/$s.yaml" "$HH/skins/$s.yaml"
  echo "skin    $s"
done

for p in "${PLUGINS[@]}"; do
  backup "$HH/desktop-plugins/$p" "desktop-plugins/$p"
  run rm -rf "$HH/desktop-plugins/$p"
  run cp -R "$REPO/desktop-plugins/$p" "$HH/desktop-plugins/$p"
  echo "plugin  $p"
done

if printf '%s\n' "${PLUGINS[@]}" | grep -qx excalidraw; then
  backup "$SKILL_DST" "skills/excalidraw-canvas"
  run mkdir -p "$SKILL_DST"
  run cp "$REPO/skills/excalidraw-canvas/SKILL.md" "$SKILL_DST/SKILL.md"
  echo "skill   excalidraw-canvas"
fi

if [ "$SKIN" != "none" ]; then
  if command -v hermes >/dev/null 2>&1; then
    run hermes config set display.skin "$SKIN" >/dev/null
    echo "display.skin -> $SKIN"
  else
    echo "hermes CLI not on PATH: set the skin later with  hermes config set display.skin $SKIN"
  fi
fi

[ -d "$BACKUP" ] && echo "Backup of replaced files: $BACKUP"
cat <<'EOF'

Done. Next steps in the Hermes desktop app:
  1. Wait a few seconds. If a plugin does not show, press Cmd+K -> "Reload desktop plugins".
  2. Settings -> Appearance -> pick the "Claude" theme (light/dark toggle works).
  3. Settings -> Plugins lists every plugin; turn off any you do not want.
EOF
