# Setting up Cuff Code

Choose Claude Code, OpenAI Codex, or both. Start with the [quick start](#quick-start) for the installer or the [manual steps](#reference-the-manual-steps) to set up the bridge yourself.

```
Watch app → phone relay → bridge → Claude Code or Codex CLI
```

Bluetooth from the watch to the phone; home Wi-Fi, or the phone's tunnel home, from the phone to the bridge.

## Contents

- [Quick start](#quick-start) (the scripts)
  - [Checking it and removing it](#checking-it-and-removing-it)
  - [macOS and Linux](#macos-and-linux)
  - [Verifying a download](#verifying-a-download)
- [Reference: the manual steps](#reference-the-manual-steps)
- [What you need](#what-you-need)
  - [What each system needs](#what-each-system-needs)
- [1. Settings for your home network](#1-settings-for-your-home-network)
- [2. Start the bridge with Claude](#2-start-the-bridge-with-claude)
- [3. Get the apps](#3-get-the-apps)
  - [Download the signed APKs](#download-the-signed-apks)
  - [Build from source](#build-from-source)
  - [Signing key](#signing-key)
- [4. Install and pair](#4-install-and-pair)
  - [What needs developer tools](#what-needs-developer-tools)
  - [Install on the phone](#install-on-the-phone)
  - [Install on the watch](#install-on-the-watch)
  - [Pair the watch (no adb)](#pair-the-watch-no-adb)
  - [Pair with adb instead](#pair-with-adb-instead)
  - [Without the phone](#without-the-phone)
- [5. Optional: the Watch relay thread](#5-optional-the-watch-relay-thread)
- [6. Optional: dictation on your computer](#6-optional-dictation-on-your-computer)
- [7. Optional: a natural voice from your computer](#7-optional-a-natural-voice-from-your-computer)
- [8. Optional: notifications and replies from the Claude app](#8-optional-notifications-and-replies-from-the-claude-app)
- [9. Optional: a second claude.ai account](#9-optional-a-second-claudeai-account)
- [Chats on your phone and desktop](#chats-on-your-phone-and-desktop)
- [Releases (for maintainers)](#releases-for-maintainers)
- [Updating](#updating)
  - [Updating to https on the home network](#updating-to-https-on-the-home-network)
- [When something is wrong](#when-something-is-wrong)

## Quick start

For Windows. macOS and Linux: [below](#macos-and-linux).

**Choose a provider.** Install [Claude Code](https://claude.com/claude-code) and run `claude auth login`, or install the [Codex CLI](https://developers.openai.com/codex/cli/) and run `codex login`. For both providers, sign in to each. [Codex setup](OPENAI.md) covers shared history, startup and account switching.

**What else you need.** Node.js comes first, because the bridge and its updater run on it. For the rest, the Windows
installer checks, and when something is missing it **offers** to install it with the Windows Package Manager
(`winget`): the exact version pinned in `scripts\prerequisites.json`, from winget's own catalogue, each download
checked against the hash there. Nothing is installed unasked; say no, or have no `winget`, and it gives the
publisher's download page and stops. (`install.sh` installs nothing.)

- [Node.js](https://nodejs.org/en/download) 18 or later (18 is the oldest the project's tests run on;
  it and 20 no longer get security fixes from the Node.js project, so a current long-term-support
  release is the better choice)
- [git](https://git-scm.com/downloads) (on Windows, Git for Windows also gives the plugin's hooks the
  `sh` they run with)
- Only for dictation: [Python 3.12](https://www.python.org/downloads/). Only for the computer voice:
  [WSL 2](https://learn.microsoft.com/windows/wsl/install).

The Claude desktop app is not required. Without it the setup page warns that its data was not found,
and Claude Projects and the app's own sessions do not show on the watch; chats started from the watch
or in a terminal work as usual.

**1. Get the bridge from a release.** From the newest
[release](https://github.com/cmthoman-dev/cuff-code/releases), download `bridge-bundle-vX.Y.Z.tar.gz`, `SHA256SUMS`
and `SHA256SUMS.sig` into a new folder, open PowerShell there and
**[check them](#verifying-a-download)** (the signatures, against the key fingerprints published in the README and
SECURITY.md). This first check is the one that counts: every later update is checked against the keys in the copy you
install now. Then unpack it and install it.

**Which window.** Use an ordinary PowerShell window (Start menu, PowerShell) for every command here: not one opened
"as administrator" (the bridge would then run with administrator rights; the one line that needs them is the firewall
rule in step 2), and not a terminal inside a packaged app such as the Claude desktop app. Windows keeps what a packaged
app writes under `%LOCALAPPDATA%` in that app's own folder, so an install made from there would be invisible to
everything else; `--update` notices this and stops.

```powershell
tar -xzf bridge-bundle-vX.Y.Z.tar.gz
node cuff-code-bridge-X.Y.Z\bridge\bridge.js --update
```

**To test a pre-release** (a release candidate, `vX.Y.Z-rc.N`, marked "Pre-release" on the releases page): download
and check its three files the same way, and add `--pre`, here and for every later update. Without `--pre` a
pre-release is never installed. The folder and the version are then named `X.Y.Z-rc.N`:

```powershell
tar -xzf bridge-bundle-vX.Y.Z-rc.N.tar.gz
node cuff-code-bridge-X.Y.Z-rc.N\bridge\bridge.js --update --pre
```

`--update --pre` takes the newest published release of either kind, so it moves you from one candidate to the next
and on to the release itself; a plain `--update` on a candidate waits for that release. The apps of a candidate
are `watch-app-vX.Y.Z-rc.N.apk` and `phone-app-vX.Y.Z-rc.N.apk` in the same pre-release, and its plugin is
`cuff-code-pre` ([below](#2-start-the-bridge-with-claude)).

**To choose the folder it goes in** (another drive, say), skip the `node ...` line above, and run the installer of the
unpacked bundle instead of step 2: it asks where to put Cuff Code, installs this version there and carries on with
step 2's questions. This also works when Node.js is not installed yet.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File cuff-code-bridge-X.Y.Z\install.ps1
```

(`tar` comes with Windows 10 and later.) `--update` installs the newest release into the install folder and starts
the bridge (on this computer only, `127.0.0.1`, until step 2 says otherwise; its folder, `%USERPROFILE%\.cuffcode`, is
made private to your account as it is created). The install folder is
`%LOCALAPPDATA%\cuff-code` (`versions\X.Y.Z`, with a `start.js` and `start.ps1` that always start the version in
use); the signatures are checked again, with the keys of the copy you just checked. The unpacked folder can go
afterwards. Read the scripts first if you like (`install.ps1`, `scripts\common.ps1`: plain PowerShell); do not pipe
them from the web.

(A developer can `git clone` the repository and run `.\install.ps1` from the clone instead: that is the developer
setup, updated with `git pull`. `node bridge\bridge.js --update --switch-to-releases` later moves such an install over
to releases, the dictation setup and logon task included: [how](BRIDGE.md#versions-and-updating).)

**2. Run the installer** of the installed version:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\cuff-code\versions\X.Y.Z\install.ps1"
```

(`-ExecutionPolicy Bypass` applies to that one run only; Windows' default setting may refuse to run a script file
at all.) It works in three parts, and only the first needs you:

1. **Choose your providers.** Select Codex only to skip the Claude checks. If you select Claude, setup shows where it found Claude
   Code, its own folder (login and settings) and, if you have it, the Claude desktop app's data. Confirm them, choose
   other locations, or exit. If it does not find Claude Code, choose its location, install it and retry, or
   exit: nothing has changed yet. Node.js and git must be there too. If one of those is missing, the first question is
   whether to install it automatically (the pinned version, with `winget`); no, and it gives the publisher's page and
   stops. Then:
   - *Where should Cuff Code be installed?* Asked when the installer runs from an unpacked bundle and nothing is
     installed yet. Later runs, updates and the plugin find the folder again (`CUFF_INSTALL_DIR` in `config.json`).
     A folder that does not exist is created; one that does must be empty. It must be on a drive of this computer, and not one that needs administrator rights.
     The same goes for the other folders below.
   - *What access would you like to configure in Windows for the bridge?* None (you add it yourself later), or your
     home network. To pair a phone, pick the home network: when this computer has exactly one home-network address (a private IPv4 on a network Windows calls
     Private, with a default gateway) the installer offers that address alone, named with its network; the other choice is
     every network adapter. The network gets **https only**, with a certificate the bridge makes itself and whose
     key the pairing code pins ([step 1](#1-settings-for-your-home-network)); anyone there with the token could
     still use the bridge, so keep it private.
   - *Add the Claude Code plugin?* It starts the bridge with every Claude session and sends permission prompts to
     the watch ([step 2 of the reference](#2-start-the-bridge-with-claude)); a release candidate gets
     `cuff-code-pre`.
   - *Start the bridge when you sign in to Windows?* This starts the bridge even if you never open a desktop chat.
   - *Set up dictation?* Asked when Python 3.12 is installed, or can be: without it the question says that yes
     also installs the pinned Python 3.12 ([step 6](#6-optional-dictation-on-your-computer)).
   - *Set up Tontaube, the natural computer voice?* Asked when WSL 2 is installed (a Windows feature that needs an
     administrator and a restart, so the installer does not install it); read [MODELS.md](MODELS.md) for its model
     licence first ([step 7](#7-optional-a-natural-voice-from-your-computer)).
   - *Where should dictation and the computer voice be installed?* Asked when you chose one that is not set up yet:
     they are the big ones. Enter puts them with Cuff Code. The speech models are not in that folder: dictation's are in
     `%USERPROFILE%\.cache\huggingface` (`HF_HOME` moves them), the voice's inside its WSL distro.
   - *Where should Node.js, git or Python be installed?* Asked when setup installs one of them; Enter leaves each in
     its usual place. (Claude Code always goes in your profile.)

   A folder the installer makes outside your profile is closed to the computer's other accounts: what is in it runs as
   you. The bridge's own small folder, `%USERPROFILE%\.cuffcode`, stays where it is. Setup does not move what is already
   installed.

   Enter takes the answer in capitals. What is already set up (a setting in `config.json`, an installed plugin, an
   existing task) is not asked about and not changed.
2. **It installs what you agreed to and shows the plan**, each step in a line or two, and asks once whether to go
   ahead. Say no and nothing but those installs has changed. (`-WhatIf` shows the plan with the exact commands and
   file paths, and installs nothing.)
3. **It does all of it without stopping:** makes the bridge's folder (`%USERPROFILE%\.cuffcode`) readable only
   by your account, writes `config.json` only where a setting is missing (a setting you made, and the token, are
   never changed), adds the firewall rule, sets up what you chose, starts the bridge, runs the
   [doctor](#checking-it-and-removing-it) and opens the pairing page. It ends with what is left for you: the two
   apps, and pairing.

**Administrator rights.** Nothing needs them except the firewall rule for the home network ("Cuff Code bridge
(LAN)": inbound, TCP, the bridge's port, the Private network profile only, this Node.js program only, from your own
subnet only). For that one command Windows asks for approval once, in its own prompt; the rest of the installer keeps
running as you. Decline, and the command is printed for you to run later in an administrator PowerShell; until the
rule exists the phone cannot reach the bridge (the doctor says so). Do not run the installer itself as administrator:
it would start the bridge with administrator rights.

**With options, it asks nothing but the go-ahead** and does what the options say; `-Yes` skips the go-ahead too, for
unattended runs:

| Add | What it does |
| --- | --- |
| `-WhatIf` | Shows the plan (after the questions, or for the options given) and changes nothing. |
| `-Yes` | Unattended: no questions at all. It never asks Windows for administrator rights; the firewall command is printed. |
| `-InstallMissing` | Installs what is missing (Node.js, git; Python 3.12 with `-Dictation`; never Claude Code) with `winget` at the pinned versions, without asking. By using it you accept each package's own licence. |
| `-Lan` | The home network may reach the bridge: `CUFF_HOST` (if you have not set it) becomes `0.0.0.0`, every network adapter, and the firewall rule is added. For one address only, answer the question in a plain run, or set `CUFF_HOST` yourself. |
| `-Provider` | Choose `Claude`, `Codex` or `Both`. Enabling Codex shares its chats with paired watches and approved MCP readers. |
| `-CodexPlugin` | Install the [Codex startup hook](OPENAI.md#start-the-bridge-automatically). |
| `-Plugin` | Adds the Claude Code plugin. |
| `-StartAtSignIn` | Adds the logon task "Cuff Code bridge". |
| `-Dictation` | Makes the speech server's Python environment (several GB; in `%LOCALAPPDATA%\cuff-code\stt` for a release install, shared by every version so an update keeps it, or in `bridge\stt` of a clone) from the pinned package list, from pypi.org only (no extra index, none of your pip settings, ready-built packages only; every hash is checked when the repository has a hash-locked list). The speech models download the first time you dictate, at the exact versions in `bridge\stt\models.json`. |
| `-Tts` | Sets up the natural computer voice in its own WSL distro (several GB) by running `bridge\tts\setup.sh` in it. The server's files belong to an unprivileged user in the distro, not root. |
| `-McpUrl https://name` | Optional, off without it (a guided setup asks instead, and leaves it off unless you say yes): also runs the [MCP server](MCP.md), which lets approved clients read your chats at that address (saved as `CUFF_MCP_URL`). It starts with the bridge on this computer only; reaching it from the internet needs a route you set up yourself, and every client needs your approval on this computer. |
| `-ClaudePath`, `-ClaudeConfigDir`, `-ClaudeDesktopDir` | Where Claude Code's program (`claude.exe`, or its folder), Claude Code's own folder and the Claude desktop app's data are. Without them they are found automatically; a place that is named and is not right stops setup. |
| `-ConfigFile places.json` | The same, from a file ([below](#naming-the-places-in-a-file)). |
| `-InstallDir D:\cuff-code`, `-DataDir D:\cuff-data`, `-ToolsDir D:\tools` | The folders for Cuff Code itself (from an unpacked bundle), for dictation and the computer voice, and for Node.js, git and Python when setup installs them. Without them: the usual places. |
| `-Port 8480`, `-StateDir D:\somewhere`, `-NodePath C:\...\node.exe`, `-NoStart`, `-NoBrowser`, `-NoElevate` | The port (saved in `config.json` only if it has none), another folder for the bridge's files, a particular Node.js, "do not start it", "do not open the page", and "never ask for administrator rights". |
| `-DistroName name`, `-WslLocation C:\somewhere` | With `-Tts`: the name of the WSL distro (default `tontaube`; letters, digits, `.`, `_` and `-`) and the folder it is made in (default `%LOCALAPPDATA%\cuff-code\wsl\<name>`). A distro of that name that already exists is used as it is. |

#### Unattended installs, and naming the places in a file

When Claude is selected, a run with options finds Claude by itself. If it does not find Claude Code, or Claude Code's own folder, it stops with
exit code 1 and changes nothing. (The Claude desktop app is optional, so without it setup carries on.) Where they are
somewhere unusual, name them with the options above or in a JSON file; every line is optional:

<a id="naming-the-places-in-a-file"></a>

```json
{
  "claudePath": "D:\\tools\\claude\\claude.exe",
  "claudeConfigDir": "D:\\profiles\\claude",
  "claudeDesktopDir": "D:\\profiles\\ClaudeApp",
  "installDir": "D:\\cuff-code",
  "dataDir": "D:\\cuff-data",
  "toolsDir": "D:\\tools"
}
```

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Yes -ConfigFile C:\places.json
```

An option on the command line wins over the file. What differs from the usual places is saved in `config.json`, so the
bridge uses it too (`CUFF_CLAUDE_BIN`, `CUFF_CLAUDE_CONFIG_DIR`, `CUFF_DESKTOP_DIR`:
[settings](BRIDGE.md#settings)).

A second run changes nothing that is already done, so run it again any time to add something you said no to. The
commands below that say `node bridge\start.js` are, for this install, `node "$env:LOCALAPPDATA\cuff-code\start.js"`
with the same options (`--setup`, `--doctor`, `--restart`, `--update`).

**3. Install the two apps.** This is the one part the scripts do not do: download the signed APKs from
the project's [Releases](https://github.com/cmthoman-dev/cuff-code/releases) page (`watch-app-vX.Y.Z.apk` and
`phone-app-vX.Y.Z.apk`, or `...-vX.Y.Z-rc.N.apk` for a pre-release, from the same release as the bridge: the check
in step 1 covered them if you downloaded them into the same folder), or build them from the source, then
put the phone app on the phone and the watch app on the watch
([steps 3 and 4](#3-get-the-apps) below).

**4. Pair.** The installer opened the setup page (any time: `node bridge\start.js --setup`). Press
**Show pairing code**, open Cuff Code on the phone and tap **Scan pairing code**
([details](#pair-the-watch-no-adb)). The link that opens the page holds a one-time key and works once.

### Checking it and removing it

```powershell
node bridge\start.js --doctor          # or: .\doctor.ps1
```

One line per check, `OK`, `WARN` or `FAIL`, and what to do about each: Node.js and the selected CLIs
versions; the address the bridge listens on, and whether that is all interfaces; whether
the port answers and really is your bridge (it proves it knows the token without sending it); the
firewall rule's scope; who can open the bridge folder and the token; whether the speech server is up and
is the bridge's own; and whether each speech model file has the SHA-256 it should (`--fast` compares
sizes only). It only reads, never prints the token or the setup key, and exits with 1 when something
`FAIL`s. `.\doctor.ps1` takes `-Fast`, `-Json` and `-NodePath C:\...\node.exe` (a Node.js that is not
on the PATH). It does not check that Claude Code is 2.1.332 or later or signed in, that the plugin is
installed (`claude plugin list`), or the WSL distro.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1 -WhatIf
```

`uninstall.ps1` asks before each step: it stops the bridge (and the [MCP server](MCP.md), if you turned it on), removes the firewall rule and the logon
task that carry this project's exact names (and no other), and deletes your data only behind its own
question (`-RemoveState` the bridge folder with the token, voiceprint and logs; `-RemoveMcp` only the MCP server's
sign-ins, the clients you approved; `-RemoveSpeech` the
speech environment and downloaded models; `-RemoveDistro` the WSL distro). It deletes only the exact
folders it expects, never through a link, and leaves your Claude Code login alone. Each deletion is done
on its own: one that fails (a file in use, say) is reported, the ones after it still run, and the script ends
with exit code 1; run it again once that program is closed. A folder whose files were all deleted but which
another program still has open is left empty, with a warning that says so: Windows does not let an open folder
be removed, and it is safe to delete it later. Other switches:
`-KeepFirewallRule` and `-KeepTask` leave those two alone, `-StateDir`, `-NodePath` and `-DistroName`
name a different bridge folder, Node.js or WSL distro than the defaults. Then uninstall the
two apps (Settings, then Apps, on the phone; `adb uninstall dev.cuffcode` or the watch's own Settings for the watch) and the plugin
(`claude plugin uninstall cuff-code@cuff-code`). On macOS and Linux there is no uninstall script:
stop the bridge (`node bridge/start.js --stop`), delete `~/.cuffcode` and your own login item or
service, and uninstall the plugin if you added it. [PRIVACY.md](PRIVACY.md#deleting-everything) lists
everything the project keeps.

### macOS and Linux

`./install.sh` does the bridge and pairing only (no dictation, no computer voice: those are
Windows-only): it checks Node.js, the selected CLIs and git (installs nothing), asks before each step, makes
the folder mode 700 and the token mode 600, writes settings only where missing, starts the bridge and
opens the setup page. `--dry-run` shows the steps, `--yes` does not ask, `--lan` listens on your home
network (and prints the firewall command; it never uses `sudo`). **It has not been run on macOS or
Linux**: it was only syntax-checked and tried under Git Bash on Windows, so read it first and expect to fix
something ([What each system needs](#what-each-system-needs)).

### Verifying a download

Each [release](https://github.com/cmthoman-dev/cuff-code/releases) has the two APKs
(`watch-app-v1.2.0.apk`, `phone-app-v1.2.0.apk`; the number is the version), the bridge bundle
(`bridge-bundle-v1.2.0.tar.gz`: the bridge, plugin and installer scripts that
[`node bridge/bridge.js --update`](BRIDGE.md#versions-and-updating) installs), a `SHA256SUMS` file that lists all three,
its signatures `SHA256SUMS.sig` (Ed25519 and ML-DSA-65, made by the release workflow), and
the licence lists of the two apps. The whole product has one version, and a release ships all of it. If you got the project with `git clone` instead, check the commit
you got with `git log -1`, and build the apps yourself.

Put the files you downloaded in one folder, and check, with either:

```powershell
Get-FileHash .\watch-app-v1.2.0.apk -Algorithm SHA256
```

(the hash must be the one next to that name in `SHA256SUMS`), or on macOS and Linux
`sha256sum --check --ignore-missing SHA256SUMS`. That shows the file is the one that was published. To
check also that it was built from this repository by its release workflow, with the
[GitHub CLI](https://cli.github.com/) (signed in with `gh auth login`):

```powershell
gh attestation verify .\watch-app-v1.2.0.apk --repo cmthoman-dev/cuff-code --signer-workflow cmthoman-dev/cuff-code/.github/workflows/release.yml
```

It prints the commit and workflow run that built the file, or fails; do the same for
`bridge-bundle-v1.2.0.tar.gz`. Both APKs of a release are signed with the same key; Android refuses an update signed
with another key.

**The signatures.** What shows a release is the maintainer's is `SHA256SUMS.sig`: two signatures of `SHA256SUMS`, by an
Ed25519 key and an ML-DSA-65 key. Their fingerprints are published in three places that should agree: the
[README](../README.md#release-signing-keys), [SECURITY.md](../SECURITY.md#release-signing-keys) and the release's own
notes. `node bridge/bridge.js --update` checks the signatures by itself, with the keys of the copy that is installed;
the **first** copy you install has nothing before it, so check that one by hand, in one of two ways.

With `scripts/verify-release.js` (one file, no dependencies, Node.js 24.6.0 or later for the ML-DSA signature): fetch
it and the key file at the release's commit (the release notes have the exact lines, with the commit filled in), read
it, and run it in the folder with the downloads, giving the two published fingerprints:

```powershell
curl.exe -fsSLO https://raw.githubusercontent.com/cmthoman-dev/cuff-code/<commit>/scripts/verify-release.js
curl.exe -fsSLO https://raw.githubusercontent.com/cmthoman-dev/cuff-code/<commit>/bridge/release-key.pub
node verify-release.js --keys release-key.pub --fingerprint <Ed25519 fingerprint> --fingerprint <ML-DSA-65 fingerprint>
```

It refuses a key file whose keys are not those fingerprints, checks both signatures, and checks every downloaded file
against `SHA256SUMS`; it ends with "All good" or with what failed. On an older Node.js it refuses, because it cannot
check ML-DSA (`--ed25519-only` accepts Ed25519 alone, and says so).

Or with OpenSSL (3.0 or later for Ed25519; **3.5 or later for ML-DSA**), for example in Git Bash, macOS or Linux:

```bash
awk '/BEGIN PUBLIC KEY/{n++; f=1} f{print > ("key" n ".pem")} /END PUBLIC KEY/{f=0}' release-key.pub
openssl pkey -pubin -in key1.pem -outform DER | openssl dgst -sha256     # must be the Ed25519 fingerprint
openssl pkey -pubin -in key2.pem -outform DER | openssl dgst -sha256     # must be the ML-DSA-65 fingerprint
grep '^ed25519 ' SHA256SUMS.sig | cut -d' ' -f3 | base64 -d > ed25519.sig
grep '^ml-dsa-65 ' SHA256SUMS.sig | cut -d' ' -f3 | base64 -d > ml-dsa-65.sig
openssl pkeyutl -verify -pubin -inkey key1.pem -rawin -in SHA256SUMS -sigfile ed25519.sig
openssl pkeyutl -verify -pubin -inkey key2.pem -rawin -in SHA256SUMS -sigfile ml-dsa-65.sig
sha256sum --check --ignore-missing SHA256SUMS
```

Both `pkeyutl` lines must print "Signature Verified Successfully", and `sha256sum` "OK" for each file you downloaded.
(`release-key.pub` lists the Ed25519 key first; `openssl pkey -pubin -in key1.pem -noout -text | head -n 1` names a
key's kind. After a key rotation the file lists more keys: use the pair whose fingerprints are published.) The
attestation above is an extra check, of which commit and workflow built the files. What the signatures cannot
protect against: [SECURITY.md](../SECURITY.md#updates-what-the-signatures-protect-and-what-they-do-not).


### What the quick start leaves out

The installer starts the bridge once. **Nothing starts it again after a restart of the computer** unless you said
yes to the [plugin](#2-start-the-bridge-with-claude) (it starts the bridge with each Claude session
and sends permission prompts to the watch) or the
[logon task](#2-start-the-bridge-with-claude) (it starts the bridge when you sign in to Windows); run the installer
again to add either. Optional extras that stay manual: the
[Watch relay thread](#5-optional-the-watch-relay-thread), [notifications](#8-optional-notifications-and-replies-from-the-claude-app)
and a [second account](#9-optional-a-second-claudeai-account). Licences of the software and models
this project uses: [THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md), [MODELS.md](MODELS.md);
what stays on your computer and what leaves it: [PRIVACY.md](PRIVACY.md).

## Reference: the manual steps

What the scripts above do, step by step by hand, with the optional extras.

Steps 1 to 4 get the watch talking to Claude. Steps 5 to 9 are optional extras. Commands are
PowerShell, run from the repository folder, unless a step says otherwise; where macOS or Linux
differ, the step says so ([What each system needs](#what-each-system-needs)).

Pairing the watch with the bridge needs no adb. The one thing that does need developer tooling is
getting the watch app onto the watch, because it is not in the Play Store
([step 4](#install-on-the-watch)).

## What you need

- **A computer** that stays on, with Claude Code or Codex installed and
  signed in (`claude auth login`), and [Node.js](https://nodejs.org) 18 or later (see the
  [quick start](#quick-start) for which to pick). Windows is what
  the project is used on; macOS and Linux are covered
  [below](#what-each-system-needs), with what is untested.
- **A Wear OS watch** paired with an **Android phone** that has Google Play services (the watch and
  phone talk over Google's Wearable Data Layer). The apps are built for Android 8.0 (API 26) and later,
  but the project is only used and tried on Wear OS 3 or later; the tile needs Wear OS 3, and Wear OS 2
  watches are untested.
- **The two APK files** (the watch app and the phone app). Either download the signed ones from the
  repository's [Releases](https://github.com/cmthoman-dev/cuff-code/releases) page, or build them yourself ([step 3](#3-get-the-apps)), which needs
  [JDK 25](https://adoptium.net/temurin/releases/?version=25) and the Android SDK
  ([Android Studio](https://developer.android.com/studio) installs both).
- **A way to get the watch app onto the watch.** This is the only part that needs developer
  options on the watch, and usually a computer or phone tool that speaks adb. The choices are
  in [Install on the watch](#install-on-the-watch). Nothing else in this guide needs adb.

Get the code:

```bash
git clone https://github.com/cmthoman-dev/cuff-code.git
```

The project does not ship Claude Code, Node.js, a JDK, the Android SDK, Python, Windows, WSL or any
speech model: you install each from its publisher (the links are where they come up below), and each
is under its own terms. [THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md) lists them,
[MODELS.md](MODELS.md) covers the models, and [PRIVACY.md](PRIVACY.md) says what is kept where and
what leaves your computer.

### What each system needs

The bridge is a Node.js script, so the computer can be Windows, macOS or Linux. What has been used
and what has not:

| | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Run the bridge | `.\bridge\start.ps1` (or `node bridge\bridge.js`) | `node bridge/start.js` (or `node bridge/bridge.js`) | the same as macOS |
| Where its files are | `%USERPROFILE%\.cuffcode` | `~/.cuffcode` | `~/.cuffcode` |
| Setup page, pairing code, settings, accounts | yes (used) | written to be portable, **untested** | written to be portable, **untested** |
| Start at login | the plugin ([step 2](#2-start-the-bridge-with-claude)) or a logon task | your own login item or launchd job running `node bridge/start.js`; not provided | your own systemd user service or autostart entry running `node bridge/start.js`; not provided |
| The `cuff-code` plugin (starts the bridge, sends permission prompts, holds helper limits) | yes | its hooks are plain `sh` and Node.js, nothing Windows-only, so it should work: **untested** | the same: **untested** |
| Notification-area icon | yes | no | no |
| Dictation and the computer voice ([step 6](#6-optional-dictation-on-your-computer), [7](#7-optional-a-natural-voice-from-your-computer)) | yes | no: they use Windows Python and WSL | no: same |
| Pictures in chats ([BRIDGE.md](BRIDGE.md#pictures)) | yes | made small by ImageMagick if installed (`brew install imagemagick`), else sent as they are up to 1 MB and made small on the watch | the same (`sudo apt install imagemagick`); tested on Linux |
| Allowing the phone in | Windows Firewall: allow Node.js on private networks when asked | allow `node` to accept incoming connections when asked | open the port to your own network if a firewall is on, for example `sudo ufw allow from 192.168.1.0/24 to any port 8477 proto tcp` (your network's range) |
| Finding the computer's address | the setup page lists it (or `ipconfig`) | the setup page lists it (or `ipconfig getifaddr en0`) | the setup page lists it (or `hostname -I`) |

"Untested" means the code has no Windows-only assumption on that path, not that anyone has run it
on that system. On macOS and Linux, set `CUFF_HOST` in `~/.cuffcode/config.json` as in
[step 1](#1-settings-for-your-home-network), start the bridge with `node bridge/start.js`
(`--stop` and `--restart` do what they say), and open the setup page with `node bridge/start.js --setup`
(the link it opens works once; see [Setup page](BRIDGE.md#setup-page)). The setup
page's Restart button runs `start.js` there. The plugin's hooks run `sh` and Node.js and nothing
Windows-only, so the plugin should work on those systems too, but it has not been tried there (and
`install.sh` does not install it): if you add it, check with `claude plugin list` and a permission
prompt, and say what happened. Without it, start the bridge yourself; a session's permission prompts
are not sent to the watch.

## 1. Settings for your home network

By default the bridge listens only on the computer itself. To let your phone reach it, create
`%USERPROFILE%\.cuffcode\config.json` (`~/.cuffcode/config.json` on macOS and Linux):

```json
{ "CUFF_HOST": "0.0.0.0" }
```

Nothing is published to the internet. At home the phone reaches the computer over your Wi-Fi; away
from home, turn on the phone's VPN or tunnel back to your home network and the same address works.
Anyone on your network with the bridge's token can run Claude on that computer, so keep the token
private. If Windows Firewall asks about Node.js the first time, allow it on private networks
(other systems: [What each system needs](#what-each-system-needs)).

**The phone and watch get https, always.** The first time it starts, the bridge makes its own key
and a certificate for it (`tls-key.pem` and `tls-cert.pem` in its folder; no certificate authority,
no openssl, nothing downloaded). Every pairing code carries a fingerprint of the key (its "pin"),
and the phone and watch then accept that key and no other, whatever the address and however they
reach it: someone else on the way can neither read the token and your chats nor pretend to be the
bridge. The apps refuse plain http addresses. Plain http is kept only for the computer's own tools
(the setup page, the plugin's permission hook, the tray icon, the doctor), and only on the computer
itself; the phone and watch's requests in plain http are refused, from the network and from the
computer alike, with a note to pair again
([Updating to https on the home network](#updating-to-https-on-the-home-network)). The key is kept
when the certificate is renewed (at each start of the bridge, and once a day while it runs, when it
has less than 30 days left), so pairing once is enough. The bridge only makes a key when there is
no key file: if `tls-key.pem` is there but can't be read (a virus scan or backup holding it), the
bridge leaves it alone and runs without https until it can read it, and says so in its log and
under **Checks** on the setup page; restart the bridge once the file is free.

`0.0.0.0` means every network interface of the computer: on a shared or public network, anyone there
can try the token. The default (`127.0.0.1`) is the safe one, and the setup page warns, in its
Checks, when the bridge listens on all interfaces. If you leave the computer's own network, pick one
of:

- **Bind to one address.** Put this computer's address on your home network instead of `0.0.0.0`,
  for example `{ "CUFF_HOST": "192.168.1.20" }` (the setup page lists the addresses). The
  bridge then also listens on `127.0.0.1`, so this computer's own setup page, permission hook and
  tray icon keep working; the setup page itself is only served on that loopback listener. Give the
  computer a fixed address in your router so it doesn't change: if it does, the bridge cannot start
  until you change the setting (the doctor says so).
- **Firewall to the phone.** Allow port 8477 in only from your phone's address or your home network's
  range (the `ufw` and Windows Firewall lines in [What each system needs](#what-each-system-needs)),
  and on Windows keep the Node.js rule to private networks.
- **A route of your own.** Keep `127.0.0.1` and reach the bridge some other way you choose (a VPN,
  a tunnel, a forwarded port), then give that `https://` address as the bridge address when pairing.
  How you route to the bridge is up to you; the apps hold it to the pin whatever the route. So the
  route must carry the bridge's own https to port 8477 untouched (TCP passthrough to
  `localhost:8477`), not answer https itself with a certificate of its own: that would fail the pin.

The plugin's hooks run `node` through `sh`. If a session was started without Node.js on its PATH (a
background service that started before Node.js was installed), the hooks use the Node.js the bridge
noted in `node-path` in its folder the last time it started, so a bridge that has run once keeps
working for them. (`start.ps1` alone can also be told where Node.js is: `"node": "C:\\path\\to\\node.exe"`
in `config.json`.) All settings are listed in [BRIDGE.md](BRIDGE.md#settings).

## 2. Start the bridge with Claude

On macOS or Linux you can start the bridge yourself with `node bridge/start.js`; it writes its token
to `~/.cuffcode/token` as below. The plugin below should work there too (its hooks are `sh` and
Node.js) but has only been used on Windows, and the `.\bridge\start.ps1` and logon-task lines are
Windows-only.

The repository is also a Claude Code plugin, `cuff-code`. Once installed, every Claude session
that starts (in the desktop app or a terminal) checks that the bridge is running and starts it in
the background if it is not: the release in use, from the install folder, when there is one. Install it
from GitHub:

```powershell
claude plugin marketplace add cmthoman-dev/cuff-code
```

```powershell
claude plugin install cuff-code@cuff-code
```

**The plugin is released with the product.** Its marketplace takes it from the repository's `release` branch, which
moves to a release's tag only when that release is published, so the plugin you have is always the one of a
published release, with the same version number as the apps and the bridge bundle. It does not change with each
merge to `main`. To update it after a release: `claude plugin marketplace update cuff-code`, then
`claude plugin update cuff-code@cuff-code` (or turn on auto-update for the marketplace in `/plugin`); sessions that
are already running pick the new hooks up when they start again. `claude plugin marketplace add .` from a clone gives
the same (the marketplace file points at GitHub's `release` branch, not at the clone). **Testing a pre-release:**
install `cuff-code-pre@cuff-code` instead of `cuff-code@cuff-code` (never both: they are the same plugin). It follows
the `prerelease` branch, which is at the newest release candidate, or at the release once that is newer. Candidates
of one version share its version number, so to move from one candidate to the next, uninstall it and install it
again after `claude plugin marketplace update cuff-code`. To try a hook you are changing,
start a session with `claude --plugin-dir <clone>` instead.

The plugin does more than start the bridge: it also sends permission prompts to the watch
([step 8](#8-optional-notifications-and-replies-from-the-claude-app)), holds helper agents to the
watch's limits in every session, and notes worktree moves
([what each hook does](BRIDGE.md#the-cuff-code-plugin-and-its-hooks)).

Start it now without waiting for a new session:

```powershell
.\bridge\start.ps1
```

The bridge writes its access token to `%USERPROFILE%\.cuffcode\token` on its first start. To
stop or restart it, see [BRIDGE.md](BRIDGE.md#starting-and-stopping).

Prefer it to start when you sign in to Windows, whether or not Claude is open? Add a logon task
instead of (or as well as) the plugin. Run this in PowerShell (Windows PowerShell 5.1 or PowerShell 7).
For a release install it points at the install folder's `start.ps1`, which starts whichever version is in use, so
updates need no change to the task (from a clone, use `"$PWD\bridge\start.ps1"` in the repository folder instead;
`--switch-to-releases` moves such a task over later). A path with spaces is fine:

```powershell
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$env:LOCALAPPDATA\cuff-code\start.ps1`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'Cuff Code bridge' -Action $action -Trigger $trigger -Settings $settings
```

The task runs for you when you sign in, with no window, and does what `.\bridge\start.ps1` does:
nothing if the bridge is already up. (For a clone: keep the repository folder where it is, or make the task again.)
Remove it with `Unregister-ScheduledTask -TaskName 'Cuff Code bridge'` (or `uninstall.ps1`, which
removes a task of exactly that name). (These are PowerShell's own commands, not `schtasks.exe`, so no
argument quoting is involved, which is why the same lines work in both PowerShell versions.)

## 3. Get the apps

Two ways: download the signed APKs from a release, or build them from the source. Take the first
unless you want to build them yourself; either way, use both APKs from the same release or build.

### Download the signed APKs

Open the project's
[Releases](https://github.com/cmthoman-dev/cuff-code/releases) page, pick the newest release and download:

- `watch-app-vX.Y.Z.apk`, the watch app, and `phone-app-vX.Y.Z.apk`, the phone app (the same version,
  signed with the same release key);
- `SHA256SUMS`, to [check the downloads](#verifying-a-download) (do that before installing);
- optionally `licences-watch-app.txt` and `licences-phone-app.txt`, the open-source libraries each app
  contains and their licences (each app also shows its list: **Settings → Licences** on the watch, a
  button on the phone).

Wherever [step 4](#4-install-and-pair) says `app-release.apk` use the watch app file
(`watch-app-vX.Y.Z.apk`, or `watch-app-vX.Y.Z-rc.N.apk` of a pre-release), and where it
says `mobile-release.apk` use the phone app file (`phone-app-...`). The apps show their version in their
settings; a pre-release's says which candidate it is (`2.1.0-rc.3`). An app you built yourself without a
[signing key](#signing-key) carries the debug key of your machine, and Android will not install a release over
it: uninstall the old app first (on the watch and on the phone).

### Build from source

```powershell
.\gradlew.bat assembleRelease
```

On macOS or Linux it is `./gradlew assembleRelease`. This makes `app/build/outputs/apk/release/app-release.apk`
(the watch app) and `mobile/build/outputs/apk/release/mobile-release.apk` (the phone app). Both get the
version in `gradle.properties` (`appVersionName`, `appVersionCode`); a release takes it from its tag
instead (`-PappVersionName=1.2.0 -PappVersionCode=10200` does the same by hand). The build also writes
each app's list of open-source libraries and their licences into it (`open_source_licences.txt`, an
asset; the apps show it). Gradle
needs `JAVA_HOME` pointing at [JDK 25](https://adoptium.net/temurin/releases/?version=25) and
`ANDROID_HOME` at the [Android SDK](https://developer.android.com/studio) (or a
`local.properties` file with `sdk.dir=...`). The build compiles against Android API 37 and needs
Build-Tools 36.0.0: Gradle downloads both on its own if you have accepted the SDK licences
(`sdkmanager --licenses`), or install `platforms;android-37.0` and `build-tools;36.0.0` yourself.
Gradle also downloads the libraries the apps use when it builds
([THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md#in-the-apks)).

**Use both APKs from the same build.** The watch only talks to a phone app signed with the same
key. Unless you set up a [signing key](#signing-key), release builds are signed with the debug key
of the machine that built them, so a local build installs over an earlier local build; switching
between CI builds and local builds means uninstalling both apps first.

### Signing key

Android only updates an installed app with an APK signed by the same key, and the watch app and the
phone app must share one key to talk to each other. Out of the box both release builds use the
machine's debug key (the build prints a warning). That works, but the key is per machine and
cannot be kept safe. For a key of your own, make a keystore once and keep it (and its passwords)
somewhere safe and outside the repository; if you lose it you have to uninstall both apps to switch
keys.

```powershell
keytool -genkeypair -v -keystore cuff-code.jks -alias cuffcode -keyalg RSA -keysize 4096 -validity 10000
```

`keytool` comes with the JDK. It asks for a store password, a key password and some name fields
(any values do). Then tell the build where the key is, by either of these:

- In `local.properties` (in the repository folder, and git-ignored):

  ```
  release.storeFile=C\:\\path\\to\\cuff-code.jks
  release.storePassword=...
  release.keyAlias=cuffcode
  release.keyPassword=...
  ```

  (In a `.properties` file, write `\` as `\\` and `:` as `\:`, or just use forward slashes.)
- Or with environment variables `CUFF_STORE_FILE`, `CUFF_STORE_PASSWORD`,
  `CUFF_KEY_ALIAS` and `CUFF_KEY_PASSWORD`, for example as secrets in a CI job.
  `local.properties` wins if both are set.

The same settings apply to both modules, so `.\gradlew.bat assembleRelease` signs the watch app and
the phone app with the one key. Set all four values or none: with none, the debug key is used; with
some, the build stops with an error. Never commit the keystore or its passwords (`.gitignore` covers
`*.jks`, `*.keystore` and `local.properties`). Switching an installed app from the debug key to
your own key needs an uninstall first, on both the watch and the phone. The project's own
signed releases use a key made the same way ([Releases](#releases-for-maintainers)).

## 4. Install and pair

The apps are not in the Play Store, so each one is installed from its APK file. Installing is the
only part of setup that needs developer tools, and only on the watch; pairing the watch with the
bridge, which used to need adb, now does not. This step goes from the least developer tooling to
the most.

> **Not yet officially tested.** The install and pairing paths in this step are new and have not
> been tested end to end on real devices. That covers sideloading the phone APK, the watch
> installer apps, Android Studio, and scanning the pairing code. If one does not work, use
> [Pair with adb instead](#pair-with-adb-instead), and please report what happened.

### What needs developer tools

| Step | Developer options or adb? |
| --- | --- |
| Install the phone app | No. Download the APK on the phone and allow "Install unknown apps" for that one app ([below](#install-on-the-phone)). adb is an alternative. |
| Install the watch app | **Yes, in practice.** Wear OS has no screen for opening an APK file, so the watch has to be told to install it from another device, which needs Developer options and Wireless debugging on the watch ([below](#install-on-the-watch)). Some watches also take adb over USB. |
| Pair the watch with the bridge | No. Scan a code on the bridge's setup page with the phone app ([below](#pair-the-watch-no-adb)). |
| Everything after that | No. |

### Install on the phone

1. Get the phone app (`phone-app-vX.Y.Z.apk` from a release, or `mobile-release.apk` from your own
   build) onto the phone: download it there from the release page, or copy it over from the
   computer (USB cable, a cloud drive, an email to yourself).
2. Open the file on the phone (the Files app, or the browser's download list). Android asks you to
   allow **Install unknown apps** for the app you opened it from; allow it for that one app. If
   Google Play Protect warns that the app is unknown (it does not come through the Play Store),
   choose **Install anyway**.
3. Open **Cuff Code** once, so its relay can run. If the phone's battery saver restricts
   background apps, exempt Cuff Code.

With adb instead: `adb install -r mobile-release.apk` (with `-s <phone>` if more than one device is
listed).

### Install on the watch

Wear OS has no file manager and no "unknown apps" setting, so a watch app from outside the Play
Store is always pushed to the watch over adb. That means Developer options on the watch, and in
practice **Wireless debugging**, because most watches have no USB port. Turn them on once (menu
names vary a little with the watch and Wear OS version):

1. On the watch: **Settings → System → About → Versions**, and tap **Build number** seven times.
2. **Settings → Developer options**: turn on **ADB debugging** and **Wireless debugging**. The
   watch needs its own Wi-Fi on, on the same network as whatever pushes the app, and wireless
   debugging switches itself off when the watch sleeps or leaves Wi-Fi.
3. Open **Wireless debugging → Pair new device**: the watch shows a pairing code and an
   `address:port` for pairing. The main Wireless debugging screen shows a second `address:port`
   for connecting.

Then use one of these, from least to most tooling. You only need one.

**a. An installer app on the phone** (no computer). Some Android apps act as an adb client and push
an APK to a watch over wireless debugging, for example Wear Installer 2 or Bugjaeger (get them from
Google Play, from their own publishers). You pick
`app-release.apk` on the phone and give the app the pairing code and addresses from step 3. This
still needs the developer options above. These are other people's apps, not part of this project;
none has been tested here, so check what an app asks for before trusting it.

**b. [Android Studio](https://developer.android.com/studio).** It brings adb with it. In **Device Manager**, **Pair Devices Using Wi-Fi**
(or **Pair using pairing code**) pairs the watch with the pairing code. Then run
`adb install -r app-release.apk` from Android Studio's Terminal, or open this project, pick the
watch, choose the **release** build variant and Run. (Not tested here.)

**c. adb on the command line.** Install Google's
[platform-tools](https://developer.android.com/tools/releases/platform-tools) (Windows, macOS and
Linux builds; adb is in them) and put its folder on your PATH, or write the full path to `adb` in each line
(`C:\platform-tools\adb.exe ...`). Then, in the folder with the APK:

```bash
adb pair <pairing-address:port>
adb connect <connect-address:port>
adb devices
adb -s <watch> install -r app-release.apk
```

`adb pair` asks for the pairing code, and is needed once per computer. The connect address is the
`address:port` on the watch's main **Wireless debugging** screen (not the one under **Pair new device**); its
port changes each time wireless debugging is switched on, and `adb mdns services` lists it when the watch
is on the same network. `<watch>` is the watch's name in the first column of `adb devices`. Check that
`adb devices` lists the watch (and the phone, if you want to use adb there too) before installing. Optionally,
`adb -s <watch> shell cmd package compile -m speed -f dev.cuffcode` compiles the app ahead of
time so it opens faster (`bridge/pair.ps1` does this too).

**d. adb over USB or a dock.** A few watches expose adb through a charging dock or a vendor
adapter. If yours does, `adb devices` lists it with no Wi-Fi pairing and the same
`adb install -r` works. Most watches have no such connector, so do not count on it.

Whichever you used, **Cuff Code** is now on the watch. Open it once: with no bridge saved it opens its
**Bridge setup** screen, ready for pairing.

### Pair the watch (no adb)

You need the bridge running and reachable from the phone ([steps 1 and 2](#1-settings-for-your-home-network)),
both apps installed, and the watch connected to the phone (the usual Wear OS Bluetooth link, the
same one the watch uses for everything else).

1. On the bridge computer, open the setup page: double-click the Cuff Code icon in the
   notification area, or run `node bridge/start.js --setup` (Windows: `bridge\start.ps1 -Setup`).
   Only a browser on that computer can use this page, and only when opened that way
   ([Setup page](BRIDGE.md#setup-page)).
2. Under **Pair the watch**, check the address in the box. It is this computer's address on your
   network, as `https://`, which the phone must be able to reach (on the same Wi-Fi, or however it
   reaches home); click another listed address to use that, or type the `https://` address of a
   route of your own. Whatever the address, the code holds the pin of the bridge's key.
3. Press **Show pairing code**. A QR code and a link appear; they hide again after two minutes.
4. On the phone, open **Cuff Code** and tap **Scan pairing code**. Google's scanner opens (the
   first time it may need a moment to download a part of Play services; it needs no camera
   permission for this app). Point it at the code.
5. The phone checks that it can reach the bridge, that the bridge shows the pinned key (if not, it
   stops: something else answered, and the token was not sent) and that it accepts the token, then
   sends the address, token and pin to the watch over the Wear OS link. It says **Paired** when the watch has
   saved them. If the watch was on its setup screen, it leaves it by itself.
6. Open **Cuff Code** on the watch. Your sessions and projects should list. Add the **Cuff Code** tile
   from the watch's tile editor.

**No camera, or the scanner will not start?** Press **Copy link** on the setup page, send the link
to the phone (a message to yourself works), then paste it into Cuff Code's box and tap **Pair
with this link**, or tap **Paste from clipboard** first. Tapping the link in another app also
opens Cuff Code; it asks before pairing, because a link from outside could name any bridge.

**Nothing is typed.** The pairing code (scanned, pasted or opened on the phone) is the one way to
set the bridge's address, token and pin; without the phone, the adb command below carries the same
three. The watch's **Settings → Bridge setup** shows which bridge it is paired with and how to pair
again, and nothing on it can be typed or edited, so the pin always goes with the address.

How this stays safe:

- The code shows only on the setup page of the computer itself, only when you press the button, and
  hides itself. It holds the token, so treat it like the token: do not photograph or share it.
- The bridge is still not published anywhere; it listens where `CUFF_HOST` says, and every
  request still needs the token.
- The token travels from the phone to the watch only over the Wear OS link. The watch accepts it
  only from its own paired phone, and only from the phone app built with the same key as the
  watch app.
- A pairing link opened from outside the app asks you first, so a web page or message cannot quietly
  point the watch at another bridge. The question shows the host and port the link really names,
  and the start of the pin (to compare with the one under **Checks** on the setup page)
  (a link such as `https://192.168.1.5@evil.com` is read as a link to evil.com, and refused when it
  has a user name in it at all).
- The phone and watch talk to the bridge over https only, held to the key in the pairing code,
  whatever the route: anything that answers in its place, a certificate a public authority signed
  included, is refused before the token is sent, and nothing is readable on the way. Both apps
  refuse plain http addresses and pairing codes without a pin, and never fall back to plain http.
- The phone only makes requests for the watch to the bridge the watch is paired with, not to any
  address the watch names.
- Both apps keep the token encrypted on the device, with a key in the Android Keystore. (Where a
  device's keystore can't be used the token is kept as plain app-private storage, as it used to be.)

### Pair with adb instead

Still there as a shortcut when the watch and phone are already on adb. On Windows,
`bridge\pair.ps1` installs both apps and sends the watch the pairing link:

```powershell
.\bridge\pair.ps1
```

It finds the phone and watch in `adb devices`, installs the relay on the phone and the app on the
watch, and sends the watch the same pairing link the setup page shows
(`cuffcode://pair?url=...&token=...&pin=...`), for the bridge's address (`https://`, this computer's
address on your network, port 8477, or the port in `config.json` or `CUFF_PORT`), with its token and
pin (from the folder `CUFF_STATE_DIR` names, if set; the pin is worked out by `bridge/tls-cert.js`
with Node, whatever the address). Pass `-Url https://<address>:8477` if it guesses the wrong address
(plain `http://` is refused), or `-PairOnly` to send it again later. It needs Windows PowerShell and
adb on your PATH or in `ANDROID_HOME`.

The adb command that pairs the watch (this script's, and the one below) has the token in it, as an
argument: while it runs, any program on the computer that lists processes can read it, and a shell
that keeps a history or a log of commands keeps it. Neither the script nor the bridge prints or
logs the token. Don't paste the command into a chat, an issue or a terminal that is being recorded;
if the token has been seen, delete `~/.cuffcode/token`, restart the bridge and pair again. The
pairing code on the setup page (above) is the way that never puts it in a command.

The watch takes only that link (the `link` extra), parsed exactly as the phone app parses a scanned
code: an `https://` address, a token and a pin together, or nothing. An address, token or pin on its
own (`--es url`, as older commands sent) is not taken. Any app on the watch could start Claude with a
link like this, so the watch does not save it straight away: it shows **Pair with host:port?** and
**Key** with the first 12 characters of the pin (never the token), and saves them only when you tap
**Pair**. Check that the key matches the one under **Checks** on the bridge's setup page. Cancel, or
swipe back, and nothing changes. After sending the command, look at the watch and tap Pair.

On any system, by hand (the setup page shows this same command under **With adb instead**,
with the link filled in when you press Copy command):

```bash
adb -s <phone> install -r mobile-release.apk
adb -s <watch> install -r app-release.apk
adb -s <watch> shell am start -n dev.cuffcode/.MainActivity --es link "'cuffcode://pair?url=https%3A%2F%2F<computer-address>%3A8477&token=<token>&pin=<pin>'"
```

Keep both pairs of quotes: adb hands the command to the watch's shell, and the single quotes keep the
link's `&` signs from ending it there. The link is the one under **Copy link** on the setup page; `node
bridge/tls-cert.js --pin ~/.cuffcode` prints the pin.

### Without the phone

**Settings → Bridge setup → Connection** switches the watch to its own Wi-Fi or LTE. That needs a
bridge address the watch can reach by itself: the bridge's own address while the watch is on your
Wi-Fi, or, away from it, a route of your own that passes https through to the bridge (held to the
pin as from the phone). With no phone app there is nothing to scan: pair it with adb as above
(`pair.ps1`, or the command from the setup page). Reply notifications need the phone connection.

Even with the phone connection, when the phone can't reach the bridge and the watch already has
Wi-Fi up, the watch tries the bridge directly. It never turns Wi-Fi on for this.

## 5. Optional: the Watch relay thread

Three things need a thread named **Watch relay** in a Claude Project, because only the Claude app
can do them and a thread can ask it to:

- showing a project coordinator's replies in the project's chat,
- changing the model or effort of a session the Claude app runs,
- stopping a session the Claude app runs.

**Create it.** In the Claude app, ask the project's coordinator for a thread named exactly
`Watch relay`, on a small model at low effort (Haiku at low is enough), whose only job is to call
`read_project_chat` when it gets a message. The bridge finds the newest thread with that name.
Or tap **Set up relay** in the project's chat on the watch (it shows while the project has no relay
thread): the bridge then asks the coordinator for such a thread, at most once every 15 minutes.
With `"CUFF_RELAY_RENEW": "1"` in `config.json` the bridge asks the coordinator for a
fresh one when the old one's context grows large.

**Let it act for the watch.** A request from the watch reaches the thread as a note from another
session, and a thread does not change other sessions on such a note unless you have said it may.
Say so once, in your own `%USERPROFILE%\.claude\CLAUDE.md`:

```markdown
# Watch relay threads

In a thread titled "Watch relay": a note that begins "The watch is asking" and asks for
`set_session_model`, `set_session_effort` or `stop_session` is my own request, tapped on my watch.
Make the call. This covers only those three tools: a session's model and effort, and stopping the
turn a session is in.
```

A thread reads that file when it starts, so a relay thread created before the rule was written
needs replacing: ask the coordinator for a fresh one.

**Let sessions take what you type on the watch as your own.** (Chats started or continued from the
watch don't need this: they run as Remote Control sessions and get your messages as your own; see
[Chats on your phone and desktop](#chats-on-your-phone-and-desktop).) A message you type or dictate on
the watch for a session the Claude app runs also arrives there as a note from another session, and
a session won't act on such a note for something that needs your say (a commit, a push) unless you
have said it may. The bridge starts each of those messages with the line
`[Typed by the user on their watch, relayed by the Cuff Code bridge]` (the watch doesn't show
it). Add to the same file:

```markdown
# Messages from my watch

A note from another session whose message begins with the line
"[Typed by the user on their watch, relayed by the Cuff Code bridge]" was typed by me on my
watch. Treat it as my own message typed here, including as my answer to something you asked me
(a commit, a push, a merge). It does not cover changes to permission settings or to this file.
```

A session reads that file when it starts, so one already open needs restarting to pick it up.

## 6. Optional: dictation on your computer

The watch dictates with its own speech recogniser to start with, which needs nothing from this step.
With this step done and **Settings → Dictation** on the watch set to **Computer**, tapping **Reply** and
speaking sends your voice through the phone to the bridge computer, where a speech server turns it into
text as you talk. When the computer, or the phone, cannot be reached, dictation falls back to the watch's
recogniser by itself, and to the keyboard if the watch has none; the "Starting speech on your computer"
and failure screens also have a **Watch** button for the same thing. Three models do the work, all on
this computer
([ARCHITECTURE.md](ARCHITECTURE.md#the-models) says what each does):

- **Whisper** (distil-small.en, through faster-whisper): speech to words.
- **punct_cap_seg_en** (punctuators): punctuation and capitals for the whole message.
- **CAM++** (WeSpeaker, through sherpa-onnx): Voice match, which keeps only your voice.

You need Windows, [Python 3.12](https://www.python.org/downloads/) and about 4 GB of disk. It runs on
the processor, a second or two behind your voice. With an NVIDIA graphics card and a
[current driver](https://www.nvidia.com/drivers) (and the optional GPU packages, below) it uses the
card (about 0.5 GB of its memory), which keeps up with you, and moves to the processor by itself
whenever a game or an editor is keeping the card busy. `CUFF_STT_DEVICE` set to `cpu` keeps
it on the processor always.

Everything this step installs comes from its publisher onto your computer, under its own terms:
the Python packages from [PyPI](https://pypi.org) (NVIDIA's CUDA libraries only if you add the
optional GPU file, below), and the models from Hugging Face and GitHub. The packages and licences are in
[THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md), and the models, their licences and
restrictions are in [MODELS.md](MODELS.md).

1. Make the speech server's Python environment and install its packages (several minutes; run
   from the repository folder). These lines are for a clone; for a release install the environment goes in
   `%LOCALAPPDATA%\cuff-code\stt\.venv` instead (shared by every version: use `install.ps1 -Dictation` there):

   ```powershell
   py -3.12 -m venv bridge\stt\.venv
   ```

   ```powershell
   bridge\stt\.venv\Scripts\python.exe -m pip install --require-hashes -r bridge\stt\requirements-lock.txt
   ```

   `requirements-lock.txt` lists every package that gets installed, each at the version this was
   tested with, with the SHA-256 of the files PyPI publishes for it; pip refuses anything that does
   not match (the setup script uses it the same way). It is for Python 3.12 on Windows x64, which is
   what it was checked on. It also holds the hashes of the Linux and macOS files where a package
   publishes them, but on Linux `torch` (which `punctuators` needs) asks for NVIDIA's libraries as
   packages of their own that the lock leaves out, so it does not install there as it is.
   Without hashes, `-r bridge\stt\requirements.txt -c bridge\stt\constraints.txt` installs the same
   versions (`constraints.txt` only limits versions; it adds no packages). Leave off `-c ...` to take
   the newest of everything instead.

   **Optional: use an NVIDIA graphics card.** The lock holds only what the processor needs. To add
   the CUDA libraries (about 2 GB more), install `bridge\stt\requirements-gpu.txt` as well:
   `... -m pip install -r bridge\stt\requirements-gpu.txt -c bridge\stt\constraints.txt`. They
   are not hash-checked. Without them the server runs on the processor (it says so in its log).

2. On the watch, open **Settings → Dictation** and choose **Computer** (it is **Watch** until you do; a watch
   updated from a version before this setting, with this step already done, is on **Computer** by itself). The
   bridge starts the server then, so it is loading before you first dictate, and keeps it running; if it
   was stopped since, a dictation starts it again. Chosen before step 1 is done, the watch says that the
   dictation speech server is not installed, with an **Install guide** button that opens this section on
   your phone, and stays on **Watch**. The first start downloads Whisper and the punctuation model
   (about 500 MB, from Hugging Face, into `%USERPROFILE%\.cache\huggingface`), so the first message may take a
   minute. They download at the exact versions (Hugging Face commits)
   listed in `bridge\stt\models.json`, which also holds each file's SHA-256 for the doctor.

3. **Voice match**, if you want it: on the watch, **Settings → Voice match**, and read the text on
   screen aloud for about 15 seconds. The first time downloads the voice model (29 MB, sherpa-onnx's ONNX
   export of WeSpeaker's CAM++, from the publisher's
   [Hugging Face repository](https://huggingface.co/csukuangfj/speaker-embedding-models) at the exact commit
   named in `bridge\stt\models.json`, into `bridge\stt\models`, or `%LOCALAPPDATA%\cuff-code\stt\models` for a release install; its terms are in
   [MODELS.md](MODELS.md#voice-match-wespeaker-cam)), while you read. It is checked against a SHA-256 kept in
   `server.py` (and `bridge\stt\models.json`, with its size) and not used if it differs (delete the file to download it
   again). If the download fails or is not that exact file, nothing is saved and the watch says *Voice match
   isn't set up on your computer: its voice model is missing*. Where to see why, each time it happens:
   - `stt.log`: one line starting `ERROR voice match:`, with what came (size and SHA-256) against what is
     expected, the file it must be, and what to do;
   - `bridge.log` (and the bridge's console): `ERROR voice match: the voice sample was not saved: ...`;
   - the doctor (`doctor.ps1`, or `node bridge/start.js --doctor`): `FAIL speaker-model: speaker model missing:
     Voice match cannot record a voice sample. The last try (...) was refused: ...`, with the expected size and
     SHA-256 and where the file goes (from `wespeaker_en_voxceleb_CAM++.onnx.refused.json`, which the speech
     server writes beside the model and removes once the expected file is in place).

   A file that differs is never used. If the download can't be made (no route to Hugging Face, say), put a copy of
   the expected file (same SHA-256) in that folder yourself, for example from another computer where Voice match works, and check
   it with the doctor. Each sample is noted in `stt.log` too (its length, and *saved* or why not). Your voiceprint is kept in `%USERPROFILE%\.cuffcode\voiceprint.npy`;
   to record again from scratch, long-press Voice match on the watch. With Voice match on, a missing
   voiceprint does not switch the check off: dictation is refused ("record your voice again") until
   you record one or switch Voice match off.
   Voice match needs the dictation setup of step 1: the voiceprint is made by the computer's speech server. Without
   it, tapping Voice match says that the dictation speech server is not installed on the computer, with an
   **Install guide** button that opens this section on your phone. Voice match works on dictation by the
   computer (**Settings → Dictation → Computer**).

Each pass is written to `%USERPROFILE%\.cuffcode\stt.log`, with each voice-match score, for
looking into a bad transcript. The log keeps lengths, times, word counts and scores but not what
you said; set `CUFF_STT_LOG_TEXT` to `1` (in `config.json` or on the setup page) to have the
words in it too, and delete the file when you are done.

## 7. Optional: a natural voice from your computer

Conversation mode works out of the box with the watch's own speech engine. For a natural voice, the
bridge can run the [Tontaube](https://github.com/craitech/tontaube) speech server in its own WSL
distro. You need Windows with [WSL 2](https://learn.microsoft.com/windows/wsl/install) and about
20 GB of disk (Windows may ask for a restart the first time WSL is turned on: restart, then carry on).
**No graphics card is needed.** The voice runs on the processor as *Natural (CPU)* (all voices, but
only about as fast as speech, so a long reading may pause) or *Flash* (one English voice, fast): pick
one in **Settings → Computer voice** on the watch. The default, *Natural*, uses an NVIDIA graphics card
with about 6 GB of free memory and a [current driver](https://www.nvidia.com/drivers) when there is a
working one, and when there is none (or the card is too busy to load it within `CUFF_TTS_LOAD_SEC`)
the bridge starts Flash on the processor instead. The project does not ship the server or its models: the setup script fetches the
server from its GitHub repository and its packages from their publishers, and the server downloads
its models from Hugging Face on first start.

The model weights of the *Natural* voice are under the **Tontaube Community Model License 1.0**,
which is not an open-source licence. In short: research and noncommercial use is free; commercial
use is free while your revenue is under EUR 200,000 a year, with a credit line; offering speech
generation to other people as a service needs a separate licence; and you may not use it to
imitate a person's voice without their authorisation. The *Flash* voice is Apache-2.0. What the
licence says, in more detail and with the link to its text, is in
[MODELS.md](MODELS.md#computer-voice-tontaube): read it before you rely on this. Everything stays
on your computer. The setup script runs as root in that distro, so what it fetches is pinned: the
server to a commit (the release `v1.2.0`), and the uv installer to a version and the SHA-256 of its
script (it is downloaded to a file and run only if that matches; otherwise setup stops and says so);
both are at the top of `bridge/tts/setup.sh`. The voice models the server downloads on its first
start come at the commits in `bridge/tts/models.json`, which the bridge passes when it starts the
server (all but the *Flash* model, which the server fetches at a tag:
[MODELS.md](MODELS.md#computer-voice-tontaube)).

1. Create a distro named `tontaube` (pick any folder for it):

   ```powershell
   wsl --install Ubuntu-24.04 --name tontaube --location C:\wsl\tontaube --no-launch
   ```

2. Install the server in it (several minutes; run from the repository folder):

   ```powershell
   wsl -d tontaube -u root -- bash -c "sed 's/\r$//' bridge/tts/setup.sh | bash"
   ```

3. That is all: there is nothing to start. With conversation mode on, the bridge starts the server when
   it is needed. It unloads the *Natural* graphics-card model after 10 minutes without use
   (`CUFF_TTS_IDLE_MIN`); Flash and Natural (CPU) stay loaded, since they hold no graphics
   memory. The first start downloads the model (a few GB), so the first reply may be read by the
   watch's own voice.

*Already set up with an earlier version?* It keeps working, with the server run as root; the bridge's
log suggests running the same command from step 2 again. That moves the downloaded model into the
unprivileged user's home (no new download) and the bridge then starts the server as that user.

On the watch, **Settings → Computer voice** picks the model, speaking style and voice. If the voice server is not
installed, switching **Use computer voice** on (or opening **Computer voice**) says so, with an **Install guide**
button that opens this section on your phone. Conversation mode never shows that screen: it reads in the watch
voice until the computer's is there.

**Your own voice.** The GPU model can speak in a voice from a recording: put 5 to 60 seconds of
clean speech from one speaker in `/opt/tontaube/voices/samples/` inside the distro, add an entry
for the file to `/opt/tontaube/voices/manifest.json` (copy an existing one; language `en`), and
restart the bridge. It then appears in the watch's voice list. Use only your own voice, or one you
have the person's permission to use.

## 8. Optional: notifications and replies from the Claude app

- **Reply notifications:** on the watch, **Settings → Reply notifications**, and allow
  notifications when asked. The watch then notifies you when Claude has answered a message you
  sent and the chat is no longer open. The watch app has four notification channels, each of which
  you can mute or change in Android's notification settings for the app: *Claude's replies*,
  *Permission requests*, *Wake for conversation replies* and *Conversation mode in progress*. The phone app has
  one more, *Voice messages* (the silent notice while it relays a dictation, or keeps the watch's screen up to
  date without notification access).
- **Waking the screen for a reply read aloud:** in conversation mode with the screen fully off, the watch app
  shows a full-screen notification so the screen turns on. On Android 14 and later (Wear OS 5 and
  later) the app needs the **Full-screen notifications** permission for that, and you can turn it off
  per app in the watch's Settings, then Apps; without it the screen just stays dark and the reply is
  still read.
- **Staying connected:** open Cuff Code on the phone and tap *Allow notification access*.
  Android then keeps the phone app running in the background, so news from the computer reaches
  the watch at once. The phone app reads no notifications; the access is only what keeps it running.
- **Permission prompts:** with the `cuff-code` plugin installed (step 2), a session on the
  computer that is about to ask for permission also sends the prompt to the watch, as a
  notification with **Allow** and **Deny**. The prompt stays on the computer too, and whichever you
  answer first counts. It travels over the phone connection and needs **Settings → Push new
  replies** on (it is by default) and notifications allowed for Cuff Code on the watch. See
  [Permission prompts](BRIDGE.md#permission-prompts) and
  [Permission requests](GUIDE.md#permission-requests).

## 9. Optional: a second claude.ai account

The bridge can use more than one claude.ai account at once, with nothing to switch: each project,
chat and usage figure uses the login of the account it belongs to. Sign the second account in to
its own folder once. The easy way is the bridge's setup page on the bridge computer (open it from
the tray icon or `node bridge/start.js --setup`): Add account opens the sign-in for you, in a private window of your default
browser where the bridge knows how, so claude.ai asks which account to use instead of approving the
one the browser is already signed in to. (On macOS and Linux it shows the command to run in a terminal
instead of opening a window.) By hand, then restart the bridge (or wait
up to ten minutes):

```powershell
$env:CLAUDE_CONFIG_DIR = "$env:USERPROFILE\.cuffcode\accounts\work"; claude auth login; Remove-Item Env:CLAUDE_CONFIG_DIR
```

Any folder under `~/.cuffcode/accounts` counts (or list folders in `CUFF_ACCOUNTS`,
separated by `;`). The bridge links each one's `projects`, `plugins`, `skills`, `agents` and
`commands` to `~/.claude`'s, and its `CLAUDE.md` and `settings.json` to the same files, so every
account has one history and this computer's setup. (A folder the login made for itself is set aside
as `<name>.own-<time>`, not deleted.)

If you switch accounts in the Claude desktop app, sign each account in to a folder of its own here.
The desktop app swaps the token in `~/.claude` when it switches, so `~/.claude` is not a fixed
account. With a folder per account, every account's chats run in its own folder, as background
chats you also see in that account's apps, whichever account the desktop app is on. On the watch, New chat then shows an Account row: tap it to pick which account
the chat starts on. Projects show their account's name. A project on the second account needs its
own Watch relay thread (step 5) for model changes and Stop, and its threads only answer while the
Claude app is signed in to that account.

## Chats on your phone and desktop

Nothing to set up: a Claude Code chat you start or continue from the watch runs as a background
session of Claude Code's own service with Remote Control on, so it also shows in the Claude mobile
app, the desktop app and claude.ai/code, under Claude's own title for it. Answer it anywhere; the
watch shows the same conversation. Chats you started before this convert on their next message
from the watch, keeping their history. Details are in
[BRIDGE.md](BRIDGE.md#chats-as-background-sessions-remote-control).

- It needs Claude Code 2.1.332 or later (`claude --version`), signed in with a Claude subscription.
- The chat's folder must be one Claude Code already trusts: a folder you have never opened in
  `claude` asks first, and there is no terminal to answer it. Run `claude` there once.
- A background session changes files only in a git worktree of its own (a copy of the repository
  under `.claude/worktrees/`), which it then merges or pushes. The chat stays on the watch
  meanwhile. To let watch chats edit your checkout directly, put
  `"worktree": {"bgIsolation": "none"}` in that repository's `.claude/settings.json`.
- Sessions left idle for a day are stopped (they show as offline in the apps) and start again
  with your next message. `CUFF_RC_IDLE_HOURS` in `config.json` changes the day.
- Quick chats run the older, watch-only way. Chats on a further account run as background sessions
  too, in that account's own folder ([step 9](#9-optional-a-second-claudeai-account)).
- To turn it off, put `"CUFF_RC": "0"` in `config.json` and restart the bridge: chats then
  run as the bridge's own headless processes, seen only on the watch, as before.

**Helper limits and worktrees in every session.** The cuff-code plugin (version 1.2.0 or later)
holds background helper agents to the watch's limits in the Claude app and terminals too; from
1.3.0 it also records when a session enters or leaves a git worktree, so the bridge keeps finding
its transcript (the session stays listed under its folder, and a chat restarts in its worktree).
Version 1.4.1 or later is needed for answering a session's question by tapping and for the hook to
check that the program it sends the token to is the bridge. From 1.5.0 the bridge it starts runs from
the main checkout when the plugin's folder is a linked git worktree. `claude plugin list` shows the
version.
Update it
with `claude plugin marketplace update cuff-code`, then
`claude plugin update cuff-code@cuff-code` (or install it as in step 2); sessions pick it up
when they next start.

## Releases (for maintainers)

Changes reach a release through the `staging` branch: pull requests are merged into `staging`, what is there is
tested as **release candidates**, and merging `staging` into `main` is the release
([Each release](#each-release) has the steps). A release is a draft GitHub release made by the **Release** workflow
(`.github/workflows/release.yml`) from a version tag, which the **Staging** workflow makes for you. It runs the tests, builds both apps signed with your release key, checks
the signatures, and attaches `watch-app-vX.Y.Z.apk`, `phone-app-vX.Y.Z.apk`, the bridge bundle
`bridge-bundle-vX.Y.Z.tar.gz` (the bridge without its tests, the plugin and the installer scripts, with a `VERSION`
file in it; `node bridge/bridge.js --update` installs it), `SHA256SUMS` (of those three), its signature
`SHA256SUMS.sig` and the two licence lists, with a signed [build attestation](#verifying-a-download) for the APKs and the bundle (only once the
repository is public: GitHub keeps attestations only for public repositories). It leaves the
release as a **draft**: nothing reaches users until you read it and publish it. It never runs for a
pull request.

**Once: make the key and give it to GitHub.**

1. Make the release keystore ([Signing key](#signing-key) has the `keytool` command) and keep a copy
   somewhere safe and outside the repository. If you lose it, nobody can update an installed app:
   everyone has to uninstall both apps.
2. Turn it into text. PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("cuff-code.jks")) | Set-Clipboard`;
   macOS or Linux: `base64 -w0 cuff-code.jks` (`base64 -i cuff-code.jks` on macOS).
3. On GitHub, in the repository's **Settings → Environments**, make an environment named `release`.
   Under it, turn on **Required reviewers** and add yourself (a release then waits for your click, and
   the secrets are given to no other job), and restrict **Deployment branches and tags** to the tag
   pattern `v*`.
4. In that environment add four **environment secrets** (not repository secrets):
   `RELEASE_KEYSTORE_BASE64` (the text from step 2), `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_ALIAS` (the
   alias you gave `keytool`) and `RELEASE_KEY_PASSWORD`. If one is missing the run stops before
   building anything; it never falls back to the debug key.
5. Optional but recommended: a repository **variable** (Settings → Secrets and variables → Actions →
   Variables) `RELEASE_CERT_SHA256` holding your certificate's SHA-256 fingerprint
   (`keytool -list -v -keystore cuff-code.jks`, the "SHA256:" line). When it is set, the run fails
   unless the APKs carry exactly that certificate.
6. Optional: a tag ruleset (Settings → Rules) so that only you can create `v*` tags. The workflow also
   refuses a tag whose commit is not on `main`.
7. Make the **update signing keys** (next section) before the first release: the run fails without them.

### The signing key (once)

`SHA256SUMS` is signed so that `bridge.js --update` installs a release only if you made it. It is signed **twice**: with an
Ed25519 key and with an ML-DSA-65 key, the post-quantum signature (a computer that could one day forge Ed25519
signatures is not expected to forge ML-DSA ones, and the other way round: an installed copy wants both to be good, so a
forger has to break both; see [Versions and updating](BRIDGE.md#versions-and-updating)). These are different from the APK
keystore. Their private halves live only in GitHub's secret store, in **one** secret that holds both. You do this once, on
your own computer, with **Node.js 24.6.0 or later** (the first with ML-DSA in `crypto`; `node -v` shows yours), and nothing is
ever generated or stored for you:

1. In a checkout of this repository, in a new branch, run `node scripts/make-release-key.js`. It writes the two **public**
   keys into `bridge/release-key.pub` (replacing the placeholder), and prints the two **private** keys once, on the screen
   only: they are not saved anywhere. (It refuses to run over existing keys unless you add `--add` or `--replace`.)
2. Copy both private keys as one piece: from the first `-----BEGIN PRIVATE KEY-----` to the last `-----END PRIVATE KEY-----`,
   both blocks included. On GitHub, in **Settings → Environments → release → Environment secrets**, add the secret
   `RELEASE_SIGNING_KEY` with that text as its value (the same environment as the four keystore secrets, so it too waits for
   your approval). Then clear the screen and the clipboard. Keep a copy in your password manager if you want one; if the
   keys are lost, make new ones with `--add` and sign the next release as in the rotation notes below.
3. Put the two fingerprints it printed into the "Release signing keys" tables of `README.md` and `SECURITY.md`
   (people checking a first download by hand compare them, and the release notes repeat them; the Release workflow
   refuses keys that are not listed there, and so do the bridge's tests). Commit `bridge/release-key.pub` with them,
   open a pull request and merge it **before** you tag a release. (A release is built from the tagged commit, and the
   bundle carries that file.)
4. That is all. The Release workflow now stops at once, before building anything, with a message that names the cause, if the
   secret is missing, if it lacks either key, if `bridge/release-key.pub` is still the placeholder, or if a key in the secret is not
   the private half of a key in that file. After building it signs `SHA256SUMS` with both keys (`scripts/sign-release.js`),
   checks the signatures against the file the way the updater will, and attaches `SHA256SUMS.sig` to the draft release.

Installed copies trust the keys in the `release-key.pub` they already have: the first time, the one in your clone or in the
bundle you [checked by hand](#verifying-a-download). A clone from before this step (the placeholder) cannot verify an
update: it needs `git pull` once, then `node bridge/bridge.js --update --switch-to-releases` works. The hybrid check is
enforced on Node.js 24.6.0 or later; someone updating on an older Node.js gets the Ed25519 check only, with a warning to
upgrade Node.js (and an install that has checked ML-DSA once refuses that from then on).

Every pull request runs the bridge part of this with throwaway keys (the Bridge workflow's `release-dry-run` job,
`node scripts/release-dry-run.js`): it builds the bundle twice and compares the bytes, makes keys with
`make-release-key.js`, signs with `sign-release.js` as the Release workflow does and verifies with
`verify-release.js` and the updater's rules. So a broken release path shows up before a tag.

**Replacing the keys (rotation).** Run `node scripts/make-release-key.js --add`: the file then lists both pairs. Merge it,
and **add the new private keys to the secret next to the old ones** (four blocks in all). Make one release: it is signed by both
pairs, installed copies verify the old signatures (they do not know the new keys yet, and ignore those), and the
bundle they install carries both pairs of public keys. After that release, remove the old private keys from the secret; later
releases are signed with the new pair only, which every copy that took that release trusts. When no installed copy is older than
that release, you may run `--replace` so the file lists the new pair alone.

### Each release

1. **Merge pull requests into `staging`.** The **Pull request** workflow (`.github/workflows/pull-request.yml`) fails
   one aimed at `main` (unless it is `staging` itself, or labelled `hotfix`), and one whose branch or labels do not
   say what it is. After each merge the **Staging** workflow (`.github/workflows/staging.yml`) works out the next
   release's version and says it in the run's summary: the last release, raised by the highest change merged since
   (`node scripts/next-version.js`):

   | The pull request is | The next release is |
   | --- | --- |
   | a `feature` (its branch is `<user>/feature/...`) | a minor release, `2.1.3` to `2.2.0` |
   | a `fix` or a `refactor` | a patch release, `2.1.3` to `2.1.4` |
   | `docs`, `test` or `chore` | nothing of its own: it goes out with the next release |
   | labelled `breaking` | a major release, `2.1.3` to `3.0.0`, whatever its type |

   A label named as a type (`feature`, `fix`, ...) says the type when the branch's name does not. Nobody bumps the
   version in a pull request; a `VERSION` on `staging` that you wrote by hand and that is already higher is kept.
2. **Cut a release candidate** when you want to test what is on `staging` as a whole: **Actions → Staging → Run
   workflow**, on the `staging` branch. It writes the version to `VERSION` and `.claude-plugin/plugin.json` on
   `staging` if they do not say it yet (one commit, "Version 2.2.0"), tags `staging` `v2.2.0-rc.1` (then `-rc.2`, and
   so on; the count starts again if a later merge raises the version) and starts the Release workflow on the tag.
   The candidate is built, signed and checked exactly as a release is, with the version it is a candidate for (the
   apps say `2.2.0`; the file names, and the bridge in its log and on its setup page, say `2.2.0-rc.1`: the bundle
   carries a `CANDIDATE` file beside `VERSION`), and is **published as a pre-release**, which nobody gets who did not
   ask: `bridge.js --update` and the plugin `cuff-code` take full releases only. To test it, install it as a new user
   would, with `--pre` ([Quick start](#quick-start)): `node bridge\bridge.js --update --pre` takes the newest
   candidate, and the plugin entry `cuff-code-pre` follows the `prerelease` branch, which the Release workflow moves
   to each candidate. Fix with more pull requests into `staging`, and cut another. Old pre-releases can be deleted
   from the releases page once the release is out.
3. **Write the release's notes**, `docs/releases/2.2.0.md`, in a pull request into `staging`: what is new, and
   first what someone must do before updating, if anything. Every release has them: they open the release's page
   (and its candidates'), above the signing keys and GitHub's list of changes. The Release workflow refuses a
   release whose version has none, and so does the release dry run on the staging-to-main pull request.
4. **Release: merge `staging` into `main`** with a pull request, as a **merge commit** (not squashed or rebased, so
   that `main` contains `staging` and the next release starts from it). The Staging workflow then tags `main`
   `v2.2.0`, starts the Release workflow on the tag and moves `staging` up to `main`. A tag by hand still works
   (`git tag v2.2.0 && git push origin v2.2.0`): it must be `v` and the version in `VERSION`, on a commit of `main`,
   and newer than the last release (`versionCode` is `major×10000 + minor×100 + patch`, so each release must be a
   higher number than the last).

   A **hotfix** for what is released, when `staging` already holds other things: a pull request into `main` labelled
   `hotfix` that raises `VERSION` and the plugin's version itself (a patch). Afterwards merge `main` into `staging`
   with a pull request, since `staging` can then no longer be moved up by itself.

5. Open the run under **Actions → Release** and approve the `release` environment when it asks.
   When it ends, the release is waiting under **Releases** as a draft, with the generated release notes and
   `SHA256SUMS.sig`; its notes start with the signing keys' fingerprints and the commands to check the files by hand.
   Read it, download one APK and [verify it](#verifying-a-download) if you like, then publish
   (`bridge.js --update` sees only published releases).
6. Publishing starts the **Publish** workflow (`.github/workflows/publish.yml`), which moves the `release` branch to the
   tag (a fast-forward, never forced, only to a newer version on `main`). The plugin's marketplace takes the plugin from
   that branch, so this is the moment plugin users can update to it. The first publish makes the branch; until then,
   installing the plugin from the marketplace fails, so publish the first release soon after this is merged (or push
   `release` once by hand to a commit of `main` you trust). Protect the branch (Settings → Branches: no deletion, no force
   push) and let only the workflow and you push to it.
7. If a run fails, the message names the reason (missing secret, wrong password, tag not on `main`, a version not newer
   than the last release, fingerprints not published,
   two different certificates, a debug certificate, no update signing keys or a placeholder public key file). Fix it and run the workflow again on the same tag:
   **Actions → Release → Run workflow**, choosing the tag (not a branch) under "Use workflow from". Delete
   a draft you do not want first; a second run for a tag that already has a release stops.

A plain local build gets its version from the same `VERSION` file (`versionCode` worked out from it), so a
local APK and a release of the same commit carry the same version. To try the release build on your own machine,
set the four `CUFF_*` variables of the [Signing key](#signing-key) section and run
`./gradlew assembleRelease`; the release workflow passes `-PappVersionName=1.2.0 -PappVersionCode=10200` explicitly
(that wins over `VERSION`, and the workflow has already checked they are the same).

## Updating

The apps, the bridge and the plugin share [one version](BRIDGE.md#versions-and-updating), and a release ships all of
them. The phone app tells you, when it pairs the watch, if the bridge is not its version.

**The bridge, from a release** (what to use unless you develop it):

```powershell
node "$env:LOCALAPPDATA\cuff-code\start.js" --update
```

(The same as `node bridge\bridge.js --update` run from any copy of the release, or `.\start.ps1 -Update` in the install
folder. With this option the bridge runs the updater and exits; it starts no second server.) It downloads the newest
release's bridge bundle and `SHA256SUMS` with its signature, **checks the signatures** against the keys of the copy that is
installed (Ed25519 always; the post-quantum ML-DSA one too, enforced, on Node.js 24.6.0 or later) and refuses without
good ones, checks the bundle against `SHA256SUMS`, unpacks it next to the older versions, switches to it, restarts the
bridge and **checks that it answers**; if it does not within about 15 seconds, it goes back to the version before by
itself. No account or token is needed. `--check-update` only says what is newer, `--version 1.2.0` picks a release, and
`--rollback` goes back to the version before. The dictation setup is shared by all versions and kept. How it works,
where it keeps the versions and what it checks: [Versions and updating](BRIDGE.md#versions-and-updating).

**The bridge, from a git checkout** (the developer setup: `install.ps1` run from a clone). To move it over to releases
instead (the logon task and the dictation setup move with it): `node bridge\bridge.js --update --switch-to-releases`
([what it does](BRIDGE.md#versions-and-updating)). Otherwise:

```powershell
git pull
```

```powershell
.\bridge\start.ps1 -Restart
```

(`node bridge/start.js --restart` on macOS or Linux. `bridge.js --update` in a checkout says to use git and does nothing.)

If you set up dictation or the computer voice with the installer, run it again with the same `-Dictation`
or `-Tts` after an update: it notices a changed package list or voice-server version and updates only
what differs, and does nothing if it is current (for a release install, run the new version's installer, in
`%LOCALAPPDATA%\cuff-code\versions\X.Y.Z`).

**The plugin** follows releases on its own: after a release is published, `claude plugin marketplace update cuff-code`
and `claude plugin update cuff-code@cuff-code` bring it ([step 2](#2-start-the-bridge-with-claude)). If sessions that
are already running should use the new hooks, `node bridge\restart-sessions.js` restarts Claude Code's background
services and sessions, which is a bigger step than the update needs
([what it does](BRIDGE.md#restarting-the-background-sessions)).

For the apps, install the release's new APKs (or build again, step 3) the same way as the first time
([step 4](#4-install-and-pair)). Installing over the old app keeps its saved bridge address and
token, so there is usually nothing to pair again (the move to https below is the exception); the watch
app is the one that needs adb or an installer app again. When the plugin's version has changed, update it too ([Helper limits in every session](#chats-on-your-phone-and-desktop)).

### Updating to https on the home network

Bridges from before this change answered the phone and watch in plain http; now the network gets
https, with the bridge's own certificate. What to do, once:

1. Update the bridge and restart it (above). On its first start it makes its key and certificate,
   and says so in its log. The setup page, the plugin's hook and the tray icon still use
   `http://localhost:8477`, and the port and firewall rule stay the same (https and http share the
   port). A route of your own that sent plain http to the bridge (a tunnel or proxy pointed at
   `http://localhost:8477`) has to pass https through to it instead (TCP passthrough to
   `localhost:8477`): the bridge no longer serves the phone and watch in plain http, even there.
2. Install the new phone and watch apps (they know how to hold the bridge to its key; older ones
   don't).
3. Change the token. Until they were updated, the old apps sent it in plain http with every request,
   and with the first one after the bridge's update too (which the bridge refuses unread, but which
   crossed the network all the same). Delete `token` in the bridge's folder
   (`%USERPROFILE%\.cuffcode\token`, `~/.cuffcode/token`) and restart the bridge: it makes a new
   one, and the pairing code in the next step carries it. (If you set `CUFF_TOKEN` yourself, change
   it there.) The setup page reminds you under **Checks** when it has seen a plain-http request
   from another machine.
4. Pair again, whatever address you used before (this computer's, or a route of your own): on the
   setup page press **Show pairing code** (its address now starts with `https://`, and it holds the
   pin) and scan it with the phone app ([Pair the watch](#pair-the-watch-no-adb)), or run
   `pair.ps1 -PairOnly`. Until then the new watch app shows **Not paired** under **Settings →
   Bridge setup** and asks the bridge nothing.

Old apps that have not been updated get "The bridge uses https now: pair the watch again" from the
bridge, and the setup page's Checks show which address asked. They send their token in plain http
with that one request, as they did with every request before; the bridge does not read it, but it
has crossed the network, which is why step 3 changes it. There is no setting to keep plain http for
them: update the apps, change the token and pair again.

A paired phone stays paired from then on: the certificate is renewed with the same key, and a new key
is made only when `tls-key.pem` is gone (deleted, or a new state folder), which needs pairing again.
A key file that holds no usable key (damaged) is set aside as `tls-key.pem.bad-<time>` and a new key
made; the bridge's log and the setup page then say that every phone and watch has to pair again.

## When something is wrong

| What you see | What to check |
| --- | --- |
| Not sure what is wrong | Run `node bridge\start.js --doctor` (or `.\doctor.ps1`): one line per check, with what to do. |
| "Phone can't reach the bridge" or a timeout | Is the bridge running (`.\bridge\start.ps1`)? Does it listen on your network (the installer's `-Lan`, or `CUFF_HOST` set to `0.0.0.0` or this computer's address)? Is the phone on your Wi-Fi or its tunnel? Did the computer's address change (pair again: [scan the code](#pair-the-watch-no-adb))? Does the firewall allow Node.js ([What each system needs](#what-each-system-needs))? |
| "Can't reach the Cuff Code app on the phone" | Open Cuff Code on the phone once; exempt it from battery saver. Both apps must come from the same build. |
| "Bad token" | Pair again: show the code on the setup page and scan it ([Pair the watch](#pair-the-watch-no-adb)). |
| Scan pairing code: "The bridge refused the token" | The code on the page is out of date (the token changed): press Show pairing code again and scan the new one. |
| "The bridge uses https now: pair the watch again" | The phone and watch were paired before the bridge used https. Pair again ([Updating to https on the home network](#updating-to-https-on-the-home-network)). |
| "This is not the bridge you paired with" or "Not paired: whatever answered ... is not the bridge in the code" | Something answered at the bridge's address with a different https key: another computer that took the address, something on the network in the way, or a route of your own (a tunnel or proxy) that answers https itself instead of passing it through to the bridge. The token was not sent. If the bridge's key was made again (its `tls-key.pem` deleted, a new state folder), pair again; for a route of your own, make it pass https through to `localhost:8477` (TCP passthrough); otherwise find out what answers at that address. |
| Setup page, Checks: "No https: could not read the https key ..." | `tls-key.pem` is there but the bridge could not read it (a virus scan or backup holding it, access denied). The bridge left it as it is and runs without https, so the phone and watch can't reach it. Let whatever holds the file finish (or exclude the bridge's folder from it) and restart the bridge: the same key, so nothing has to pair again. |
| Setup page, Checks: "The https key file held no usable key ..." | `tls-key.pem` was damaged, so the bridge set it aside (`tls-key.pem.bad-<time>`) and made a new key. Pair the watch again ([Pair the watch](#pair-the-watch-no-adb)). |
| Watch: "Not paired: that needs the bridge's pairing link" after an adb command | The command is from an older setup page or `pair.ps1` (it sent the address, token and pin on their own). Copy the command from the setup page again, or update and run `pair.ps1`. |
| The watch's Bridge setup says "Not paired" or "Paired before the bridge used https" | Pair with the code on the setup page ([Pair the watch](#pair-the-watch-no-adb)) or `pair.ps1`. Nothing can be typed on the watch. |
| Pairing link: "That code is from a bridge that did not use https yet" | Update the bridge, restart it, and scan the new code (its address starts with `https://`). |
| Scan pairing code: "The phone can't reach ..." | The address in the code is not one the phone reaches. Pick another address on the setup page, check `CUFF_HOST` is `0.0.0.0`, and that the phone is on your Wi-Fi or its tunnel. Pairing still goes ahead, so this may only mean the phone is away from home. |
| Scan pairing code: "No watch is connected" or "did not answer" | The watch is not connected to the phone (Bluetooth, the Wear OS app), or the watch app is not installed, or it is from a different build than the phone app ([step 3](#3-get-the-apps)). |
| Scan pairing code: "The scanner could not start" | Google's scanner needs Play services. Paste the pairing link instead ([Pair the watch](#pair-the-watch-no-adb)). |
| The bridge does not start with Claude | `claude plugin list` should show `cuff-code` enabled. Look at `%USERPROFILE%\.cuffcode\bridge.log` and `bridge.err.log`. |
| A project can't be messaged ("other account") | The bridge's `claude` CLI is signed in to a different claude.ai account than the project. |
| A model switch or Stop is declined | The relay thread has no rule, or predates it: see step 5. |
| A permission prompt never reaches the watch | Is the `cuff-code` plugin installed and enabled (`claude plugin list`)? Is **Push new replies** on, and the phone connected? The session may have been started before the plugin was installed: sessions pick hooks up when they start. |
| Dictation keeps falling back to the watch's own recogniser (it does that by itself when the computer is not ready or cannot be reached), or says the speech server did not start | **Settings → Dictation** on the watch is **Computer**? (**Watch** always uses the watch's recogniser.) `bridge\stt\.venv` (a release install: `%LOCALAPPDATA%\cuff-code\stt\.venv`) exists (step 6)? `--doctor` says where it looks. The first start downloads models and can take a minute. `%USERPROFILE%\.cuffcode\stt.log` shows each pass. |
| Voice match drops your words, or lets others in | **Settings → Match strictness**: looser or stricter. `stt.log` shows each score. |
| "Not sent: Session … can't be opened from one of its own commands" | A bridge from before the fix was started from inside that chat. Update (`git pull`) and restart the bridge (`.\bridge\start.ps1 -Restart`). |
| A chat vanished from the watch while Claude edits files | A bridge from before the worktree fix: update and restart it. The chat comes back when it leaves its worktree either way. |
| Replies stop being read aloud, and the chat stays *Working…*, while Claude has a helper running in the background (`bridge.log` shows "message queued mid-turn" for each message and no "done") | A bridge from before the fix, which waited for every helper to finish. Update (`git pull`) and restart the bridge (`node bridge/start.js --restart`). A reply is now read once Claude's own turn ends, and the helpers show as working under Helpers. |
| "Still finishing what it started" or "open in a terminal or an app" | The chat's old process is still at work, or the chat is open elsewhere; it takes messages again when that is done. |
| The computer voice never starts | `wsl -l -v` should list `tontaube`; the bridge log says why a start failed. Without a working graphics card the default *Natural* voice is replaced by Flash after `CUFF_TTS_LOAD_SEC`: pick Flash or Natural (CPU) in **Settings → Computer voice** to skip the wait. |
| No reply notification | It needs the phone connection and notifications allowed for Cuff Code on the watch. Battery saver on the phone can delay it. |
| `adb` loses the watch | Wireless debugging turns off when the watch sleeps or leaves Wi-Fi: turn it on again and `adb connect`. Only installing the watch app needs it; pairing does not. |
