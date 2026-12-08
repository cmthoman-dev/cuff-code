#!/bin/bash
# Sets up the Tontaube speech server inside its own WSL distro (run as root in it, because it installs
# packages and makes a user):
#   wsl -d tontaube -u root -- bash -c "sed 's/\r$//' bridge/tts/setup.sh | bash"   (from the repository folder)
# (install.ps1 -Tts does this for you, after asking.)
#
# What it does, in order:
#   1. Ubuntu's audio and build packages (apt), as root.
#   2. A dedicated user, "tontaube", without a password or a login shell. It owns the install, so the
#      server can run as it and not as root (see "Running the server" below).
#   3. uv, the Python package manager, at a pinned version, into /usr/local/bin (everybody can run it).
#      Its installer script is downloaded to a file and run only if its SHA-256 is UV_INSTALLER_SHA256.
#   4. The server at a pinned release (a commit) in /opt/tontaube, and its locked Python environment,
#      both made by the tontaube user: nothing downloaded from a package index runs as root.
# Model files are downloaded by the server on its first start; their licence is in docs/MODELS.md. The
# bridge starts the server with each model's repository and commit from bridge/tts/models.json.
#
# What is downloaded and run is pinned: the server to a commit (a tag can be moved, a commit can't),
# and the uv installer to a version and the SHA-256 of its script. To update the server, look up the new
# commit with
#   git ls-remote https://github.com/craitech/tontaube.git 'refs/tags/<tag>^{}'
# and change TAG and COMMIT below, then "server" and the model commits in bridge/tts/models.json (a test
# keeps the two server commits equal). To update uv, change UV_VERSION and UV_INSTALLER_SHA256 together:
# the installer script is different for every version, so its SHA-256 changes with UV_VERSION. Work it out
# by downloading the script without running it:
#   curl -LsSf https://astral.sh/uv/<version>/install.sh | sha256sum
#
# Running the server. Once this script has run, the bridge starts the server as the tontaube user, with
# /usr/local/bin/uv (it asks the distro once per start: bridge/tts-user.js). A distro this script has not
# been run on again still has the server started as root, with /root/.local/bin/uv, which keeps working
# (that path points at the shared uv, and root can run what the tontaube user installed); the bridge
# then logs one line suggesting to run this script again.
#
# The downloaded models carry over. An install that ran as root has them in /root/.cache/huggingface (the
# models) and /root/.cache/tontaube (things the server built from them). They are moved (a rename, not a
# copy, inside the distro's disk) into the tontaube user's home, and left linked from /root/.cache, so
# neither user downloads them again.
#
# Safe to run again: each part checks what is already there. DRY_RUN=1 only prints what it would do.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
TAG=v1.2.0   # the release; COMMIT is the commit this tag points at
COMMIT=3c2f3d75d3c3583268ca12d2d73edb27d23e9bde
UV_VERSION=0.13.10
# The SHA-256 of https://astral.sh/uv/$UV_VERSION/install.sh: it changes with UV_VERSION (see the note above).
UV_INSTALLER_SHA256=51781aafe6950cc659f79873e1bdca55fbb9da6e0ef650bf98093a0f0aaaf453
APP_USER=tontaube
APP_DIR=/opt/tontaube
APP_HOME=/home/$APP_USER
UV_DIR=/usr/local/bin
UV_BIN=/usr/local/bin/uv

DRY=${DRY_RUN:-}
# Runs a command that changes something (or, with DRY_RUN=1, only says it would).
act() { echo "+ $*"; [ -n "$DRY" ] || "$@"; }
# The same, as the tontaube user, in its own home, with the shared uv on the path.
as_app() {
  echo "+ (as $APP_USER) $*"
  [ -n "$DRY" ] || runuser -u "$APP_USER" -- env "HOME=$APP_HOME" "PATH=/usr/local/bin:/usr/bin:/bin" "$@"
}

if [ -z "$DRY" ] && [ "$(id -u)" -ne 0 ]; then
  echo "Run this as root inside the WSL distro (wsl -d <distro> -u root -- ...)." >&2
  exit 1
fi

echo "== GPU (optional: the voice also runs on the processor)"
nvidia-smi --query-gpu=name,memory.total --format=csv 2>/dev/null || echo "No NVIDIA GPU visible in WSL"

echo "== Packages"
act apt-get update -qq
act apt-get install -y -qq ffmpeg libopus0 git curl ca-certificates build-essential python3-dev ninja-build util-linux

echo "== User $APP_USER (no password, no login shell)"
if id "$APP_USER" >/dev/null 2>&1; then
  echo "exists"
else
  act useradd --system --create-home --home-dir "$APP_HOME" --shell /usr/sbin/nologin "$APP_USER"
fi

