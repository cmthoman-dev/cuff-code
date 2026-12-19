#!/bin/bash
# Cuff Code: sets up the bridge and pairing on macOS or Linux.
#
# UNTESTED on macOS and Linux: it was written and checked for syntax (bash -n) on Windows, where it
# cannot be run. The project is used on Windows; see docs/SETUP.md ("What each system needs"). Read it
# first. Dictation and computer voice require Windows.
#
# Run it from a clone or an unpacked release (never piped from the web):
#   ./install.sh --dry-run      shows each step and what it would do, changes nothing
#   ./install.sh                asks before each step that changes the computer
#   ./install.sh --yes          does not ask (unattended)
#   --provider claude|codex|both   choose providers (default: saved choice or Claude)
#   --codex-plugin             install a startup hook for local Codex sessions
#   --lan                       let your phone reach the bridge over your home network (https, pinned by the pairing code)
#   --port N                    the bridge's port, saved in config.json if it has none yet (default 8477)
#   --state-dir DIR             the bridge's folder for this run (default ~/.cuffcode)
#   --no-start / --no-browser   do not start the bridge / do not open the setup page
#
# Install and sign in to the CLIs you select before running setup.
#
# What it never does: install Node.js, provider CLIs or git for you (it prints the publisher's page and
# stops); use sudo (a firewall change is printed for you to run); replace a token.
set -euo pipefail

PROVIDER=""; PROVIDER_KEYS=""; CODEX_PLUGIN=0
DRY=0; YES=0; LAN=0; PORT_ARG=0; STATE_ARG=""; NO_START=0; NO_BROWSER=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --yes) YES=1 ;;
    --provider) PROVIDER="${2:?Choose claude, codex or both}"; shift ;;
    --codex-plugin) CODEX_PLUGIN=1 ;;
    --lan) LAN=1 ;;
    --port) PORT_ARG="${2:-}"; shift ;;
    --state-dir) STATE_ARG="${2:-}"; shift ;;
    --no-start) NO_START=1 ;;
    --no-browser) NO_BROWSER=1 ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
  shift
done
case "$PORT_ARG" in ''|*[!0-9]*) echo "--port needs a number" >&2; exit 2 ;; esac

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
if [ ! -f "$ROOT/bridge/bridge.js" ]; then
  echo "bridge/bridge.js is not next to install.sh ($ROOT): run it from the repository folder or an unpacked release." >&2
  exit 1
fi
case "$(uname -s)" in Darwin|Linux) ;; *) echo "install.sh is for macOS and Linux; on Windows use install.ps1." >&2; exit 1 ;; esac

STATE="${STATE_ARG:-${CUFF_STATE_DIR:-$HOME/.cuffcode}}"
export CUFF_STATE_DIR="$STATE"
CHANGED=0; SKIPPED=""

say() { printf '%s\n' "$*"; }
ok() { printf '[ok]   %s\n' "$*"; }

# Says what a step does and asks. Returns 0 when it should run.
confirm() {
  say ""; say "== $1"; say "   $2"
  [ -z "${3:-}" ] || say "   Command: $3"
  if [ "$DRY" = 1 ]; then say "   [dry run] This is what would happen; nothing was changed."; return 1; fi
  if [ "$YES" = 1 ]; then return 0; fi
  local answer=""
  if [ -r /dev/tty ]; then read -r -p "   Do this? [y/N] " answer < /dev/tty || answer=""; fi
  case "$answer" in y|Y|yes|YES) return 0 ;; esac
  say "   Skipped."; SKIPPED="$SKIPPED$1; "; return 1
}

