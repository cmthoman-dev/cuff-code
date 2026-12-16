# The bridge

`bridge/bridge.js` is a Node server in one file (plus the small `qr.js`, `tasks.js`, `chat-lines.js`, `decisions.js`, `answers.js` and `permissions.js` beside it) with no dependencies. It runs on the computer where
Claude Code is installed and signed in, reads Claude Code's and the Claude desktop app's session
files there, and runs the `claude` CLI for what the watch sends. How it fits with the watch, the
phone and the speech servers: [ARCHITECTURE.md](ARCHITECTURE.md). Installing it:
[SETUP.md](SETUP.md).

For optional ChatGPT accounts, enable `CUFF_CODEX` and restart. See [Codex setup and profile storage](OPENAI.md#local-codex-chats-on-watch-phone-and-mcp) for the CLI path, new chat directory and access granted to paired devices and MCP readers.

## Contents

- [Starting and stopping](#starting-and-stopping)
- [Versions and updating](#versions-and-updating)
- [Setup page](#setup-page)
- [https on the home network](#https-on-the-home-network)
- [Settings](#settings)
- [The Claude CLI's saved login](#the-claude-clis-saved-login)
- [Chats as background sessions (Remote Control)](#chats-as-background-sessions-remote-control)
- [Tasks and background jobs](#tasks-and-background-jobs)
- [Speech servers](#speech-servers)
- [The cuff-code plugin and its hooks](#the-cuff-code-plugin-and-its-hooks)
  - [Permission prompts](#permission-prompts)
- [Files it keeps](#files-it-keeps)
- [What it serves](#what-it-serves)
  - [Pictures](#pictures)
  - [A coordinator's question cards](#a-coordinators-question-cards)
  - [Questions as notifications](#questions-as-notifications)
  - [Answering a session's question from the watch](#answering-a-sessions-question-from-the-watch)
  - [Recent updates](#recent-updates)

## Starting and stopping

| What | Command (PowerShell, from the repository folder) |
| --- | --- |
| Start in the background, if not running | `.\bridge\start.ps1` |
| Stop | `.\bridge\start.ps1 -Stop` |
| Restart (after `git pull`, or a settings change) | `.\bridge\start.ps1 -Restart` |
| Update to the newest release (signature checked), restarting the bridge ([below](#versions-and-updating)) | `node bridge\bridge.js --update` (check first: `--check-update`) or `.\bridge\start.ps1 -Update` |
| Back to the version before the last update | `node bridge\bridge.js --rollback` or `.\bridge\start.ps1 -Rollback` |
| Restart Claude Code's background services and sessions too ([below](#restarting-the-background-sessions)) | `node bridge\restart-sessions.js` |
| Run in the foreground, to watch its output | `node bridge\bridge.js` |
| Check the installation (reads only; OK, WARN or FAIL per check; `--fast`, `--json`) | `node bridge\start.js --doctor` or `.\doctor.ps1` |

On macOS and Linux the same three jobs are `node bridge/start.js`, `node bridge/start.js --stop` and
`node bridge/start.js --restart`.

**From a git worktree:** the speech servers' setup folders (`bridge/stt/.venv` and the text to speech
ones) are untracked, so they exist only in the main checkout. Run from a linked worktree (for example
`.claude/worktrees/<name>`), `start.ps1` and `start.js` therefore start the bridge from the main
checkout and say so in one line; otherwise dictation would answer "Speech to text is not set up".
To test a worktree's own bridge on purpose, add `-Here` (`--here` for `start.js`) or set
`CUFF_HERE=1`. The check reads the worktree's `.git` file, not git itself, and falls back to
the copy next to the script when it can't tell.

`-Stop` and `-Restart` (and `start.js --stop` and `--restart`) end only the process the bridge noted
in `bridge.pid`, and only while that process is what listens on the port. Another program on the
port, or a `bridge.pid` that is missing or names another process, is left alone with a line saying so
(stop it yourself, or change `CUFF_PORT`), and `-Restart` then does not start a second bridge.
The tray icon's Stop and Restart and the setup page's Restart run `start.ps1`, so the same holds.
`start.js` finds the process on the port with `netstat` (Windows), `lsof` or `ss`; when none of them can
tell, it leaves the listener alone too.

`start.ps1` does nothing when the bridge is already running, so it can be run as often as you
like. The `cuff-code` plugin runs it each time a Claude session starts
([SETUP.md](SETUP.md#2-start-the-bridge-with-claude)). Its output goes to
`%USERPROFILE%\.cuffcode\bridge.log`. The access token is not written there; it is in `token`.

On macOS or Linux, `node bridge/start.js` does the same as `start.ps1` (`--stop`, `--restart`; it
reads `node` from `config.json` too), and `node bridge/bridge.js` runs it in the foreground. For
starting at login, use your own login item, launchd job, systemd user service or autostart entry
that runs `node bridge/start.js`. The speech servers and the notification-area icon are
Windows-only. Pictures in chats show there too: with [ImageMagick](https://imagemagick.org)
installed (`magick` or `convert` on the PATH) the bridge makes them small as on Windows; without it,
it sends each picture as it is, up to 1 MB, and the watch makes it small ([Pictures](#pictures)).
The `cuff-code` plugin's hooks are plain `sh` and Node.js and should work
there, but neither they nor the bridge itself have been tested on macOS or Linux
([what each system needs](SETUP.md#what-each-system-needs)).

### Restarting the background sessions

`node bridge/restart-sessions.js` is for when Claude Code's background service itself needs
restarting: after a PATH change, or a plugin update that running sessions should pick up. It notes
the background sessions that are up in each login folder, stops each folder's service
(`claude daemon stop --any`), restarts the bridge (`--no-bridge` skips that), resumes each session
with its own saved options (model, permission mode, Remote Control, settings) and tells the ones
that were mid-turn to carry on. It runs detached, so a session can start it; that session is cut off
a few seconds later and resumed with the note. On Windows it reads the PATH afresh from the
registry first, so the new services get the current one. `--dry-run` only lists what it would do.
The log is `%USERPROFILE%\.cuffcode\restart-sessions.log`. A resumed session keeps Remote
Control, but not a name given with `--remote-control <name>`.

Don't run `claude daemon stop` from inside a session: it ends that session too, and nothing starts
it again.

### Chats across a restart

A restart or stop doesn't cut off chats the bridge is running. Each chat's `claude` process runs
apart from the bridge and writes its output to a file. Once the bridge is gone, the process
finishes its turn and any background work it started, writes the result to the transcript and
exits. A bridge started meanwhile follows those processes until they end. The watch shows them
as working, and they take messages again when they're done. A chat that was cut off anyway, by a
reboot or a crash, no longer reads as working, and a message picks it up where it stopped. Stop on
the watch clears one that still does.

## Versions and updating

Cuff Code has **one version**: the number in the `VERSION` file at the root of the repository. The
watch app, the phone app, the bridge, the `cuff-code` plugin (`.claude-plugin/plugin.json`) and the
release tag are all that number, and a release ships all of them together (the apps' `versionCode` is
`major*10000 + minor*100 + patch`; [Releases](SETUP.md#releases-for-maintainers) says how a version is
made). The bridge tells its own:

- in its log's first line (`Cuff Code bridge 2.1.0 listening on ...`) and on the setup page's checklist; a release
  candidate's copy says which candidate it is there (`2.1.0-rc.3`), and as `candidate` (`rc.3`) beside `version`
  below, which stays the version it is a candidate for, so the apps compare as they would with the release;
- as `version` in the answer of `GET /api/settings` (the token is needed, as for everything but
  `/api/identity`), with `channel`: `release` for a copy installed from a release bundle, `git` for a git
  checkout. The phone app reads both when it pairs the watch. When the app's version is not the
  bridge's, it says so in one line under the pairing result (nothing stops working: the two just work best
  at the same version), with advice that fits the channel: `bridge.js --update` for a release install,
  `git pull` for a checkout, and nothing at all for a checkout that is ahead of the app (main's next version,
  which has no apps yet). A bridge older than 2.1.0 reports neither, which reads as older too.

**Updating from a release.** A release has a *bridge bundle* (`bridge-bundle-vX.Y.Z.tar.gz`: the bridge,
the plugin and the installer scripts, without tests or apps), a `SHA256SUMS` file and its signature,
`SHA256SUMS.sig`. The bridge installs it itself:

```powershell
node bridge\bridge.js --update                 # the newest published release
node bridge\bridge.js --check-update          # what is installed and what is newest; changes nothing
node bridge\bridge.js --update --version 2.1.0   # one particular release, an older one too
node bridge\bridge.js --update --pre          # the newest release or pre-release (a release candidate, 2.2.0-rc.1)
# Run these from an ordinary PowerShell window. From a terminal inside a packaged app (the Claude desktop app is
# one) Windows would keep the install in that app's own folder; the update notices and stops before installing.
node bridge\bridge.js --rollback              # back to the version before the last update
```

These options make `bridge.js` run the updater (`update.js`) and exit: no server is started, no token made, nothing
in `~/.cuffcode` touched, so it never clashes with the bridge that is running, which it restarts at the end. (`node bridge/start.js --update`
and `.\bridge\start.ps1 -Update` are aliases; `-Rollback`, `-Check` and `-Version 2.1.0` are the PowerShell
spellings of the options; `node bridge/update.js` is the same thing run directly.) Other options: `--no-restart`
(switch, but restart the bridge yourself; nothing is deleted then), `--force` (do it though that version is the
current one), `--root DIR`, and `--switch-to-releases` (below).

In order, it: asks GitHub for the release (no token or account is needed: the repository is public); downloads the bundle,
`SHA256SUMS` and `SHA256SUMS.sig`; **checks the signature** (below), and stops there if it is missing or bad; checks the
bundle's SHA-256 against the now-trusted `SHA256SUMS`; unpacks the bundle into a new folder; checks that the folder says it is
the release's version; points `current` at it; and restarts the bridge with `start.js --restart`. Nothing is
changed before the checks pass, and a version already unpacked is not touched.

**The health check.** After the restart it asks the bridge's port (`CUFF_PORT`, or the one in `config.json`) for
`/api/identity` for up to 15 seconds (`CUFF_UPDATE_HEALTH_SEC`), wants the proof that the bridge knows the token, and
wants the bridge that answers to be the new version (the bridge notes which copy runs in `running.json` in its folder).
If it does not come up, the update undoes itself: `current` and `previous` go back to what they were, the version
before is restarted (and checked the same way), and the command says so and exits with 1. The new version stays
unpacked for a look.

**What is deleted, and when.** Only after a restart that the health check confirmed: then every version but the current
one, the previous one (for `--rollback`; running it again goes forward again) and the one the running bridge was started
from is deleted. So `--no-restart`, however often, never deletes the version that still runs. A folder is first renamed
to `versions/.trash-*` and then deleted: if Windows keeps a file in it locked, what is left is that `.trash-*` folder (the
next update deletes it), never half a version under its real name. `--force` over a version that is there renames the old
folder aside the same way first, and refuses the version the bridge runs now.

**Signatures.** The release workflow signs `SHA256SUMS` twice, with two different kinds of key, and the updater wants
both: an **Ed25519** key (the established standard) and an **ML-DSA-65** key (NIST's *post-quantum* signature, FIPS 204,
which a future quantum computer is not expected to break; Ed25519 is what such a computer would break). Signing with both
is called hybrid: a forger would have to break both. The private halves are held only by the repository's secret store
(`RELEASE_SIGNING_KEY`, one secret with both). The public halves are in [`bridge/release-key.pub`](../bridge/release-key.pub),
committed in the repository and shipped inside every bundle; `SHA256SUMS.sig` has one line per signature
(`<algorithm> <key id> <signature>`). The updater checks them with Node's own `crypto` against the keys in the
`release-key.pub` **of the copy that is running** (never one from the download), before it believes any hash in
`SHA256SUMS`:

- the Ed25519 signature must always verify;
- the ML-DSA signature must verify too on **Node.js 24.6.0 or later** (the first release with ML-DSA in `crypto`; Node 18
  to 22 do not have it). **The hybrid check is enforced there, and only there.** A release with no ML-DSA signature is
  refused then, and so is any update when such a Node's ML-DSA fails to start (it is never quietly dropped);
- on an older Node.js the ML-DSA signature cannot be checked, so the Ed25519 signature alone is accepted, and the updater
  prints a warning that says to upgrade Node.js for the post-quantum check. But once an install has checked an ML-DSA
  signature, it notes that (`<install folder>/pq-verified`) and from then on refuses to drop to Ed25519 alone: run the
  update with a newer Node.js (or delete that file, if you mean to);
- a signature that is present for a key this copy trusts and does not verify is always a refusal, of either kind;
- there is no switch to skip any of it. An unsigned release, one signed by other keys, or one changed after signing is refused.

`release-key.pub` may list several keys and the `.sig` several lines, so keys can be replaced without stranding anyone:
signatures by keys this copy does not know yet are ignored, and a release signed by both the old and the new keys is
accepted by a copy that knows either ([the maintainer's steps](SETUP.md#the-signing-key-once)). A copy whose
`release-key.pub` is still the placeholder (a clone from before the first keys were made) cannot verify anything and says
so: update it with `git pull`, or unpack a bundle you have [checked by hand](SETUP.md#verifying-a-download). The build
attestation is a further check by hand: it shows which commit and workflow built the files. What the signatures do not
protect against (being held back on an older signed release, a takeover of the maintainer's GitHub account):
[SECURITY.md](../SECURITY.md#updates-what-the-signatures-protect-and-what-they-do-not).

Where it keeps the versions (the *install folder*; the bridge's own folder `~/.cuffcode` with the token,
settings and logs is never touched, and neither are your chats):

```
<install folder>/versions/2.1.0/    one release, unpacked: bridge/, hooks/, .claude-plugin/, VERSION, install.ps1 ...
<install folder>/versions/2.0.2/    the one before, for --rollback
<install folder>/current            a text file: "2.1.0"
<install folder>/previous           a text file: "2.0.2"
<install folder>/stt/               the dictation setup: the speech server's .venv and its models/ (install.ps1 -Dictation)
<install folder>/start.js, start.ps1   launchers that start the version in use (a logon task points at start.ps1)
<install folder>/switched-from      git checkouts moved over with --switch-to-releases
<install folder>/pq-verified        an ML-DSA signature was checked here once: Ed25519 alone is refused from then on
```

**The dictation setup is shared by every version.** It is several GB, so `install.ps1 -Dictation` makes it once, in
`<install folder>\stt` (beside the versions, never inside one), and every version's bridge, the doctor and the installer
look for it there (`CUFF_STT_HOME` names another folder). An update keeps it, a pruned version takes nothing of it
along, and the speech server is started from the new version's `server.py` with that environment. A git checkout keeps
its own in `bridge\stt` as before.

The folder is `%LOCALAPPDATA%\cuff-code` on Windows and `$XDG_DATA_HOME/cuff-code` (default
`~/.local/share/cuff-code`) elsewhere; `CUFF_INSTALL_DIR` (in the environment, or in `config.json`, where `install.ps1`
saves the folder you chose) or `--root` names another, and an `update.js`
that runs from `<install folder>/versions/<v>/bridge` uses its own. The pointers are text files because a link
needs rights on Windows that an ordinary account may not have. `start.js` and `start.ps1` read `current`:
run from any copy that is not a git checkout (the bundle you unpacked, the plugin's copy), they start the
release in use, and say so (`--here` / `-Here` starts the copy you ran instead). So the plugin's hook, a logon
task and the setup page's Restart button all start the version you updated to.

To start from a release (the [quick start](SETUP.md#quick-start) does this): download `bridge-bundle-vX.Y.Z.tar.gz`,
`SHA256SUMS` and `SHA256SUMS.sig` from the release, [check them](SETUP.md#verifying-a-download), unpack the bundle
anywhere, and run `node bridge/bridge.js --update` from the unpacked folder (it installs the newest release into the
install folder, checked again with the keys of the copy you checked by hand; the unpacked copy can then go).

**A git checkout is developer mode.** It is updated with `git pull` and
`node bridge/start.js --restart`; `--update` run in one says so and does nothing (unless you name an install
folder with `--root` or `CUFF_INSTALL_DIR`), and `start.js` in a checkout always runs itself. From a checkout
you cannot `--rollback`; use `git`.

**Moving a checkout over to releases** (an install made from a clone, as the docs used to describe):

```powershell
node bridge\bridge.js --update --switch-to-releases     # or: .\bridge\start.ps1 -SwitchToReleases
```

It installs the newest release into the install folder (checked with the checkout's own `release-key.pub`, which needs
a `git pull` first if it is still the placeholder), notes the checkout in `switched-from` (from then on the checkout's
`start.js` and `start.ps1`, and so a plugin or logon task that runs them, start the release; `--here` / `-Here` still runs
the checkout itself), restarts the bridge on the release and runs the health check. Only if that passes does it go on:
it stops the speech server and moves the dictation setup (`bridge\stt\.venv` and `bridge\stt\models`) to
`<install folder>\stt`, and points the logon task "Cuff Code bridge", if it starts the checkout's `start.ps1`, at
`<install folder>\start.ps1`. It prints the commands that move the plugin's marketplace from the checkout to GitHub. If
the release does not come up, the switch is undone and the checkout runs as before. A folder it cannot move (a file
open, another drive) is said, with what to do; running the command again finishes the job. To go back to the checkout,
delete its line from `switched-from` (and move `stt\.venv` back if you want dictation from it).

The downloader accepts https only (plain http only for this computer's own address, which the tests use), reads the
bundle with its own small tar reader that refuses links, devices, absolute paths and `..`, and caps the sizes.
`GITHUB_TOKEN` (or `GH_TOKEN`), if set, is sent to GitHub's API only, and only to raise its rate limit; nothing needs it.
`CUFF_UPDATE_API` (default `https://api.github.com/repos/cmthoman-dev/cuff-code`) points it at another release source,
and `CUFF_RELEASE_KEY_FILE` at another key file, but only for a source on this computer's own address (the tests use both).
Dictation, the computer voice and the rest of the bridge still run on Node.js 18 or later; only the post-quantum check of an update needs 24.6.0.

What an update does not do: it does not update the plugin Claude Code has installed (the plugin follows releases on its
own channel: `claude plugin marketplace update cuff-code` then `claude plugin update cuff-code@cuff-code` fetch the
published release's, or auto-update does), the packages of the dictation or voice setup (the setup itself is kept; run
the installer of the new version with `-Dictation` / `-Tts` when a release changes their package lists), or the apps
(install the release's APKs).

## Setup page

On the bridge computer, double-click the Cuff Code icon in the notification area (Windows), or run
`node bridge/start.js --setup` (Windows: `bridge\start.ps1 -Setup`). It edits the settings below,
adds, re-signs and removes claude.ai accounts, pairs the watch and restarts the bridge.

Only a browser on that computer can use it, and only one you opened it from: each start of the
bridge makes a random key and keeps it in `~/.cuffcode/setup-key`, a file only you can read.
The tray icon and `start.js --setup` read it and open `http://localhost:8477/setup?key=...` (your
port, if you changed it). The first request with the key trades it for a cookie (`HttpOnly`,
`SameSite=Strict`, twelve hours) and the key stops working, so the link works once; every request
under `/setup` needs the cookie, the page itself and `GET /setup/pairing` too. A program that only
runs on the computer, and so can't read that file, gets a 403. Typing `localhost:8477/setup` into the
browser does not open the page; it says how to. After a restart (the Restart button too) the page
has to be opened again, as the new bridge has a new key.

**Versions** lists the version of every part: the bridge's own (and whether it is a release candidate or runs
from a git checkout), and the watch app's and the phone app's as they last said them, with when that was. An app
the bridge has not heard from since 2.2.0 reads *not heard from yet*. The watch lists the same under
**Settings → About**, and the phone app under **Versions**.

**Checks** shows, with a tick or a warning each: whether the Claude Code CLI is signed in (at least
one account), whether the Claude desktop app's data was found (a warning here is only the app being
absent: its Projects and sessions then do not show), whether the bridge is reachable from the network
or only from this computer, whether the phone and watch get https (with the first characters of the
pin), a warning when it listens on every network interface, a warning naming the address of the last
plain-http request for the phone and watch's API that was refused (a phone or watch paired before
the bridge used https, or a route of your own that sends plain http), and the Node.js version.

**Settings** lists the settings of the [table below](#settings) that are worth editing on a page,
with their defaults and a line about each (and `node` for `start.ps1`). The rest are left to
the environment or `config.json`: the token and the state folder (which have to be known before
`config.json` can be read), `CUFF_RC_PREFIX`, `CUFF_NEW_MODEL` and `_NEW_EFFORT`,
`CUFF_TTS_PORT` and `_TTS_VOICE`, `CUFF_ACCOUNTS` (accounts have their own panel),
`CUFF_PUSH_SEC`, `_FOCUS_QUIET_SEC` and `_IDLE_SEC`, `CUFF_PERMISSION_WAIT`,
`CUFF_TRAY`, `CUFF_STT_PORT` and `_STT_MODEL`. The two CPU settings, *Dictation and voice
match: CPUs* (`CUFF_STT_CPUS`) and *Read-aloud voice: CPUs (inside WSL)*
(`CUFF_TTS_CPUS`), are grids of tick boxes, one per logical CPU, numbered from 0 and made
from the CPU count detected on this computer (for the voice, the WSL VM's count). A line above them
says how many there are, e.g. "This PC has 16 logical CPUs (0-15)". Tick the CPUs to use; **All** ticks
every box and **None** clears them, and all or none ticked is saved as empty, meaning all CPUs.
Under each grid a summary says what the choice means, e.g. "Uses 8-15 (8 of 16)". The tick boxes are
real checkboxes with labels, so Tab and Space work. They are saved in the same compact list format as
before (`8-15`, `2,5,9-11`) and pre-ticked from the saved value. **Save** still checks the list on the
bridge and refuses a malformed or out-of-range one with the reason ([CPU lists](#cpu-lists)), for
example one copied into `config.json` from a bigger PC. These two are bridge settings only: the
watch's own Settings screen does not show them. Restart the bridge after saving.

**Pairing** needs no adb. **Show pairing code** draws a QR code (and a link,
`cuffcode://pair?url=...&token=...&pin=...`) holding the bridge's address, token and the pin of its
https key, which the phone app scans and passes to the watch over the Wear OS link
([Pair the watch](SETUP.md#pair-the-watch-no-adb)). The address is `https://` and this computer's
own by default; whatever address you give (a route of your own included), the code holds the pin,
as the apps check the bridge's key on every route. A plain `http://` address is refused, even this
computer's, as the apps would refuse such a code. The code is fetched from `GET /setup/pairing`
only when you press the button, is hidden again after two minutes, and, like the rest of the page,
is never served to another computer or to a program that doesn't hold the page's cookie. Under **With adb instead** the page shows the command
that starts the watch app with that same pairing link (`--es link`), which the watch parses as the
phone app does; the watch takes no address, token or pin on their own, and asks before saving,
showing the address and the start of the pin. That command has the token in it (as an adb argument, visible to programs that list processes and to any command log); the bridge never logs it, and the page only puts it on the clipboard when you press Copy command.

On Windows the bridge also puts an icon in the notification area while it runs: double-click it
for the setup page, or right-click to open the log, restart or stop the bridge. `CUFF_TRAY=0`
turns the icon off.

## https on the home network

The phone, and the watch when it goes by its own Wi-Fi, reach the bridge over https only, held to
its key whatever the route; plain http is for the computer's own tools, on the computer itself.

- **One port, both protocols** (`bridge/listen.js`). Each listener is a plain TCP server that looks at
  the first byte of a new connection: a TLS handshake starts with `0x16`, an http request with a
  letter. TLS goes to Node's https server, plain http to its http server, both with the same request
  handler and token check. The byte is put back for whichever takes the connection, so this costs no
  round trip, and `CUFF_PORT` and the firewall rule stay as they were. Limits keep connections that
  do nothing from piling up, none of which the apps come near: a new connection must send its first
  byte within 10 seconds (the apps send theirs at once), a TLS handshake must finish within 10
  seconds (Node's default is 120), a refused plain-http connection is closed 5 seconds after its
  answer however much it keeps sending, and each listener holds at most 256 connections at once
  (the watch and phone use a few: a kept connection and the held sync and push requests, which
  are not timed out once their request has started).
- **Plain http only for the computer's own tools, only from loopback.** A plain-http connection from
  anywhere but `127.0.0.1`/`::1` gets `426 Upgrade Required` with `{"error": "The bridge uses https
  now: pair the watch again ...", "https": true}`, which the watch shows, and is closed; the request
  (and the token in it) is read and dropped, never parsed or checked. On loopback, plain http is
  answered only for what the computer's own tools ask (`localTool` in `bridge.js`): the setup page
  (`/setup` and `/setup/...`, which the tray icon and `start.js --setup` open), `GET /api/identity`
  (the hook's and the doctor's "are you the bridge?") and `POST /api/permission/ask` (the plugin's
  permission hook). Everything else, the whole API the phone and watch use, gets the same 426 over
  plain http on loopback too, before the token is looked at: a tunnel or proxy on the computer
  pointed at `http://localhost:8477` does not get around https. The split is by endpoint, not by
  listener, because the tools and a route of your own both arrive on loopback; the tools stay on
  plain http so the hook (which runs in every session, with no pin to check) needs no change. The
  bridge logs a refusal (once per address every ten minutes; the list of addresses it has logged is
  pruned as it goes) and the setup page names the address. When one came from another machine (an
  app from before https, which sent its token in plain http with it), the setup page also says to
  change the token ([SETUP.md](SETUP.md#updating-to-https-on-the-home-network)).
- **A route that forwards to `localhost` looks local.** The bridge tells this computer from others by
  the address a connection comes from. A tunnel, proxy or port forward that runs on this computer
  and connects onward to `127.0.0.1:8477` (or `localhost`) makes every client that comes through it
  look like this computer. The app API still needs https and the token there, but the computer's own
  plain-http endpoints (the setup page is also held to its cookie and `Host`, the hook's question to
  the token) are then reachable from wherever the route reaches, and the refusals in the log name
  `127.0.0.1` rather than the real client. Where your route allows it, point its passthrough at the
  computer's network address (for example `192.168.1.20:8477`, with `CUFF_HOST` set to it) rather
  than at `localhost`, so the bridge sees those connections as coming from outside.
  There is no setting to serve the phone and watch in plain http (`CUFF_LAN_HTTP` is gone: the apps
  refuse plain http anyway).
- **Its own certificate** (`bridge/tls-cert.js`). Node can make keys and sign but cannot write an
  X.509 certificate, and the bridge takes no npm packages and does not ask for openssl, so the file
  writes the few DER structures a self-signed certificate needs itself, and signs it with
  `crypto.sign`: an ECDSA P-256 key (every Android version the apps support accepts it; Ed25519
  certificates are not accepted by Android's TLS stack everywhere), `O=Cuff Code, CN=Cuff Code
  bridge`, not a CA, for server authentication, valid 825 days. It is made the first time the bridge
  starts (`tls-key.pem`, `tls-cert.pem` in the state folder, `CUFF_STATE_DIR` respected). The
  certificate is made again **for the same key** when it has fewer than 30 days left, is unreadable,
  or does not match the key: checked at each start, and once a day while the bridge runs (a renewal
  then takes effect for new connections at once). Node's own `X509Certificate` reads it back in the
  tests, and so does openssl.
- **The key is never replaced by accident.** A new key is made only when there is no key file at all
  (`ENOENT`). It is written with exclusive create and read back, so two bridges starting at once
  settle on one key. A key file that is there but can't be read (`EBUSY` or `EPERM` from a virus scan
  or backup, access denied, a folder in its place) is left untouched: the bridge runs without https,
  and says why in its log and under **Checks** on the setup page, until a restart can read it. One that
  reads but holds no usable key, still after a short wait (another bridge may be writing it), is
  renamed to `tls-key.pem.bad-<time>` (never deleted) and a new key made, with a warning in the log
  and on the setup page that every phone and watch has to pair again.
- **Pinned, not trusted.** No certificate authority vouches for the certificate, and its name and
  dates do not matter: the pairing code carries the **pin**, base64url (no padding) of the SHA-256 of
  the key's SubjectPublicKeyInfo, and the apps (`BridgeTls.kt`, the same file in both) accept a server
  that shows that key and nothing else. Their trust manager compares the pin, their host-name check
  compares it again (the address is an IP that no certificate names), and a mismatch fails the
  handshake before the token is sent. Pinning the key, not the certificate, is why a renewal needs no
  new pairing. There is no other way in: no pin, or a plain http address, is refused before
  anything is opened, and a certificate a public authority signed counts for nothing without the
  pin. So a route of your own (a VPN, a tunnel, a forwarded port) must pass the bridge's https
  through untouched (TCP passthrough to port 8477); one that answers https itself fails the pin.
  `node bridge/tls-cert.js --pin <state folder>` prints the pin (what `pair.ps1` uses).
- **Latency.** The https server keeps a connection open 65 seconds between requests (Node's default
  is 5), so the requests the watch makes every few seconds while Claude works ride one connection
  with no new handshake, and TLS 1.3 session tickets let a new connection resume without the full
  handshake. The apps keep one socket factory per pin, which Android needs to reuse a connection and
  to resume a session. Measured on one computer over loopback (Node 26, OpenSSL 3.5, 300 requests
  each, `GET /api/permissions`, medians, measured while the API still answered plain http on loopback): plain http on a kept connection 0.22 ms, before and after
  the listener started looking at the first byte; https on a kept connection 0.22 ms; a new https
  connection with a resumed session 2.1 ms, with a full handshake 2.3 ms (1.7 and 2.1 ms with
  X25519 alone); a new plain http connection 0.6 ms. On Wi-Fi a new TLS 1.3 connection also adds one
  round trip, which the kept connection avoids.
- **Key exchange.** Where Node's OpenSSL has it (3.5 and later), the bridge offers the hybrid
  post-quantum group `X25519MLKEM768` first, then `X25519`, `P-256` and `P-384`; older ones get the
  same list without it. A client picks what it supports: Node 26 negotiates `X25519MLKEM768`; Android
  uses it only where its own TLS stack (Conscrypt) offers it, and otherwise `X25519`.

## Settings

Settings are environment variables, or keys of the same name in
`%USERPROFILE%\.cuffcode\config.json` (the environment wins; only keys of the form
`CUFF_NAME` in capital letters and underscores are read). Two things are looked up before
that file is read, so only the environment sets them: `CUFF_STATE_DIR` (which says where
`config.json` is) and `CUFF_HERE` (a flag of `start.ps1` and `start.js`, above). The
permission hook reads `config.json` only for `CUFF_PORT`. `start.ps1` and `start.js` also
read `node` from that file, for a Node.js that is not on the PATH. Example:

```json
{
  "CUFF_HOST": "0.0.0.0",
  "CUFF_RELAY_RENEW": "1",
  "node": "C:\\Program Files\\nodejs\\node.exe"
}
```

Restart the bridge after a change.

| Setting | Default | Purpose |
| --- | --- | --- |
| `CUFF_HOST` | `127.0.0.1` | Listen address. `0.0.0.0` lets your home network reach it, on every interface: the setup page warns about that. The network gets https only ([https on the home network](#https-on-the-home-network)); plain http is served on loopback. Prefer this computer's one home-network address ([SETUP.md](SETUP.md#1-settings-for-your-home-network)): with one specific address the bridge also listens on `127.0.0.1` (the same handler and token check), which the setup page, permission hook, tray icon and `start.js` use; `0.0.0.0` and `127.0.0.1` behave as they always did. The setup page is only served to a request that arrived on the loopback address. |
| `CUFF_PORT` | `8477` | Listen port, for https and plain http alike. |
| `CUFF_TOKEN` | generated | Overrides the access token. At least 16 characters: a shorter one stops the bridge from starting, with a message saying so. The permission hook reads the token from `token` in the state folder, not from this variable, so keep that file in step with it if you set this. |
| `CUFF_CLAUDE_BIN` | `claude` | The Claude Code CLI to run. |
| `CUFF_MODEL` | Claude Code's default | Model for bridge-run sessions that have no choice of their own. Chats started from the watch always have one. |
| `CUFF_PERMISSION_MODE` | Claude Code's default | e.g. `acceptEdits`. Tools that need approval are refused unless you allow them here or in your Claude Code settings, or a prompt a session raises is answered on the watch (see [Permission prompts](#permission-prompts)). |
| `CUFF_TIMEOUT_MS` | `900000` | Longest a turn of a bridge-run chat may go without output (a long job that keeps reporting back runs on). |
| `CUFF_KEEP_OPEN_MIN` / `CUFF_KEEP_OPEN_MAX` | `10` / `3` | How long (in minutes) a chat's CLI process stays open without a message, and how many stay open at once. One with background work still running stays open until that work reports back. |
| `CUFF_RC` | `1` | Run chats as Claude Code background sessions with Remote Control (see below). `0`: one headless process per chat, as before. |
| `CUFF_RC_IDLE_HOURS` / `CUFF_RC_PREFIX` | `24` / `Watch: ` | Hours after which an idle background session is stopped (0: never); the prefix of the name a session has in the apps when it starts. |
| `CUFF_STATE_DIR` | `~/.cuffcode` | Where the bridge keeps all its files. Another folder lets a second bridge (on another port) be tried without sharing state. Environment only: it says where `config.json` is, so it cannot be a key in it. |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Not a bridge setting but Claude Code's own: the folder of the login the bridge treats as this computer's own (its `projects` and `.credentials.json`; the bridge, `restart-sessions.js` and the chats it starts follow it). Extra accounts get their own value of it. |
| `CUFF_CLAUDE_CONFIG_DIR` | none | The same folder, as a bridge setting: it can be in `config.json` (the installer saves it there when it is not `~/.claude`), and wins over `CLAUDE_CONFIG_DIR`. |
| `CUFF_NEW_MODEL` / `CUFF_NEW_EFFORT` | `claude-opus-5-5` / `medium` | What a new Claude Code chat from the watch starts on. |
| `CUFF_RELAY_RENEW` / `CUFF_RELAY_RENEW_AT` | off / `500000` | `1` lets the bridge ask a project's coordinator for a fresh Watch relay thread when the old one's context reaches that many tokens. |
| `CUFF_TTS_DISTRO` / `CUFF_TTS_PORT` | `tontaube` / `8478` | The WSL distro holding the speech server, and its port. |
| `CUFF_TTS_IDLE_MIN` | `10` | Minutes without speech before the speech server is stopped. Flash or Natural (CPU), when picked on the watch, is not stopped: it runs on the CPU. |
| `CUFF_TTS_LOAD_SEC` | `150` | Seconds the natural (GPU) voice may take to load before the Flash voice is started on the CPU instead. Later starts go straight to Flash for half an hour. |
| `CUFF_TTS_BUFFER_SEC` | `4.8` | Seconds of speech the Natural voice (graphics card) makes before sending any: 0.4 to 6.0 in steps of 0.4. More gives fewer pauses mid-reading and a later start. |
| `CUFF_TTS_CPU_BUFFER_SEC` | `6.0` | The same for Natural (CPU), which is only about as fast as speech. |
| `CUFF_TTS_WATCH_LEAD_SEC` | `1.5` | Seconds of sound the watch waits for before playing, and again after running dry: 0.2 to 3.5. |
| `CUFF_TTS_BITRATE` | `64k` | Opus bitrate of the computer's voice: `32k`, `64k`, `96k` or `128k`. |
| `CUFF_TTS_VOICE` | the server's default | The voice used until one is picked on the watch (a path under the server's `voices/` folder). |
| `CUFF_ACCOUNTS` | none | Extra login folders to use as claude.ai accounts, separated by `;`, besides the folders under `~/.cuffcode/accounts` ([SETUP.md](SETUP.md#9-optional-a-second-claudeai-account)). |
| `CUFF_PUSH_SEC` | `60` | How often the bridge looks for new replies to push (at least 15). |
| `CUFF_FOCUS_QUIET_SEC` / `CUFF_IDLE_SEC` | `30` / `120` | When pushing is held back because you are at the computer: see `GET /api/push` [below](#what-it-serves). |
| `CUFF_PERMISSION_WAIT` | `28800` | Seconds the permission hook waits for an answer. Read by the hook from the environment, not from `config.json` ([Permission prompts](#permission-prompts)). More than 28800 gains nothing: the plugin tells Claude Code to end the hook at 28900 seconds. |
| `CUFF_TRAY` | on | `0` turns off the notification-area icon (Windows). |
| `CUFF_PICTURE_TOOL` | Windows, else ImageMagick | `raw` sends pictures as they are, for the watch to make small ([Pictures](#pictures)); the tests use it. |
| `CUFF_STT_PORT` | `8791` | Port of the dictation speech server (localhost only). It answers only the bridge: every connection must carry proof of a key the bridge makes each time it starts the server (`stt-secret`), so another program on the computer can neither send it audio nor replace your voiceprint. The bridge ends a server on this port only if it proves it knows the key, or its process runs `bridge/stt/server.py`; any other program there is left alone and dictation says so. |
| `CUFF_STT_LOG_TEXT` | off | `1` writes what was said (each pass's words and context) to `stt.log`, to look into a bad transcript. Off, the log keeps lengths, times, word counts and voice-match scores only. Words already in an older `stt.log` stay there until you delete the file. |
| `CUFF_STT_CPUS` | all | Logical CPUs the dictation and voice-match server may use, to keep it off cores busy with builds: numbers and ranges, e.g. `8-15` or `2,5,9-11`. Empty: all. [CPU lists](#cpu-lists). |
| `CUFF_TTS_CPUS` | all | The same for the read-aloud voice's server in WSL, numbered as WSL numbers its CPUs. It limits which and how many of the VM's vCPUs the server uses, not which cores of the PC they run on. [CPU lists](#cpu-lists). |
| `CUFF_STT_DEVICE` | automatic | Where dictation runs. Unset: an NVIDIA graphics card when there is a working one (it needs the optional GPU packages), otherwise the processor. A card shared with a game or an editor makes a pass that takes a tenth of a second take many seconds while that program is busy, so a pass that is not back from the card in 2.5 seconds is read on the processor instead, and dictation stays on the processor (a second or two a pass, whatever the card is doing) until short test passes show the card is free again; `stt.log` says when it moves. `cpu`: the processor only. `cuda`: the card only, never the processor while the card works. |
| `CUFF_STT_MODEL` | `distil-small.en` | The Whisper model dictation uses on the graphics card (any faster-whisper model name, e.g. `large-v3-turbo`: better, slower, more memory, a 1.6 GB download; see [MODELS.md](MODELS.md#optional-speech-to-text-whisper-large-v3-turbo)), and on the processor when `CUFF_STT_DEVICE` is `cpu`. The processor that stands in for a busy or missing card always uses `distil-small.en`. |
| `CUFF_VOICE_MATCH` | `0.45` | Read by the dictation server: how close a half second must sound to your voiceprint to count as you, when the bridge does not say. The watch's Voice match strictness (Strict 0.55, Normal 0.45, Loose 0.38, Very loose 0.30) is what is normally used; leave this alone. |
| `CUFF_VOICEPRINT` | `voiceprint.npy` in the state folder | Read by the dictation server: the voiceprint file to compare with. Only for trying a server by hand. |
| `HF_HOME`, `HF_HUB_CACHE` | `~/.cache/huggingface` | Hugging Face's own variables: where the downloaded dictation models are kept. The doctor looks there when they are set. |
| `CUFF_DESKTOP_DIR` | the Claude desktop app's data folder | Where to read desktop session titles and links. Found each time the bridge starts: `%APPDATA%\Claude`, a Windows package's own folder (`%LOCALAPPDATA%\Packages\Claude_...\LocalCache\Roaming\Claude`) or `%LOCALAPPDATA%\Claude-3p`, whichever has Claude Code sessions and was used last; `~/Library/Application Support/Claude`; `~/.config/Claude`. |
| `CUFF_INSTALL_DIR`, `CUFF_STT_HOME` | `%LOCALAPPDATA%\cuff-code`, and `stt` in it | Where releases are installed, and the dictation setup ([Versions and updating](#versions-and-updating)). The installer saves them when you choose other folders. Changing one does not move anything. |
| `CUFF_LOG` | off | `1` prints each request the bridge receives. |

## The Claude CLI's saved login

The Claude CLI keeps your sign-in in a `.credentials.json` file in its configuration folder (the
bridge reads `~/.claude`'s, and each extra account's own folder). The bridge reads the **access
token** from it, on this computer only, and uses it for three things, each a read request to
`api.anthropic.com` that costs no model turn:

| For | Request | Function in `bridge/bridge.js` |
| --- | --- | --- |
| The account's profile: which account a login belongs to | `GET /api/oauth/profile` | `loginWho` |
| The usage figures (the week, the five-hour window, the Fable-only week) | `GET /api/oauth/usage` | `usageFromAccount` |
| A project coordinator's chat and question cards | `GET /v1/code/channels/<project>` and `.../sessions/<id>/events` | `cloudGet`, called by `directLook` |

These are **not documented public APIs** and Anthropic may change them or stop them working. When
one fails the bridge carries on: the rings and the account name are missing or stale, and a
project's chat is read through a relay thread instead.

Everything else, including every ordinary chat, goes through the `claude` CLI itself. The token is
sent to `api.anthropic.com` only (the host is fixed in those three calls), is not logged and is not
stored by the bridge; the only trace of it is a one-way scrypt hash in `logins.json` ([Files it
keeps](#files-it-keeps)). The login file is only read, never written. Each person signs the CLI in
with their own account, and the bridge uses that account's own token for that account. See
[PRIVACY.md](PRIVACY.md#the-claude-clis-saved-login) for what leaves your computer, and read
Anthropic's terms yourself: [Commercial Terms](https://www.anthropic.com/legal/commercial-terms),
[Consumer Terms](https://www.anthropic.com/legal/consumer-terms), [Usage
Policy](https://www.anthropic.com/legal/aup).

## Chats as background sessions (Remote Control)

By default each chat the bridge runs is a **background session** of Claude Code's own service
(`claude --bg --remote-control`), not a headless process of the bridge's. It is an ordinary
interactive session that runs with no window, and with Remote Control on it also shows in the
Claude mobile app, the desktop app and claude.ai/code, where you can read it and answer it. The
conversation is the same transcript the watch reads. Needs Claude Code 2.1.332 or later.

- **New chats** start as `claude --bg --remote-control "Watch: <first words>" …` with the same
  system prompt, worker-limit hook, model and effort as before; the first message goes in with the
  start. The service picks the session id.
- **Existing chats** the bridge ran before turn into one on their next message
  (`claude --bg --resume <id> …`): same id, same history. If the old headless process is idle it is
  ended first; if it is at work, or the chat is open in a terminal or the app, the message is
  refused ("still working" / "open in a terminal or an app") until it is free.
- **Every account:** each login folder has its own background service (`claude --bg` keeps one per
  `CLAUDE_CONFIG_DIR`), so a chat runs in its account's own folder under `~/.cuffcode/accounts`
  and shows in that account's apps, whatever the desktop app is signed in to. `~/.claude` runs them
  only for an account with no folder of its own. A login won't start a background chat in a folder
  it hasn't trusted: a folder `~/.claude` trusts, or one inside it (such as a worktree under
  `.claude/worktrees`, which Claude Code trusts through its parent), is noted as trusted in the
  account folder too.
- **The app's chats on another account:** the Claude app runs one account's chats at a time. A message to a
  chat of another account the bridge is signed in to makes the bridge run it here, on that account, with the
  model and effort it had in the app (`lent.json`). Desktop-only tools are not there, and permission prompts
  come to the watch. Once the app is on that account again, the bridge ends its own session of the chat when
  Claude is idle in it (it looks every 15 s), and messages go to the app again. A chat whose Remote Control the
  app has closed is run the same way until you open it in the app (a copy the app keeps open but idle doesn't
  block it; one at work does). While the bridge runs a chat, don't write to
  it in the app too: wait for Claude to finish. A project's threads stay with the app.
- **A chat open on this computer** (the app or a terminal) with Remote Control on takes the message through
  it, at work or not, and the bridge ends its own idle session of it. One without Remote Control that is in a
  terminal, or at work, is refused: two processes would split the conversation.
- **Not these:** quick chats, and any chat
  that opted out (`POST /api/model` with `rc: false`, which also stops its background session).
  They run the older way. `CUFF_RC=0` turns the whole thing off; chats then run the older
  way, after their background sessions are stopped.
- **Worktrees:** a background session edits only inside a worktree, so Claude Code moves its
  transcript to `<folder>--claude-worktrees-<name>/` while it is there. The cuff-code plugin
  (1.3.0 or later) notes each move: its hook on `EnterWorktree` and `ExitWorktree`
  (`bridge/moves.js`) records, per session, the worktree it works in and where its transcript lives
  in `moves.json`. The bridge looks there first, so any session in a worktree (a chat, or one from
  the Claude app or a terminal) stays listed once, under its original folder, with its normal title
  and state. Without the plugin, or for a move it did not see, the bridge falls back to scanning the
  worktree folders, which finds only the chats it runs; other sessions in worktree folders
  (helpers' isolation worktrees) stay hidden. When a chat is stopped while in a worktree and
  starts again (a model or effort change, or waking after the idle reaper), `claude --resume` runs in
  that worktree's folder, so it resumes with its history instead of starting a copy.
- **Started from a session:** a bridge started from inside a Claude session (`start.ps1` run by
  Claude, or the plugin's SessionStart hook) would inherit that session's identity
  (`CLAUDE_CODE_SESSION_ID` and the like), and `claude attach` then refuses to type into that
  session ("can't be opened from one of its own commands"). The bridge drops those variables when
  it starts, so it can be started or restarted from anywhere, including from a watch chat.
- **Sending:** `claude attach <id>` is run with its input piped, which is a window onto the
  session's terminal. The text is pasted and Enter pressed, so it arrives as the user's own
  message (not as a message from another session, which is what `claude -p --cloud` is). While a
  turn runs, it is queued, and Claude reads it between steps. Control characters are dropped;
  a message starting with `/`, `!` or `#` gets a space in front so it can't run a command.
- **Working or not:** what `claude agents --json` reports (`busy` / `idle`), looked at every
  1.2 s during a turn and every 15 s otherwise (every minute when the watch and phone have not
  asked for anything in two minutes). A session not in a turn whose transcript grows and now has
  a turn open (a hand-back, a notice) is looked at at once, so a short turn is followed too; the
  transcript is read only when its size changes. Turns started elsewhere (the phone, a helper
  agent's hand-back, a finished background task's notice) show as working too. The service also
  says `busy` while a helper agent the chat started in the background is open as a task: from its
  start until it ends, and longer for a helper that hands in its report and stops with background
  work of its own still going (a Monitor it started and left; the notice says the agent "is
  waiting on its own background work"). That is the helper at work, not the chat: the turn that
  started it has answered, and the session waits for your next message. Taken at its word, the
  chat read as working until every helper was done, so its reply was not read aloud and what you
  sent meanwhile was logged as "queued mid-turn". So `busy` is checked against the transcript. It
  is taken as stale, and the chat as idle, when the last turn is closed, no message was just sent
  (15 s for it to show up), and either Claude Code has written an entry that ends a turn or
  nothing has been said for 45 seconds. The entries that end a turn: `system` / `turn_duration`,
  which the command line's sessions write after a reply that ends the turn; and, since nothing
  follows those, a stop (`[Request interrupted …]`) and an error from the API (an assistant entry
  with `isApiErrorMessage`, or of the model `<synthetic>`). With one of them after the last
  message the turn is over at once, so the reply is read aloud as soon as it is written, whatever
  the helpers are doing. Entries are written as they finish, not in time order: a notice taken
  from the queue while a reply is being written has its `dequeue` entry before that reply and its
  `turn_duration`, and its own user entry (the next turn) after them. So a `dequeue` that no user
  entry or queued command has used up yet keeps the turn going. An open turn or a message just
  said keeps it working. A turn Claude Code starts by itself (a notice or a relayed note marked
  `turnOrigin`, or a hand-back) is open from its entry until it ends, in a transcript that has
  `turn_duration` entries; Claude's first reply can take a while to be written, and until it is,
  nothing else says the turn is on. A transcript that has never had one (an older Claude Code) is
  judged as before: over once answered and quiet for 45 seconds. A notice that starts no turn
  counts for nothing, not even as something said: one Claude Code only records
  (`queueTranscriptOnly`), and a helper's "waiting on its own background work" notice
  (`resultEndsInWaitingNote`) that was not given a turn. The next turn (your message, a
  hand-back, a notice) starts it again, and its reply is read aloud the same way. The helpers
  themselves show as working under Helpers and in the chat's background jobs.
  Replies are read from the transcript, as for every chat, so `/api/wait` and `/api/push` work as
  before.
- **Hand-backs and task notices:** a helper agent's final report (a "peer" user entry marked
  `handback`, with the "[Subagent hand-back]" frame) and a finished background task's
  `<task-notification>` start a turn of Claude's own, with no message from you. The watch shows
  Claude's reply to it, and pushes it, like any other reply. The entry itself is hidden, in
  whatever shape Claude Code recorded it (the helper's own chat under Helpers has its report). A
  hand-back counts as the start of a turn for working or not. A notice counts in a background
  session's transcript that has `turn_duration` entries and when Claude Code marked it as starting
  a turn (`turnOrigin`); otherwise it does not, because an older Claude Code also wrote it after
  the turn that handled it.
- **Stop:** Esc pressed in the same terminal, which interrupts the turn as in a terminal; the
  session and its conversation stay. (`claude stop` would end the whole session.)
- **Model and effort:** set when the session starts. A change from the watch stops the session
  when it is idle and starts it again with the new flags (same id, same Remote Control session).
  While it is working, which includes a helper agent it started still running (a restart would
  cut the helper off), the change waits: the session goes on with the options it was started
  with (`rc.json` keeps those), messages go into it as they are, and once the service says it is
  idle the bridge starts it over with the new ones. Until then the watch's Model screen says the
  change takes effect once Claude and its helpers are done. Typing `/model` or `/effort` into the
  session is not used: they also overwrite your default model and effort in `~/.claude/settings.json`.
- **Bridge restart:** the sessions belong to Claude's background service, so they keep running.
  The new bridge reads them from `claude agents --json`, picks up the ones working, and never
  starts a second copy: a chat whose session is up is sent to, one that was stopped is started
  over (its stopped listing is removed first, because `claude --bg --resume` with flags on a
  listed session would start a copy under a new id). `rc.json` remembers which chats these are.
- **Idle sessions** are stopped after `CUFF_RC_IDLE_HOURS` (24) so they don't pile up; the
  next message starts them again. A stopped one shows as offline in the apps until then.

Limits: the title in the apps is Claude Code's own automatic one, not the watch's chat name; the
`Watch:` prefix only names the Remote Control session when it starts. Messages from the phone app
are answered by the session as the user's, and show on the watch the same way.

## Tasks and background jobs

The chat's second page on the watch ([Tasks and background jobs](GUIDE.md#tasks-and-background-jobs))
is read from the session's transcript by `bridge/tasks.js`, so it needs no tracking of its own and
works for any session whose transcript the bridge can find, whoever runs it. `GET /api/tasks` reads
the transcript through to its end the first time and then only what was added since (kept per
transcript in memory), so asking every few seconds while a chat works is cheap. A transcript over
256 MB is read from its last 256 MB.

**The task list.** Claude Code records it through tool calls, and the newest call of any of these
decides which list is current:

| Tool | What it is |
| --- | --- |
| `TodoWrite` | The whole list each time (`content`, `status`: `pending`, `in_progress`, `completed`). |
| `TaskCreate`, `TaskUpdate` | Incremental. A task's id comes back in the result of `TaskCreate` ("Task #3 ..."); `TaskUpdate` changes `status` (`deleted` removes it), `subject`, `owner` and `addBlockedBy`/`addBlocks`. A task with an unfinished task in its `blockedBy` shows as blocked. |
| `mcp__ccd_turn__update_plan` | The Claude desktop app's plan: the list in `items`, then calls that tick steps off (`advance`, `done`, `start`); wrapping up checks it all off. The chat's own task cards use the same calls. |
| `mcp__hearthbot__update_progress_checklist` | What a thread of a Claude Project keeps (the list the Claude phone app shows for it). The whole list each time, as text: a title line, a blank line, then one line per step starting with `✓` (done), `✱` (in progress) or `○` (waiting). `workers` (`[{step, names}]`, steps counted from 1) names who is on a step, which the page shows as its owner. A call with no steps in it leaves the list as it was. These threads use none of the tools above, and keep nothing on disk: the transcript is all there is. |

The page lists in-progress tasks first, then waiting, then done.

**Background jobs.** A `Bash`, `PowerShell`, `Agent` or `Task` call becomes a job when it ran in the
background: it asked to (`run_in_background`), or its result names a background task (a command
the harness moved to the background, an agent launched asynchronously). It ends when the harness's
`<task-notification>` for it arrives (`completed` is *done*; `failed`; `killed` is *stopped*), when
an agent's hand-back arrives, or when a `TaskStop` for it succeeds; an agent that is sent a
message (`SendMessage`) after that is running again, until it reports again. The same reading
tells the [helper limit](#the-cuff-code-plugin-and-its-hooks) which helpers are still at work. A job with no report 12 hours
after it started shows as *lost*: its session was most likely cut off. Each job has its
description (or the first line of its command), its kind, when it started and, from that, how long
it has run or ran.

**A helper agent's job** also carries what the watch needs to open the helper and say what it ran
on (a command's job has none of these, whatever its call said):

- `agent`: the helper's agent id, from the result of its `Agent` call (`agentId`). It names the
  helper's own transcript, `<session>/subagents/agent-<id>.jsonl` beside the chat's, which the
  watch opens read-only through `GET /api/messages?project=…&session=…&agent=<id>`, the same view
  the Helpers list opens.
- `model` and `effort`: what the helper ran on, worked out by the bridge (`bridge.js`, `helperModel`).
  The helper's own transcript comes first: the model of its first reply and the `effort` recorded
  with its replies (the transcript is read from its start, once, and kept). Where the transcript
  has no model yet, the `model` in the helper's `.meta.json`; and where there is still none, what
  the `Agent` call asked for (its `model`, such as `opus`, and `effort` inputs, as the call gave
  them). A full model id shows as its name ("Opus 5.5"), an alias with a capital ("Opus"). What is
  not known is left out of the job, not sent empty. The watch shows them as "Opus 5.5 · high".

The helper's chat on `GET /api/messages?…&agent=<id>` carries the same words as `model`
(`"Opus 5.5 · high"`, empty when not known), which the watch shows at the top of that chat.

## Speech servers

The bridge runs two, both only on localhost: dictation (`bridge/stt/server.py`, port 8791),
started when Dictation is set to Computer on the watch (or by the next dictation, if it was stopped since) and kept running; and the computer voice (Tontaube in WSL, port
8478), started when conversation mode needs it and, when it runs the graphics-card model, stopped when
idle. No graphics card is needed: Flash and Natural (CPU) run on the processor. What each model does and how the
audio travels: [ARCHITECTURE.md](ARCHITECTURE.md). Setting them up:
[SETUP.md](SETUP.md#6-optional-dictation-on-your-computer) steps 6 and 7.

**Who the computer voice runs as.** `bridge/tts/setup.sh` makes an unprivileged `tontaube` user in the
distro and the server runs as it. The first time the bridge starts the voice server after it itself
started, it asks the distro (one quick command, not while speech is being made) whether that user, the
shared `/usr/local/bin/uv` and an install it owns are there; if so it starts the server as that user
(the user has no login shell, so the bridge enters the distro as root and `runuser -u tontaube` steps
down to it). A distro set up by an older version has none of that, so the server is started as root,
as before, and the log says once: re-run `bridge/tts/setup.sh` (`install.ps1 -Tts`). Re-running moves the
downloaded models from root's cache to the user's (a rename, with a link left behind), so they are not
downloaded again. If the distro cannot be asked, that start is as root and the next one asks again.

**Which model versions the computer voice downloads.** The bridge starts the voice server with
`TTS_BACKEND=lite` and, for each model it downloads, the repository and the exact commit from
`bridge/tts/models.json` (`TTS_MODEL_REPO_ID`/`TTS_MODEL_REVISION`, `VERBALIZATION_MODEL_REPO_ID`/
`VERBALIZATION_MODEL_REVISION`), read once when the bridge starts. Without that file it starts the server
as before, at the server's default versions (tags), and the log says so. Models already downloaded at the
same version are used as they are: a tag and its commit share one folder in the cache. The *Flash* model is
the exception: the server fetches it at a tag written in its code ([MODELS.md](MODELS.md#computer-voice-tontaube)).

**Dictation's environment.** The bridge starts the dictation server with the telemetry switches of
ONNX Runtime and Hugging Face Hub turned off, unless you set them yourself
([PRIVACY.md](PRIVACY.md#what-leaves-your-computer-and-your-phone)).

**Who calls `/api/transcribe`.** Either the phone app (relaying the watch's audio from its Data Layer
channel) or, when the watch is on Wi-Fi and reaches the bridge itself, the watch directly
([ARCHITECTURE.md](ARCHITECTURE.md#dictation)). The request is the same from both: a chunked
`POST /api/transcribe?pause=<seconds>` with `Authorization: Bearer <token>`, the body 16 kHz 16-bit
mono PCM streamed as it is recorded; the reply is `200` with lines of JSON streamed back as the audio
is read (the lines below, ending in `{"text"}` or `{"error"}`). The upload says what it is with
`&sample=1` (a voice sample for Voice match: it is only ever saved as the voiceprint, and answered
`{"text": "saved", "seconds": n}` or `{"error"}`, never with words) or `&sample=0` (a message: never taken for a
sample). The watch sets it on every upload, and the phone app passes it on. An upload without it (an older watch
or phone app) is a sample only within two minutes of `POST /api/voicematch {"record": true}`, as before; the watch
still sends that before each sample, for an older bridge, which ignores `sample` and goes by it alone. A sample that
is not saved is written to the bridge's log as `ERROR voice match: the voice sample was not saved: <reason>`. The watch first asks
`GET /api/transcribe/ready` (same token) to see the speech server is up. Voice match and everything
else happen in the bridge's speech server, so the verdicts are the same on both routes. A watch off
the bridge's network can't use the direct route and goes through the phone as before. Nothing about
this needs a bridge change or restart.

**How far dictation has read.** The speech server's lines to the watch (`POST /api/transcribe`, passed
through unchanged by the bridge and the phone, or straight to the watch) say how much of the audio they cover, in ms from the
start of the message, so the watch can tell when the text has caught up with what it has sent (a busy
computer reads seconds late; the watch starts its send-after-a-pause count only once it has caught up).
Each partial also carries `"settling"`: true while the words of the part being spoken aren't final or a
finished part's careful re-read is still to come. The watch starts no countdown until it is false.
Every `{"partial": "...", "parts": [...]}` carries `"at"`: the audio the last read covered (also sent now
and then while there is no speech, and once at the start as `"at": 0`). With Voice match on, each
`{"voice": true/false}` carries `"at"` too: where that block of audio ends. An older speech server sends
neither, and the watch then doesn't wait. This needs a bridge restart (`node bridge/start.js --restart`,
which also replaces a speech server older than `server.py`); the watch app needs the matching update.

**Voice match and short openings.** Voice match compares each half second (a block) with your
voiceprint, one block late. A short word on its own ("Okay") carries too little voice to score well,
even when it is you. A loud block that scores under the bar but within 0.15 of it (on its own and in
its context) is therefore held back, together with the blocks decided after it, until the next 1.5 s
are known. If a *confident* block comes in that time (a full match at least 0.1 over the bar), the
near miss, the speech between and that block are scored once more as one stretch (at most 3 s of
speech), and the near miss is kept only if the stretch passes the bar, like any other speech; if it
fails, the same is tried from each later near miss on. Nothing is ever kept that is not close to the
bar by itself *and* passes combined; a block with no confident block after it, or one that scored
further under the bar, or with speech that scored far too low in between, stays silenced exactly as before.
Blocks that clearly pass or clearly fail are not held, so ordinary speech is not delayed; only a near
miss waits, for at most 1.5 s. The held audio is not read until it is decided, so the live text, the
careful re-read and the order of the words all see the rescued block in its place. The `{"voice": true,
"at": ms}` answers still come in block order with rising `at`: a rescued block's "yes" is just
late, immediately before the confident block's, so the watch's quiet counting is unchanged (it
takes the highest `at`, and counts the quiet from the last "yes" it hears). `stt.log` shows
`voice match kept N block(s) with the speech after them` when it happens.

### CPU lists

`CUFF_STT_CPUS` and `CUFF_TTS_CPUS` take a list of logical CPU numbers: single
numbers and ranges separated by commas (`8-15`, `8,10,12-15`, `2,5,9-11`), counted from 0. Empty,
the default, means all CPUs. The CPU count is detected when the bridge (or the speech server) starts,
never assumed, so a list that suits a 16-CPU PC is not taken for granted on another.

- **On the setup page** Save checks the list on the bridge as well (the grid itself only makes good ones): a malformed list (`8-`, `abc`, `12-8`) or one naming a CPU the computer
  doesn't have (`0-15` on 8 CPUs) is refused with a message, and nothing is saved. A value already in
  `config.json` that is left unchanged can still be saved with the other settings.
- **At start-up** a list that doesn't fit never stops anything: CPUs that don't exist are dropped,
  one warning line goes to the bridge log, and a list with no valid CPU, or one that isn't a list at
  all, means all CPUs. This covers a `config.json` copied from a bigger PC or hardware that changed.
- **Dictation and voice match** (`CUFF_STT_CPUS`): the speech server (`stt/server.py`) pins
  itself to the CPUs (Windows affinity mask). The bridge hands it the list as it fits this PC. A
  speech server left running by an earlier bridge is ended and started again when the list changed.
- **Read-aloud voice** (`CUFF_TTS_CPUS`): the voice runs inside WSL, and Windows doesn't allow
  pinning the WSL VM itself (its process is protected). So the bridge starts the server in the
  distro under `taskset -c <list>`, and caps `OMP_NUM_THREADS`, `MKL_NUM_THREADS`,
  `OPENBLAS_NUM_THREADS` and `NUMEXPR_NUM_THREADS` to the number of CPUs in the list, so it doesn't
  run more threads than CPUs. If `taskset` refuses the list, the server starts unpinned (with the
  thread caps). The list is checked against the VM's vCPU count, which can't be asked before WSL runs:
  it is `processors=` in the `[wsl2]` section of `%USERPROFILE%\.wslconfig` when that is set, else this
  PC's count (WSL's default). **Honestly:** this limits which and how many vCPUs the server uses
  *inside* WSL; the numbers are the VM's vCPUs, and Windows still decides which cores of the PC those
  run on, so `8-15` here does not mean cores 8-15 of the PC. It applies to all three voice models
  (it matters most for the two on the CPU). Thread counts the server sets itself, beyond those
  variables, are not controlled.
- **Applying a change:** the settings are read when the bridge starts, so restart it. A voice server
  left running by the earlier bridge is then stopped and started again with the new list the next
  time the voice is switched on (the bridge remembers the list it started it with in `tts-cpus`).
  Without a bridge restart, the voice server can only be restarted by switching the voice off and on
  or changing the model on the watch, and that restarts it with the list the bridge already has.

The computer voice has three models, picked on the watch ([Computer voice](GUIDE.md#computer-voice)):
*Natural* on the graphics card, *Natural (CPU)* on the processor, and *Flash*. How much speech
each makes before it sends any, how much sound the watch waits for before it plays, the load
timeout and the idle time are settings (`CUFF_TTS_*`, [above](#settings), also on the setup
page).

## The cuff-code plugin and its hooks

The repository is also a Claude Code plugin, `cuff-code` (used on Windows, untested elsewhere;
installed as in [SETUP.md](SETUP.md#2-start-the-bridge-with-claude)). It adds hooks to every Claude session on the
computer, in the Claude app and in terminals as well as the bridge's own chats:

| Hook | Script | What it does |
| --- | --- | --- |
| `SessionStart` | `bridge/start.js` | Starts the bridge if it is not running. |
| `PermissionRequest` | `hooks/permission-request.js` | Sends a permission prompt to the watch ([below](#permission-prompts)), and carries the watch's answer to a question dialog back to the session ([below](#answering-a-sessions-question-from-the-watch)). |
| `PreToolUse` (`Agent`, `Task`) and `SubagentStop` | `bridge/workers.js` | Holds background helpers to the limits set on the watch: refuses one too many at once in a chat (counted from the chat's transcript: helpers started and not yet handed back, reported or stopped; the hooks' own tally is only for a worker allowed a moment ago and for when the transcript can't be read; it holds each call once, by its tool_use id, so where this hook and the bridge's both run for a call, the call is not counted twice, and a call the transcript shows refused is not counted), and lowers a helper's model and effort to the ceiling unless you asked Claude for a stronger one. Claude Project threads are skipped. The bridge adds the same hook itself to the chats it runs. |
| `PostToolUse` (`EnterWorktree`, `ExitWorktree`) | `bridge/moves.js` | Records where a session's transcript lives while it works in a git worktree (`moves.json`), so the chat stays listed ([Worktrees](#chats-as-background-sessions-remote-control)). |

A hook that fails prints nothing and the session carries on as if it were not there. Each hook is
`sh hooks/run-node.sh <script>`: it runs the script with the `node` on the session's PATH, and when
there is none (a background service that started before Node.js was installed or added to the PATH)
with the Node.js the bridge noted in `node-path` in its folder at its last start; with neither it does
nothing, so a permission prompt shows on the computer only. On Windows `sh` comes with Git for Windows,
which Claude Code needs there anyway. Nothing in the hooks is Windows-specific. The plugin's version
(`.claude-plugin/plugin.json`) is the product's version, and the plugin is released with the product: the
marketplace (`.claude-plugin/marketplace.json`) takes it from the `release` branch, which moves to a release's
tag when that release is published, so a hook change reaches installed copies with the next release, together
with the apps and the bridge bundle of the same number. (Before the one version, a hook answered questions
from 1.4.1, started the bridge from the main checkout inside a git worktree from 1.5.0, and had
`start.js --stop` check who holds the port before it ends anything from 1.5.1.)
To update the plugin, see [SETUP.md](SETUP.md#updating).

### Permission prompts

When a session on the computer is about to ask for permission (to run a command, edit a file), the
`PermissionRequest` hook asks the bridge, which sends the prompt to the watch through the phone.
The watch shows a notification, "Allow <tool, folder>?", with the command or file name and **Allow**
and **Deny** buttons ([Permission requests](GUIDE.md#permission-requests)). The prompt also shows in
the chat it belongs to, where it can be answered too:

- `GET /api/messages` of a chat blocked on a prompt carries `permission`: `{id, time, tool, text, where,
  options, more}`, the oldest prompt of that session still waiting (`more`: how many wait behind it).
  `options` are the choices the prompt offers besides Allow and Deny, `[{label, detail}]` (below). It is read
  from what the bridge holds, not from disk, so it adds nothing to the chat's look; the watch's held
  request for the chat (`/api/sync`) hears of a new prompt, and of one gone, at the next look (under a
  second).
- The chat's status: the home list's sessions, a project's threads and the project itself carry
  `permission: true` while one of their prompts waits, and the watch says *Waiting for permission*
  there instead of *Working* (the turn is still open, so `busy` stays true).
- The choices the prompt offers: Claude Code gives the hook `permission_suggestions` (rules to add, a mode,
  folders), the "Yes, and don't ask again" lines of its prompt. The bridge offers up to three of them,
  each said plainly (`bridge/permissions.js`): a rule that allows (*Always allow* `Bash(npm test:*)` · this
  project, or *Allow this session*), accepting edits for the session (*Allow all edits*), or folders to
  allow. A rule that denies or asks, any other mode (bypassing permissions among them) and anything not
  plainly shaped is not offered. A `detail` is what the choice allows, cut at 120 characters (ending
  in "…"), then " · " and where it applies (this project, everywhere): the scope is added after the
  cut, so it is always there, and the watch shows the whole detail with the scope on a line by itself.
  They are offered only to a hook that says it can carry one back
  (`hookVersion` 3, from this release); an older hook's prompts get Allow and Deny only. The answer
  names a choice by its place in `options`; the hook then takes the suggestion at that place in **the hook's
  input** (never one the bridge sends) and returns it to Claude Code as `updatedPermissions` with the allow,
  so it is kept as if picked at the computer.
- The prompt also shows on the computer. Whichever answers first wins. However it ends (answered at the
  computer, in the chat, on the notification, or the hook gave up), the bridge has the watch take its
  notification down, and the chat shows it gone at its next look.
- The hook waits up to 8 hours. `CUFF_PERMISSION_WAIT` (seconds, in the environment the
  session runs in; the hook does not read `config.json` for it) changes that.
- With no answer in time, or no bridge, the hook prints nothing and the prompt shows on the computer
  as usual. The hook sends the token only to the real bridge: it first asks `GET /api/identity` with
  a challenge of its own, and the bridge answers with an HMAC of it made with the token (not the token),
  which the hook checks. A program that took the port while the bridge was down fails that check and
  gets nothing; the prompt then shows on the computer. (A bridge from before this check has to be
  restarted for the hook to work again.)
- The request travels over the phone's push link, so it needs the phone connection and **Push new
  replies** on ([Notifications](GUIDE.md#notifications)).
- The watch is shown the first 300 characters of a command (or path). When there is more, the text
  ends with `[CUT: 1234 characters in all, only the first 300 are shown]`, so a long command can't
  pass for a short one: judge those at the computer.
- `GET /api/permissions` lists the prompts still waiting; `POST /api/permission/answer` answers
  one, and only `"allow": true` (a JSON true) allows; anything else denies. With `"allow": true`,
  `"option": n` (a whole number) picks the prompt's choice at place `n` of its `options`; one it does not
  have is refused (400) and the prompt still waits. At most 50 prompts wait at once: past that the oldest
  is let go and its prompt stays at the computer.
- A question dialog (`AskUserQuestion`) reaches this hook too, but it is not a permission prompt: Allow
  would skip the question. It is never listed in `GET /api/permissions` and gets no Allow and Deny
  notification; it is told to the watch as a question instead ([below](#answering-a-sessions-question-from-the-watch)).

## Files it keeps

All under `%USERPROFILE%\.cuffcode\` (`~/.cuffcode/`):

| File | What |
| --- | --- |
| `token` | The access token. Anyone on your network with it can run Claude on this computer. |
| `tls-key.pem`, `tls-cert.pem` | The bridge's https key (PKCS#8, only you can read it where the system allows) and its self-signed certificate, made on the first start; the certificate is renewed for the same key, at start and once a day while the bridge runs ([https on the home network](#https-on-the-home-network)). Deleting the key makes a new one, and every phone has to pair again; a key file that can't be read is left alone (no https until it can), and a damaged one is kept as `tls-key.pem.bad-<time>`. Treat the key like `token`. |
| `config.json` | Your settings (optional; you write it, or the setup page does). |
| `tts-cpus` | The `CUFF_TTS_CPUS` list the read-aloud voice server was last started with. |
| `accounts/` | One login folder per extra claude.ai account added on the setup page. A removed account's folder is set aside in `removed-accounts/`, not deleted. |
| `titles.json` | Names you gave chats on the watch (Rename). |
| `windows.json` | The context window sizes the bridge has learned for each model, for the context ring. |
| `relay-renew.json` | When each project's Watch relay thread was last renewed (`CUFF_RELAY_RENEW`). |
| `bridge.log`, `bridge.err.log` | Output of a bridge started by `start.ps1` or `start.js`. |
| `bridge.pid` | The running bridge's process number, for `start.ps1` and `start.js` to stop it (removed when the bridge exits normally). |
| `running.json` | Which copy runs: its process number, version, channel (`git` or `release`) and folder, written at each start and removed when it exits normally. The updater reads it for its health check, and so that it never deletes the version that runs ([Versions and updating](#versions-and-updating)). |
| `node-path` | The Node.js the bridge runs with (its path, one line, written at each start), for the plugin's hooks when a session's PATH has no `node` ([the plugin](#the-cuff-code-plugin-and-its-hooks)). |
| `restart-sessions.log` | What `node bridge/restart-sessions.js` did, each time it ran. |
| `private-browser.cmd` | A two-line launcher for your default browser's private window, made when the setup page's Add account opens the sign-in (Windows). |
| `quick-chat/` | The folder quick chats run in. |
| `session-models.json` | Model and effort of chats the bridge runs. |
| `lent.json` | The Claude app's chats the bridge runs for now, because the app is on another account or has closed them. |
| `rc.json` | The chats running as background sessions (id, folder, model and effort they were started with). |
| `runs.json`, `runs/` | The `claude` processes of chats the bridge runs, and their output, so a restarted bridge can follow them. |
| `moves.json` | Sessions currently working in a git worktree: the worktree folder, where their transcript lives, and their original folder. Written by the plugin's hook (`bridge/moves.js`); `ExitWorktree` removes the entry. |
| `archived.json` | Chats archived from the watch. |
| `restored.json` | Chats archived in the Claude desktop app that were brought back on the watch. |
| `settings.json` | What the watch sets on the bridge: the Haiku relay fallback, and the background worker limits (`workers`: `max`, `model`, `effort`). |
| `worker-hooks.json`, `workers/` | The hook that holds background workers to those limits in chats the bridge runs (`bridge/workers.js`; the cuff-code plugin runs the same script in every other session), and, in `workers/<session>.json`, the workers each chat was just allowed, one entry per Agent call (used with the chat's transcript to count what is running; alone only if the transcript can't be read), with a brief `workers/<session>.lock` while a hook updates it. A chat's own limits are kept in `session-models.json`. |
| `voice.json` | The computer voice, speaking style and model picked on the watch. |
| `voiceprint.npy`, `voicematch.json` | Your voiceprint for Voice match, and whether it is on and how strict. |
| `stt.log`, `stt.log.old` | Each dictation pass (length, time, word count; the words themselves only with `CUFF_STT_LOG_TEXT=1`) and voice-match score; each voice sample (its length, and saved or why not). At 2 MB the log is moved to `stt.log.old` and a new one starts. |
| `setup-key`, `stt-secret` | The keys of this start of the bridge: to open the setup page, and for the speech server. Only you can read them; both are made again at each start. Treat them like `token`. |
| `usage.json` | The last usage reading of each account: the week, the five-hour window and the Fable-only week, where its plan has them. |
| `apps.json` | The version the watch app and the phone app last said they are, and when: what the setup page's **Versions** and the apps' own lists show. |
| `logins.json` | Which account each login folder's token belongs to (keyed by a hash of the token; no tokens). The desktop app can swap `~/.claude`'s token on an account switch while `claude auth status` still names the old account, so the bridge asks the token itself. |
| `cloud-sent.jsonl` | What the watch sent to coordinators and threads, for the project chat. A send goes one way only, a single queued message to the coordinator session; the chat read back from that session holds the same message with the bridge's header, so `chat-lines.js` strips the header (and drops the bridge's "The watch is asking" requests to the Watch relay thread) and the watch shows the message once. |
| `thumbs/` | Small JPEGs of the pictures in chats ([Pictures](#pictures)), named by picture, the file's change time (`b` for a picture kept in a transcript), their size and the way they are drawn (`r2`). Copies named another way, or made more than 30 days ago, are deleted when the bridge starts. |

## What it serves

Every request below needs `Authorization: Bearer <token>`. The watch (through the phone) is the only
intended client. Two things are not behind the token: the [setup page](#setup-page) (`/setup`, a
cookie from the one-time link, on the computer itself only) and `GET /api/identity?challenge=...`,
which answers with an HMAC of the challenge made with the token (never the token itself), so the
plugin's hook can tell the bridge from another program on the port before it sends the token.

| Route | Purpose |
| --- | --- |
| `GET /api/home` | Projects, your sessions, quick-chat count, weekly usage, and the accounts the bridge is signed in to, each with its usage (`weekly`, `resets`, and `fable` and `fableResets` where its plan has a Fable-only weekly limit). Also `recent`, what the watch's Updates page lists ([below](#recent-updates)). |
| `GET /api/project`, `/api/helpers` | A project's chat and threads; a session's helpers. A project's chat also carries `cards`, the coordinator's question cards waiting on you ([below](#a-coordinators-question-cards)). |
| `POST /api/project/answer` | `{project, card, option}`: an option of one of those cards, sent to the coordinator as your words. 409 when the card no longer waits. |
| `GET /api/tasks` | A session's task list and background jobs, read from its transcript ([above](#tasks-and-background-jobs)): `{tasks: [{text, state (0 waiting, 1 in progress, 2 done), owner, blocked}], jobs: [{kind (`agent` or `shell`), text, state (`running`, `done`, `failed`, `stopped`, `lost`), started, secs, running, and for an agent: agent, model, effort (each left out when not known)}], busy}`. Needs `project` and `session`. Empty for a session with no transcript. |
| `GET /api/projects`, `/api/sessions` | Folders, and the sessions in one. |
| `GET /api/messages` | A chat's messages, whether it is working, its model line and context use. Also `usage`: the rings' figures as the bridge has them (`account`, `weekly`, `fiveHour`, `fable`, as `GET /api/usage` gives them; nothing is read for this). A chat the bridge runs reports them with its own model requests, so the watch's rings follow the chat without asking. With `agent=<id>`: a helper agent's own chat, read-only, with the model line it ran on. A chat stopped on a question dialog also has `ask` (the question as text) and, for one the watch can show as buttons, `pending` ([below](#answering-a-sessions-question-from-the-watch)). A chat blocked on a permission prompt has `permission` ([Permission prompts](#permission-prompts)). |
| `POST /api/send` | A message to a session (a new one without `session`). |
| `POST /api/cloud/send` | A message to a coordinator or a project thread. |
| `POST /api/stop` | Stops the turn a session is in. |

These three (and `POST /api/project/answer`) also take `"from": "duet"`: a relay from another Claude, through the MCP
server's write tools ([MCP.md](MCP.md#write-tools)). Its text then goes under the line
`[Relayed by Claude Duet, not typed by the user]`, never the watch's "typed by the user" header; a text that holds
either header, or a line starting "The watch is asking", is refused (400); `/api/send` needs a `session` (a relay
never starts a chat); and `/api/stop` only interrupts a turn: it refuses (409) to ask a Watch relay thread, to clear
a cut-off turn or to end a process.
| `POST /api/compact` | Compacts a chat the bridge runs, as Claude Code's `/compact` does. Refused while it works, for a project's threads and for a session the Claude app runs. |
| `GET /api/details`, `POST /api/rename` | A chat's details (name, folder, where it runs, model, account, started, last active), and a new name for it. |
| `GET /api/wait` | Held until a session's turn has ended or stopped to ask you something, or a coordinator has replied or posted a question card (reply notifications). Says when the reply was written (`time`), so the watch shows it once. |
| `GET /api/news` | What Claude has said or asked you in any chat since a given time (the phone's backup check). |
| `GET /api/push` | Held until there is a new reply or [question](#questions-as-notifications) in any chat; the bridge checks every minute (`CUFF_PUSH_SEC`, 60) while a phone is listening. Replies in a desktop session you had focused in the Claude app within 30 seconds before the reply, or any time after it, are skipped (`CUFF_FOCUS_QUIET_SEC`, 30; 0 skips only those focused after the reply). While the Claude app is the foreground window and you've used the keyboard or mouse within 2 minutes (`CUFF_IDLE_SEC`, 120), nothing is pushed, and replies from that time count as seen. A chat whose turn is still going at a check is looked at again from the same point at the next one, so a reply written meanwhile is not lost. |
| `POST /api/permission/ask`, `GET /api/permissions`, `POST /api/permission/answer` | Permission prompts: the plugin's hook asks, the watch answers from the notification or the chat (`{id, allow, option}`) ([Permission prompts](#permission-prompts)). |
| `POST /api/session/answer` | `{project, session, tool, answers}`: the answer to the question dialog a session waits on ([below](#answering-a-sessions-question-from-the-watch)). 409 when that question no longer waits or can only be answered at the computer; 400 when the answer does not fit it. |
| `POST /api/relay/setup` | Asks a project's coordinator for a Watch relay thread ([SETUP.md](SETUP.md#5-optional-the-watch-relay-thread)). |
| `GET`/`POST /api/workers` | A chat's own background worker limits, or (`null`) back to the defaults. |
| `GET`/`POST /api/settings` | What the watch switches on the bridge: the Haiku relay fallback and the background worker limits (`settings.json`). The answer also has `version`, the bridge's version ([Versions and updating](#versions-and-updating)), and `apps`: the watch and phone apps' versions as they last said them (`watch`, `phone`; empty for one not heard from). The apps say theirs with each request, in the `X-Cuff-Watch` and `X-Cuff-Phone` headers (a request the phone relays for the watch carries both); only a well-formed version is kept. |
| `GET`/`POST /api/model` | A session's model and effort. |
| `GET /api/usage` | Weekly usage (of the chat's account) and a chat's context use, for the rings; also `fiveHour` and `fable` (the Fable models' own weekly limit), each -1 where the plan has none (or where the bridge has never read it: when it can only read the weekly figure, from a model turn, the last `fable` stays, and `bridge.log` says why). They come from one request to the usage endpoint with the CLI's own login. |
| `GET /api/archived`, `POST /api/archive` | The archive: chats put away from the watch, and those archived in the Claude desktop app (its session records' `isArchived`). Neither is in any list, nor in a folder's count. |
| `GET /api/picture` | `?id=`: a picture in a chat, as `{data, type}` (base64; `image/jpeg`, a small copy) or, from a bridge that can't make small copies, `{data, type, raw: true}`, the picture as it is. Which pictures, and the reasons one is not shown: [Pictures](#pictures). |
| `POST /api/voice`, `GET`/`POST /api/voices` | Starts the speech server; lists and picks voices, style and model. |
| `POST`/`GET /api/speech` | Speech for a text, as Opus in pieces. |
| `POST /api/transcribe`, `GET /api/transcribe/ready` | Dictation: audio streamed in, lines of JSON (live words, then the message) streamed out; whether the speech server is up (starting it if not). |
| `GET /api/setup` | What is set up on this computer (`dictation`, `voice`), for the watch's "not installed" screens. Only looks; starts nothing. `voice` is left out when the voice server could not be looked for in a few seconds (WSL starting); "not there" is remembered for a minute. |
| `GET`/`POST /api/voicematch` | Voice match on or off, its strictness, and recording a new voice sample. |

**Keeping the watch current without it asking (`POST /api/sync`).** The watch does not ask for a screen's data again and again. It says what it shows, with the version it holds of each, and the bridge does the looking: `{"focus": [{"path", "v"}], "rest": [{"path", "v"}], "every": 45, "hold": 50, "active": true}`. `focus` is what is on the screen now, looked at as fast as its kind is worth (a chat or its tasks: under a second; a project: 8 s; the home list: 5 s; usage: a minute). `rest` is what should be ready when a screen opens, looked at every `every` seconds (10 to 600). The request is held for up to `hold` seconds (300 at most) and answered when something changed: `{"changed": [{"path", "v", "data"}], "time"}`, empty when nothing did. A chat the watch already has comes as what is new: `{"path", "v", "base", "data" (without messages), "messages": {"drop", "keep", "tail"}}` (drop that many from the front of the base version's messages, keep the next `keep`, add `tail`). A path that fails comes once as `{"path", "v", "error", "status"}`. What is on the screen is waited for; the rest is read alongside and answered when it is in. The paths are the `GET`s of the lists, chats, tasks, usage and settings.

- Through the phone (the default): the watch tells the phone what it shows (`/cuff-code/sync`), the phone holds the request and hands each change on as a message. With the watch app away, the phone holds one for the home list alone, every five minutes, and leaves a changed list as a data item the watch finds when the app or tile opens; that stops half a day after the watch app was last used.
- On the watch's own Wi-Fi (the phone link off, or the phone unable to reach the bridge): the watch holds the same request itself, while the app is in front only.
- An older bridge or phone app without this: the watch asks for itself, as before.

Any `GET` can carry `v=<version>` (empty the first time). The answer then names its version (`v`), and comes back as just `{"same": true, "v": …}` when the version asked with is still current: the watch asks for a chat every few seconds while Claude works, over Bluetooth, and most answers are the one it already has.

### Pictures

`GET /api/messages` carries a chat's pictures as cards whose items have `image` (an id to ask
`GET /api/picture` for; empty when the picture can't be shown) and `v` (its version):

- **`file`**: files Claude sent you (`SendUserFile`). A picture there (PNG, JPEG, GIF, BMP or WebP)
  is served only from the folder the session works in (for a session in a git worktree, also its
  repository), that session's own scratchpad (`<temp folder>\claude\<16 hex digits>\<session
  id>\scratchpad`, where screenshots a session makes end up; `CLAUDE_CODE_TMPDIR` moves the temp
  folder) or its own tool-results folder (`<projects folder>\<project>\<session id>\tool-results`,
  where Claude Code keeps long tool output). A relative path is taken from the session's work
  folder. Another image on the computer, another session's scratchpad or tool-results folder, or the
  rest of the temp folder is never served, nor one reached through a link that leads out of those
  folders (checked again on the real path when the picture is read).
- **`picture`**: pictures you pasted into a message, with that message (a message that is only a
  picture too).
- **`seen`**: pictures a tool handed Claude (a screenshot from a browser or computer-use tool, an image
  file it read), one card for a run of them, of the newest six; `text` says how many there were when
  there were more. The watch fetches them only when you tap one.

Pasted and seen pictures stay in the transcript: the bridge reads one from there when the watch asks
for it (by the entry's uuid and the block's place in it). `v` is the file's change time (`b` for a
picture in a transcript), so a file made again under the same name is fetched again; the watch keeps
pictures by id and version.

On Windows the bridge makes a small JPEG of each (at most 360 pixels on the longer side, its shape
kept) in its background PowerShell: GDI+, with WIC (Windows' imaging component, which has its WebP
codec) for what GDI+ can't open. It turns a photo the way its EXIF orientation says, draws
see-through parts on white (a dark diagram on a clear background stays readable), and keeps a long
thin picture's short side at 40 pixels at least by showing the middle of its long side. On macOS and
Linux, ImageMagick does the same when it is installed; without it, the picture goes as it is
(`raw: true`), up to 1 MB, and the watch makes it small, turns it and lays it on white itself.

When a picture can't be shown, the answer says why, the watch shows that under the picture's name,
and the bridge's log has a line `picture <id>: <why>`: the chat is no longer known to this run of the
bridge (404, *Open the chat again*), the file is gone (404) or outside the chat's folders (403), the
file is cut short (422: a PNG, JPEG or GIF without its end, which would otherwise come out partly
black), Windows couldn't read it (500), or it is too big to send as it is (413). The watch asks for
a picture that failed again when the chat is opened again.

### A coordinator's question cards

A coordinator asks a question with its `ask_decision` tool: one **card** per question, with a few
options (`label`, and a `consequence` saying what choosing it does) and the one it recommends. Seven
questions are seven cards, waiting at once. They are not `AskUserQuestion` calls, and they are not chat
posts either (the coordinator's `post_message` calls are the only coordinator text the chat shows), so
before this the watch's chat showed nothing of them. `bridge/decisions.js` (tested in
`decisions.test.js`) reads them from the coordinator session's events, which the direct read already
fetches, in order:

- an `ask_decision` call (question, options, recommended), and its result, which names the card
  (`message_id`, `cmsg_…`);
- the card stops waiting when the coordinator calls `close_decision` with that id (it does once you have
  answered in the Claude app or in words), when a later message to the session names the id (an answer
  from the watch does), or after a day.

`GET /api/project` carries them as `cards: [{id, question, options: [{label, consequence}], recommended
(-1: none), time}]`, oldest first. They are known only while the direct read works (not through the relay
thread, which reads the chat as text). The project's `asking` in the home list is true while one waits, and
the project's coordinator row in `recent` has `needs: "question"`, with the first question as `text` (and
"(+N more)").

`POST /api/project/answer` takes `{project, card, option}` (the option's index) and sends the coordinator,
as a message from the watch (the same send as `/api/cloud/send`, with its header), `Answer to your card
"<question>": <label> [card cmsg_…]`. The card id lets the coordinator close that card. The card leaves the
list at once (a send that fails puts it back), the chat's log and the watch show the words without the
id, and a looked-up chat shows the message once. The Claude app's own card tap is not reachable from here:
the answer is words, which the coordinator accepts in place of a tap.

### Questions as notifications

A question is sent to the watch the way a reply is (`/api/push`, `/api/news`, `/api/wait`), as an item whose
text starts with `Question:` (`bridge/questions.js`, tested in `questions.test.js`):

- A session stopped on `AskUserQuestion` or on a plan to approve (its text then says a plan is waiting). Not
  while a permission prompt of that session waits, which has its own notification. The reply after it is
  still sent when the turn ends.
- A coordinator's new question cards: one item per project, with the first new question and "(+N more)".
  A card counts as new from when the bridge read it (`found`), not when it was posted, so one read late is
  not missed; cards already there when the bridge starts are not sent again.

The text is made one line, without control characters or angle brackets, at most 240 characters, and is not
logged. The quiet rules for replies hold for questions too.

### Answering a session's question from the watch

When a session stops on a question dialog (Claude's `AskUserQuestion`: one to four questions, each with a few
options, some taking several choices), the watch can answer it by tapping. This was tried before it was
built (Claude Code 2.1.334), session kind by session kind:

| Session | Can the dialog be answered from outside? |
| --- | --- |
| Interactive or background session (one the bridge started with `claude --bg`, one in a terminal) | Yes, through the `PermissionRequest` hook. (Keys typed through `claude attach` also work for one question, but they can land on whatever the screen shows by then, a permission prompt among it, so the bridge does not use them.) |
| A session the Claude app runs (it is driven as an SDK host) | Yes, through the same hook, which answers before the app's own prompt. |
| A headless `claude -p` run (the bridge's older way of running a chat, `CUFF_RC=0`) | There is no dialog: `AskUserQuestion` is not offered to such a run. |
| Any of these with the cuff-code plugin off, or its hook from before this existed | The watch shows the question and says to answer it at the computer or in the Claude app. |

**How an answer travels.** Claude Code asks the plugin's `PermissionRequest` hook when the dialog opens, at the
same time as it shows the dialog, and waits for it. The hook tells the bridge (`POST /api/permission/ask`, with
`hookVersion: 2`, which says it can carry an answer back) and waits for the bridge's reply, up to
`CUFF_PERMISSION_WAIT`. The bridge keeps it as a **waiting hook** (`bridge/answers.js`, at most 20,
the oldest let go beyond that; it keeps the session and a signature of the questions, never their words). The
watch's answer reaches the hook as `{answer: "answers", answers: {question: answer}}`, and the hook hands it to
Claude Code as `updatedInput.answers` of an `allow`, which Claude Code takes as the dialog's answer: the
session carries on as if it had been answered at the keyboard. The dialog shows at the computer the whole
time, and whichever answers first wins; when it is answered there, the hook is ended and the waiting entry
goes. With no answer, or no bridge, the hook prints nothing, as for a permission prompt, and nothing is
delayed. The hook returns an answer only when it holds one for every question of the dialog, and never
allows or denies a question dialog (Allow would skip it).

**What the watch is shown.** `GET /api/messages` carries `pending` for a chat stopped on such a dialog (left
out otherwise, and for a plan to approve): `{tool, answerable, questions: [{question, header, multiSelect,
options: [{label, description}]}]}`. `tool` is the call's own id (`tool_use`), read from the transcript. `answerable`
is true while a hook that can carry the answer is waiting for this very dialog (the same session and the same
questions and options). A dialog with more than four questions, six options, or text beyond a sensible length
has no `pending`; the watch then shows it as text, as before.

**`POST /api/session/answer`** takes `{project, session, tool, answers}`, `answers` being one
`{picks: [option numbers], other: "text"}` per question, in order. It reaches only a question dialog:
permission prompts are another list, answered by Allow and Deny only.

- The call named in `tool` must be the one the session's transcript shows waiting right now (409 *no longer
  waiting* otherwise, and for a second answer to the same call: each call is answered once).
- A hook able to carry the answer must be waiting (409 *can only be answered at the computer* otherwise).
- Options are given by number and checked against that dialog (400): a single-choice question takes one pick
  or some text, not both; a several-choice question takes any picks and text; each needs something.
  The words for **Other** go through `noteText` (`bridge/safe.js`): control characters and angle brackets become
  spaces, double quotes become `'`, at most 500 characters. The text that goes back to Claude is built here from
  the transcript's own labels, never from text the watch sends.
- Nothing about a question or an answer is logged (only that one was asked and answered, and how many questions).

**One notification.** The Allow and Deny notification a permission prompt gets is not made for a question dialog.
It is told as a question (`Question: …`, above), from the transcript. That is looked at every minute, which would
make it later than Allow was, so when the dialog's hook asks, one look is made about three seconds on (the
transcript is left alone for 3 s after its last write). The look is the ordinary one, so the quiet rules and
the once-only rule hold.

**Limits.** The bridge's waiting list is in memory: after a restart a dialog already open is answered at the
computer (the hook that waited for the old bridge has gone). A plan to approve (`ExitPlanMode`) is not part of this:
it stays an Allow and Deny permission prompt as before, and the notification says a plan is waiting. The hook
change needs the plugin updated to 1.4.1 or later ([SETUP.md](SETUP.md#chats-on-your-phone-and-desktop))
and the bridge restarted.

### Recent updates

`GET /api/home` also carries `recent`: the chats the watch's Updates page lists (a swipe from any chat; see
[the guide](GUIDE.md#updates-switching-chats)). It rides on the home list, which the watch already has kept
current by `/api/sync`, so the page asks for nothing of its own and the bridge keeps no list of its own.
The bridge picks the candidates (`bridge/recent.js`, tested in `recent.test.js`) from your sessions, from
each Claude Project's threads on this computer, and from the coordinators whose chat it read lately (a reply
in it, when that chat was read in the last ten minutes):

- Only what changed in the last 24 hours, at most 10, **needs you first** (a question, a plan, or a
  permission prompt, then the rest newest first). Each chat once.
- A chat at work (its turn has not ended) is left out, unless it waits on you: a permission prompt is asked
  mid-turn, so its chat counts.
- A coordinator with question cards waiting counts as a question that needs you
  ([above](#a-coordinators-question-cards)), whether or not it replied lately.
- What another Claude did through the MCP server's write tools ([MCP.md](MCP.md#write-tools)) is a candidate too,
  read from its log (`mcp/writes.jsonl`): each send, card answer or stop that went through, on the chat it went to,
  `where` "Claude Duet" and `text` saying what it did ("Claude Duet sent: ..."). It is listed as any update is, so
  the newer of it and the chat's own reply shows.
- Each is `{project, id, title, where (the project's name, for a thread), updated, needs (`question`,
  `plan`, `permission` or empty), text, cloud, helpers, coordinator}`. `text` is what it waits on you
  for (the question, or `Allow <tool>? <what>`), else a snippet (140 characters) of its last reply, read from
  the transcript once per change of it. `cloud` and `helpers` are what the chat is opened with, as from the
  home list; `coordinator` marks a project's own chat (then `id` is the project's).

What is unread is not the bridge's to say: the watch keeps when you last had each chat open and compares it
with `updated`. An older bridge sends no `recent`; the watch then lists the home list's chats and projects
without snippets. A bridge restart is needed for this field (the watch works without it).
