# Working on Cuff Code with Claude Code

Notes for Claude Code (and for people) working in this repository. What the project is and how it is
set up: [README.md](README.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md),
[docs/BRIDGE.md](docs/BRIDGE.md), [docs/SETUP.md](docs/SETUP.md).

## Layout

- `app/`: the Wear OS watch app and tile (Kotlin, Compose for Wear OS).
- `mobile/`: the phone relay app (Kotlin).
- `bridge/`: the bridge on the computer (Node.js, no dependencies). `bridge.js` is the server,
  `start.js` / `start.ps1` start, stop and restart it, `stt/` and `tts/` are the speech servers.
- `hooks/` and `.claude-plugin/`: the `cuff-code` Claude Code plugin (permission prompts,
  questions and session start). Changing a hook, or a script a hook runs (`bridge/start.js`,
  `main-checkout.js`, `workers.js`, `tasks.js`, `moves.js`), means bumping the version in
  `.claude-plugin/plugin.json` so installed copies update; a pull request's CI fails without it.
- `docs/`: user and maintainer documentation. `docs/guide/` holds the guide's pictures, drawn by tests.
- `install.ps1`, `uninstall.ps1`, `doctor.ps1`, `scripts/`: Windows installer and checks.

## Building and testing

- Bridge: `node --test bridge/` (every `*.test.js`; they run their own bridge on a throwaway port
  and state folder, never the real one). `node --check bridge/bridge.js` is what CI runs.
- Installer scripts: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-scripts.ps1`.
- Apps: `.\gradlew.bat assembleRelease` (JDK 25 and the Android SDK; `./gradlew` elsewhere). Build
  release, not debug, for anything that goes on a device. Unit and screen tests:
  `.\gradlew.bat test`.
- A changed watch screen: redraw the guide's pictures with `.\gradlew.bat :app:recordRoborazziDebug`
  and `python docs\guide\annotate.py` ([Updating the pictures](docs/GUIDE.md#updating-the-pictures)),
  and update the guide's text to match.
- A behaviour change goes with a test that fails without it, and with the docs that describe it.

## Testing before it reaches a device

Cuff Code is released and open source: changes reach other people's watches, so test as much as
possible before anything is installed anywhere.

- **In code first.** Bridge behaviour in `node --test bridge/`, app logic in unit tests, screens in
  Robolectric/Roborazzi screen tests against the pretend bridge with made-up chats.
- **Then on an emulated watch, not the maintainer's watch.** Run the app on a Wear OS emulator (an
  Android Virtual Device with a Wear OS system image, round screen) and drive it with the developer
  tools: `adb` (install, `am start`, `input`, `screencap`, `logcat`) against the emulator. Pair it with a
  test bridge (its own port and `CUFF_STATE_DIR`), never the real one. Only install on a real watch when
  asked.
- **Layout changes: show the renders before applying them.** When a change alters how a watch or phone
  screen looks, render the new screens first (Roborazzi records, or emulator screenshots) and show them
  to the maintainer, ideally beside the current ones, and get a go-ahead before the change goes into a
  branch or pull request. Then redraw the guide's pictures as above.

## Restarting things

The bridge and Claude Code's background service are separate, and a session may be running inside
the background service. Use the scripts, not the raw commands:

| To restart | Run | Notes |
| --- | --- | --- |
| The bridge only (after a bridge change) | `node bridge/start.js --restart` | Chats keep running; the bridge finds them again. From a worktree it still starts the main checkout's bridge (which has the speech setup); `--here` starts the worktree's own. |
| Claude Code's background services, the bridge and the background sessions | `node bridge/restart-sessions.js` | After a PATH change, a plugin update whose hooks must reach running sessions, or when asked to "restart the background sessions". |

**Never run `claude daemon stop` (or `claude stop` on your own session) from inside a session.** A
background session lives inside that service: stopping it ends the session mid-command, and nothing
starts it again. `restart-sessions.js` runs on its own, apart from the session that starts it: it
notes the background sessions that are up in every login folder, stops each service, restarts the
bridge, resumes each session with its own saved options, and sends the ones that were mid-turn a
note to carry on. So if you run it from a background session, your turn is cut off a few seconds
later and you are resumed with that note: then read `~/.cuffcode/restart-sessions.log`, check
that it worked and report back. `--dry-run` lists what it would do; `--no-bridge` leaves the bridge
alone.

If `node` is not on the session's PATH (a service started before Node was installed), use the Node
the bridge noted in `~/.cuffcode/node-path`.

## Rules for changes

- **No personal data in the repository:** no names, email addresses, account or organization ids,
  tokens, host names, IP addresses or paths with a user name, in code, tests, docs, pictures or
  commit messages. Tests and guide pictures use made-up chats.
- **The bridge's state is the user's:** `~/.cuffcode` holds the access token, accounts and
  settings. Read it to diagnose; don't change it unless asked. Tests use their own state folder
  (`CUFF_STATE_DIR`).
- **Speech runs on the CPU by default.** Don't make a graphics card a requirement or the fix for
  slowness.
- **Keep latency in mind:** the watch waits on the bridge for every screen and every reply read
  aloud. A fix must not add waiting to those paths.
- Work in a branch or worktree. Merge to `main` only when asked, after the tests pass.