mode_of() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1" 2>/dev/null; }   # GNU, then BSD
node_ok() { node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' 2>/dev/null; }
port_open() { node -e 'require("net").connect(Number(process.argv[1]), "127.0.0.1").on("connect", () => process.exit(0)).on("error", () => process.exit(1))' "$1" 2>/dev/null; }

# ---- 1. what you need (never installed for you) ----
say "Cuff Code setup (macOS/Linux, untested)"
say "This script asks before each step that changes this computer and never uses sudo."
[ "$DRY" = 0 ] || say "(--dry-run: showing what would happen; nothing will be changed.)"
say ""; say "== Checking what you need"
MISSING=""
if command -v node >/dev/null 2>&1 && node_ok; then ok "Node.js $(node --version)"; else MISSING="$MISSING\n  Node.js 18 or later: https://nodejs.org/en/download"; fi
CLAUDE_BIN="${CUFF_CLAUDE_BIN:-claude}"
CODEX_BIN="${CUFF_CODEX_BIN:-codex}"
if [ -z "$PROVIDER" ]; then
  PROVIDER=claude
  if [ -f "$STATE/config.json" ] && node_ok; then
    PROVIDER="$(node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").replace(/^\uFEFF/,"")); console.log(String(c.CUFF_CLAUDE)==="0"?"codex":String(c.CUFF_CODEX)==="1"?"both":"claude")' "$STATE/config.json")"
  fi
else
  case "$PROVIDER" in
    claude) PROVIDER_KEYS="CUFF_CLAUDE=1 CUFF_CODEX=0" ;;
    codex) PROVIDER_KEYS="CUFF_CLAUDE=0 CUFF_CODEX=1" ;;
    both) PROVIDER_KEYS="CUFF_CLAUDE=1 CUFF_CODEX=1" ;;
    *) say "Choose --provider claude, codex or both."; exit 2 ;;
  esac
fi
if [ "$PROVIDER" != codex ]; then
  if command -v "$CLAUDE_BIN" >/dev/null 2>&1; then ok "Claude Code $("$CLAUDE_BIN" --version 2>/dev/null | head -n 1)"; else MISSING="$MISSING\n  Claude Code: https://claude.com/claude-code"; fi
fi
if [ "$PROVIDER" != claude ]; then
  say "Paired watches and approved MCP readers can read your local Codex chats."
  if command -v "$CODEX_BIN" >/dev/null 2>&1 && "$CODEX_BIN" --version; then ok "Codex CLI"; else MISSING="$MISSING\n  Install the Codex CLI and sign in with codex login."; fi
elif [ "$CODEX_PLUGIN" = 1 ]; then
  say "Choose --provider codex or both to install the Codex plugin."; exit 2
fi
if command -v git >/dev/null 2>&1; then ok "$(git --version)"; else MISSING="$MISSING\n  git: https://git-scm.com/downloads"; fi
if [ -n "$MISSING" ]; then
  say ""; say "[!!]   Missing, and not installed for you. Get each from its publisher, then run this again:"
  printf '%b\n' "$MISSING"
  exit 1
fi

# ---- 2. the folder and the token: yours alone ----
if [ -d "$STATE" ] && [ "$(mode_of "$STATE")" = "700" ]; then
  ok "The bridge folder $STATE is already private (mode 700)."
elif confirm "Make the bridge folder private" "Creates $STATE if it is missing and limits it to your account (mode 700): it holds the access token and your voiceprint." "mkdir -p \"$STATE\" && chmod 700 \"$STATE\""; then
  mkdir -p "$STATE"; chmod 700 "$STATE"; CHANGED=$((CHANGED + 1)); ok "Done."
fi
if [ -f "$STATE/token" ] && [ "$(mode_of "$STATE/token")" != "600" ]; then
  if confirm "Make the token file private" "The token file is open to other accounts. Limits it to you (mode 600); its contents are not touched." "chmod 600 \"$STATE/token\""; then
    chmod 600 "$STATE/token"; CHANGED=$((CHANGED + 1)); ok "Done."
  fi
fi

