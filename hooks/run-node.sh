#!/bin/sh
# Runs one of the plugin's hook scripts with Node. A session can be started with a PATH that has no
# node on it (a background service started before Node was installed or added to the PATH): then
# the Node the bridge last ran with is used, as it noted in ~/.cuffcode/node-path. With neither,
# nothing runs and the session carries on as it would without the plugin (a permission prompt
# shows on the computer only).
if command -v node >/dev/null 2>&1; then exec node "$@"; fi
noted="${CUFF_STATE_DIR:-$HOME/.cuffcode}/node-path"
if [ -r "$noted" ]; then
  found=$(head -n 1 "$noted" | tr -d '\r')
  if [ -n "$found" ] && [ -x "$found" ]; then exec "$found" "$@"; fi
fi
exit 0