echo "== Model cache (kept from an install that ran as root)"
CACHE_HOME=$APP_HOME/.cache
act install -d -m 700 -o "$APP_USER" -g "$APP_USER" "$CACHE_HOME"
for c in huggingface tontaube; do
  from=/root/.cache/$c
  to=$CACHE_HOME/$c
  if [ -L "$from" ]; then
    echo "$from is already a link"
  elif [ ! -d "$from" ]; then
    echo "no $from: nothing to carry over"
  elif [ -e "$to" ]; then
    echo "$to already exists: leaving $from alone"
  else
    echo "moving $from to $to (models are not downloaded again)"
    act mv "$from" "$to"
    act chown -R "$APP_USER:$APP_USER" "$to"
    act ln -s "$to" "$from"
  fi
done

# The uv installer: downloaded to a file, checked against UV_INSTALLER_SHA256, and run only when it matches
# (never piped from the network straight into a shell). UV_UNMANAGED_INSTALL puts uv in that folder and leaves
# shell start-up files alone.
install_uv() {
  local url="https://astral.sh/uv/$UV_VERSION/install.sh" dir file got
  echo "+ curl -LsSf -o <temporary folder>/install.sh $url"
  echo "+ check that its SHA-256 is $UV_INSTALLER_SHA256"
  echo "+ UV_UNMANAGED_INSTALL=$UV_DIR sh <temporary folder>/install.sh"
  [ -z "$DRY" ] || return 0
  dir=$(mktemp -d)
  file=$dir/install.sh
  if ! curl -LsSf -o "$file" "$url"; then
    rm -rf "$dir"
    echo "Could not download the uv installer from $url." >&2
    return 1
  fi
  got=$(sha256sum "$file" | awk '{print $1}')
  if [ "$got" != "$UV_INSTALLER_SHA256" ]; then
    rm -rf "$dir"
    echo "The uv $UV_VERSION installer from $url is not the one this script expects:" >&2
    echo "  SHA-256 $got, expected $UV_INSTALLER_SHA256." >&2
    echo "Stopped without running it. If uv published a changed installer on purpose, check it and update" >&2
    echo "UV_INSTALLER_SHA256 in bridge/tts/setup.sh (see the note at the top)." >&2
    return 1
  fi
  UV_UNMANAGED_INSTALL=$UV_DIR sh "$file"
  local rc=$?
  rm -rf "$dir"
  return $rc
}

echo "== uv $UV_VERSION"
if [ -x "$UV_BIN" ] && [ "$("$UV_BIN" --version 2>/dev/null | awk '{print $2}')" = "$UV_VERSION" ]; then
  echo "already at $UV_BIN"
else
  install_uv || exit 1
fi
# The path the bridge has always used, now pointing at the shared uv (an older real file there is left alone).
if [ ! -e /root/.local/bin/uv ] || [ -L /root/.local/bin/uv ]; then
  act mkdir -p /root/.local/bin
  act ln -sf "$UV_BIN" /root/.local/bin/uv
fi
[ -n "$DRY" ] || "$UV_BIN" --version

echo "== Server $TAG ($COMMIT) in $APP_DIR"
act mkdir -p /opt
# An install made by an earlier version of this script belongs to root: hand it to the user.
if [ -d "$APP_DIR" ] && [ "$(stat -c %U "$APP_DIR" 2>/dev/null)" != "$APP_USER" ]; then
  echo "taking over an earlier install (it belonged to $(stat -c %U "$APP_DIR"))"
  act chown -R "$APP_USER:$APP_USER" "$APP_DIR"
fi
act install -d -o "$APP_USER" -g "$APP_USER" "$APP_DIR"
if [ ! -d "$APP_DIR/.git" ]; then
  as_app git init -q "$APP_DIR"
  as_app git -C "$APP_DIR" remote add origin https://github.com/craitech/tontaube.git
  as_app git -C "$APP_DIR" fetch -q --depth 1 origin "$COMMIT"
  as_app git -C "$APP_DIR" checkout -q FETCH_HEAD
fi
if [ -z "$DRY" ]; then
  as_app git -C "$APP_DIR" log -1 --format='%H %s'
  if [ "$(as_app git -C "$APP_DIR" rev-parse HEAD | tail -n 1)" != "$COMMIT" ]; then
    echo "$APP_DIR is not at $COMMIT ($TAG): delete it to install the pinned release, or update COMMIT here." >&2
    exit 1
  fi
fi

echo "== Python environment (several GB), made by $APP_USER"
# An environment made by root points into /root, which the user cannot enter: make it again.
if [ -f "$APP_DIR/.venv/pyvenv.cfg" ] && grep -q '^home = /root' "$APP_DIR/.venv/pyvenv.cfg"; then
  echo "the existing environment was made by root: making it again"
  act rm -rf "$APP_DIR/.venv"
fi
as_app bash -c "cd '$APP_DIR' && uv sync --frozen --python 3.12"
[ -n "$DRY" ] || du -sh "$APP_DIR/.venv"
echo "== Done"
echo "The server's files belong to $APP_USER, and the bridge now starts it as that user (it notices on its next start of the voice server)."