# ---- 3. settings, only where missing (node does the JSON, so nothing already there is rewritten) ----
WANT="$PROVIDER_KEYS"
[ "$PORT_ARG" -le 0 ] || [ "$PORT_ARG" = 8477 ] || WANT="$WANT CUFF_PORT=$PORT_ARG"
[ "$LAN" = 0 ] || WANT="$WANT CUFF_HOST=0.0.0.0"
merge() { # merge dry|write KEY=VALUE...: prints what is missing; writes it only with "write"
  local mode="$1"; shift
  node - "$mode" "$STATE/config.json" "$@" <<'JS'
const fs = require('fs');
const [mode, file, ...pairs] = process.argv.slice(2);
let cfg = {}, exists = false;
try { cfg = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); exists = true; } catch (e) { if (e.code !== 'ENOENT') { console.error('INVALID'); process.exit(2); } }
if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) { console.error('INVALID'); process.exit(2); }
const added = [];
for (const p of pairs) {
  const i = p.indexOf('=');
  const k = p.slice(0, i), v = p.slice(i + 1);
  if (k in cfg && (!['CUFF_CODEX','CUFF_CLAUDE'].includes(k) || String(cfg[k]) === v)) continue;
  cfg[k] = /^\d+$/.test(v) ? Number(v) : v;
  added.push(k + ' = ' + v);
}
if (added.length && mode === 'write') {
  fs.writeFileSync(file + '.tmp', JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}
console.log(added.join('\n'));
JS
}
# --lan with no host set yet: when this computer has exactly one home-network address (a private IPv4 on
# one interface, nothing else private: no VPN, no docker bridge), offer it instead of every interface. The
# bridge then also listens on 127.0.0.1 for this computer's own setup page and hook. --yes keeps 0.0.0.0.
if [ "$LAN" = 1 ]; then
  LAN_ADDR="$(node -e 'const a = []; for (const l of Object.values(require("os").networkInterfaces())) for (const n of l || []) if ((n.family === "IPv4" || n.family === 4) && !n.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(n.address)) a.push(n.address); const u = [...new Set(a)]; if (u.length === 1) console.log(u[0])' 2>/dev/null || true)"
  if [ -n "$LAN_ADDR" ] && merge dry CUFF_HOST=x 2>/dev/null | grep -q CUFF_HOST; then
    if [ "$YES" = 1 ]; then
      ok "This computer has one home-network address ($LAN_ADDR). --yes keeps the bridge on every interface (0.0.0.0); to listen on that address only, set CUFF_HOST to it in config.json, or run this without --yes."
    elif confirm "Listen on $LAN_ADDR only" "This computer has one home-network address, $LAN_ADDR. Instead of every network interface (0.0.0.0) the bridge can listen only on it, and on 127.0.0.1 for this computer's own setup page and hook. If your router later gives this computer another address the bridge will not start until CUFF_HOST in config.json is changed (the doctor says so); reserving the address in your router avoids that. Say no to keep 0.0.0.0."; then
      WANT="${WANT/CUFF_HOST=0.0.0.0/CUFF_HOST=$LAN_ADDR}"
    fi
  fi
fi
CONFIG_CHANGED=0
if [ -n "$WANT" ]; then
  # shellcheck disable=SC2086
  if ! TODO="$(merge dry $WANT)"; then say "[!!]   $STATE/config.json is not valid JSON; it is left alone. Fix it, then run this again."; exit 1; fi
  if [ -z "$TODO" ]; then ok "config.json already has every setting this run needs."
  elif confirm "Save settings in config.json" "Save these settings in $STATE/config.json:
$TODO$([ "$LAN" = 0 ] || printf '\n   The bridge then listens on your home network, over https with its own certificate (the pairing code pins its key).')"; then
    mkdir -p "$STATE"; chmod 700 "$STATE"
    # shellcheck disable=SC2086
    merge write $WANT >/dev/null; CHANGED=$((CHANGED + 1)); CONFIG_CHANGED=1; ok "Saved."
  elif [ -n "$PROVIDER_KEYS" ] && [ "$DRY" = 0 ]; then
    say "Provider selection was not saved. Setup stopped."; exit 1
  fi
fi

if [ "$CODEX_PLUGIN" = 1 ] && confirm "Install the Codex plugin" "Start the bridge when a local Codex chat starts or resumes. Review it with /hooks in Codex."; then
  node "$ROOT/bridge/codex-plugin.js" "$CODEX_BIN" "$STATE" "$ROOT/bridge/start.js"
  CHANGED=$((CHANGED + 1))
fi

# The port the bridge will use: the environment, then config.json, then --port, then 8477 (the bridge's own order).
EFFECTIVE_PORT="$(node -e 'const fs = require("fs"); let c = {}; try { c = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch (e) {} console.log(process.env.CUFF_PORT || c.CUFF_PORT || process.argv[2] || 8477)' "$STATE/config.json" "$([ "$PORT_ARG" -le 0 ] || echo "$PORT_ARG")")"

# ---- 4. --lan: the firewall is yours to change (printed, never run) ----
if [ "$LAN" = 1 ]; then
  say ""; say "== Firewall (not changed by this script)"
  say "   If this computer has a firewall, allow port $EFFECTIVE_PORT from your home network only. For example (your network's range instead of 192.168.1.0/24):"
  say "     Linux with ufw:   sudo ufw allow from 192.168.1.0/24 to any port $EFFECTIVE_PORT proto tcp"
  say "     macOS:            allow node to accept incoming connections when macOS asks"
fi

# ---- 5. start the bridge ----
STARTED=0
if [ "$NO_START" = 1 ]; then say ""; say "Not starting the bridge (--no-start)."
elif port_open "$EFFECTIVE_PORT" && [ "$CONFIG_CHANGED" = 0 ]; then ok "The bridge is already running on port $EFFECTIVE_PORT."
elif port_open "$EFFECTIVE_PORT"; then
  if confirm "Restart the bridge" "Finish any active turns before restarting to apply your changes." "node bridge/start.js --restart"; then
    node "$ROOT/bridge/start.js" --restart; STARTED=1; CHANGED=$((CHANGED + 1))
  fi
elif confirm "Start the bridge" "Starts the bridge in the background (node bridge/start.js) on port $EFFECTIVE_PORT. It makes its token on the first start (mode 600) in the folder above. Stop it with: node bridge/start.js --stop" "node bridge/start.js"; then
  node "$ROOT/bridge/start.js"; STARTED=1; CHANGED=$((CHANGED + 1))
  if [ -f "$STATE/token" ] && [ "$(mode_of "$STATE/token")" != "600" ]; then chmod 600 "$STATE/token"; fi
fi

# ---- 6. the doctor, then the setup page ----
if [ "$DRY" = 0 ] && port_open "$EFFECTIVE_PORT"; then
  say ""; say "== Checking the installation (node bridge/start.js --doctor)"
  node "$ROOT/bridge/start.js" --doctor --fast || true
  if [ "$NO_BROWSER" = 0 ] && [ "$STARTED" = 1 ] && confirm "Open the setup page in your browser" "The link holds a one-time key from a file only you can read; it works once. The page shows the pairing code." "node bridge/start.js --setup"; then
    node "$ROOT/bridge/start.js" --setup >/dev/null; CHANGED=$((CHANGED + 1))
  fi
fi

say ""
if [ "$DRY" = 1 ]; then say "Dry run: nothing was changed."
elif [ "$CHANGED" = 0 ] && [ -z "$SKIPPED" ]; then say "Nothing needed changing: this computer is already set up."
else say "Done. Changed $CHANGED thing(s)."; fi
[ -z "$SKIPPED" ] || say "Skipped (you said no): $SKIPPED"
say ""
say "Next: install the phone and watch apps (docs/SETUP.md, \"Install and pair\"), then open the setup page"
say "(node bridge/start.js --setup), press Show pairing code, and scan it with the Cuff Code phone app."
