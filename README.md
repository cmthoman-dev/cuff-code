# Cuff Code

**Claude Code on your wrist.**

> **Unofficial:** not affiliated with or endorsed by Anthropic. "Claude" and "Claude Code" are
> trademarks of Anthropic, used here only to say what Cuff Code works with. You need your own Claude Code
> and Anthropic account.

Cuff Code puts your Claude Code sessions on your wrist (it was called Claude Watch before version 2.0.0; if you are upgrading, see [Upgrading from Claude Watch](docs/SETUP.md#upgrading-from-claude-watch)). On a Wear OS watch you see your
projects and sessions, read what Claude wrote, reply by voice or keyboard, answer its questions with
a tap, and allow or deny permission prompts, while Claude Code keeps running on your own computer.

<p>
<img src="docs/guide/annotated/home.png" width="220" alt="Home: your sessions on the watch">
<img src="docs/guide/annotated/chat-reply.png" width="220" alt="A chat">
<img src="docs/guide/annotated/dictation-listening.png" width="220" alt="Dictation: your words as you speak">
</p>

```
Watch app ──Bluetooth──► phone relay ──home Wi-Fi, or a tunnel home──► bridge ──► claude CLI
```

## Who it is for

You use Claude Code on a computer, you own a Wear OS watch, and you would like to check on a long
job, answer its question or dictate the next instruction without walking back to the desk. Cuff Code is a
one-person open-source project: Windows is where it's built and tested; see [Status](#status) for
what's rough.

## What it does

- **Chats and sessions:** continue your Claude Code and Claude desktop sessions, start a quick chat or a
  new Claude Code session in a folder, message a Claude Project's coordinator. Chats started from the
  watch also show in the Claude mobile and desktop apps.
- **Questions and permissions:** when Claude stops to ask you something, tap an option on the watch
  (coordinator questions show as cards, one at a time), and get a notification that you are wanted.
  Permission prompts from a session on the computer arrive as notifications with Allow and Deny.
- **Voice:** dictate on your computer's speech server (on the CPU by default) with Voice match, so people
  nearby are not written down; voice mode reads replies aloud and opens the microphone for your answer.
- **At a glance:** a tile for your latest chats whose title shows how many need you or are working, and
  rings for weekly usage and the context window.
- **Control:** stop a turn, switch a session's model and effort, compact, rename and archive chats, hold
  background helpers to limits, use more than one claude.ai account.
- **Open source:** Settings, About, Licences on the watch lists the libraries it is built from.

Every screen is shown in the [user guide](docs/GUIDE.md). Not included: chats from the claude.ai
chat app and the contents of cloud sessions (Anthropic has no public API for reading those).

## Requirements

- A computer that stays on, with [Claude Code](https://claude.com/claude-code) signed in, [Node.js](https://nodejs.org/en/download)
  18 or later (a current long-term-support release is the better choice) and [git](https://git-scm.com/downloads).
  **Windows 10 or 11 is what it is built and used on.** macOS and Linux are untested: the bridge is
  plain Node and should run, `install.sh` and the plugin's hooks have only been tried under Git Bash.
- A Wear OS watch (the project is used on Wear OS 3 or later) paired with an Android phone that has
  Google Play services.
- For dictation, [Python 3.12](https://www.python.org/downloads/); for the natural computer voice,
  [WSL 2](https://learn.microsoft.com/windows/wsl/install). Both are optional, and the speech models
  are downloaded by you from their publishers ([licences](docs/MODELS.md); the natural voice's weights
  are non-commercial).

## Install

Full steps, with the optional extras, are in **[docs/SETUP.md](docs/SETUP.md)**. In short:

1. **Get the apps** from the [Releases](https://github.com/cmthoman-dev/cuff-code/releases)
   page: the watch app and the phone app APKs and a `SHA256SUMS` file
   ([check them first](docs/SETUP.md#verifying-a-download)). Or build them: `.\gradlew.bat assembleRelease`.
2. **Set up the computer.** Clone this repository and run the installer, which asks before each step
   (`-WhatIf` shows them all without changing anything):

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Lan
   ```

   By default the bridge listens on this computer only; **`-Lan` lets your phone reach it over your home
   network**, which pairing a phone needs (it makes a firewall rule limited to that network; the bridge speaks
   plain HTTP, so use it only on a network you trust). `-Dictation` and `-Tts` add the speech servers.
   Check the result any time with `node bridge/start.js --doctor`; `.\uninstall.ps1` removes it again.
3. **Install the phone app** by opening its APK on the phone, and **the watch app** over wireless
   debugging, the one step that needs the watch's Developer options because Wear OS cannot open an APK
   itself ([options](docs/SETUP.md#4-install-and-pair)).
4. **Pair:** open the setup page on the computer (`node bridge/start.js --setup`), press **Show pairing
   code**, and scan it from the phone app. No adb is needed.
5. **Keep the bridge running.** The installer starts it once, and **nothing restarts it after a reboot**
   unless you add the `cuff-code` plugin (it starts the bridge with each Claude session and sends
   permission prompts to the watch) or a logon task ([step 2](docs/SETUP.md#2-start-the-bridge-with-claude)).
   The plugin is untested on macOS and Linux.

## Status

Beta, from one developer, used on one setup (a Windows computer, one watch, one phone). The install and
pairing paths are new and have not been tried on many devices ([note](docs/SETUP.md#4-install-and-pair)).
The apps are not in the Play Store. Wear OS 2 watches, macOS and Linux are untested. The bridge uses plain HTTP
on your network, so keep it to a network you trust, or go through a TLS tunnel.

## Privacy and honesty

No telemetry. Your voice goes to your computer, not to a cloud service, and is not stored. Only the computer
talks to the internet, through Claude Code. The one exception to know about: the bridge reads the Claude
CLI's saved login token, on your computer only, for three read requests (usage figures) to Anthropic
endpoints that are not documented public APIs and may change ([what and why](docs/PRIVACY.md#the-claude-clis-saved-login);
read Anthropic's [Commercial](https://www.anthropic.com/legal/commercial-terms) and
[Consumer](https://www.anthropic.com/legal/consumer-terms) terms yourself). Everything it keeps, and how to delete it:
[docs/PRIVACY.md](docs/PRIVACY.md).

## Documentation

| | |
| --- | --- |
| [docs/GUIDE.md](docs/GUIDE.md) | A tour of every screen, with annotated pictures. |
| [docs/SETUP.md](docs/SETUP.md) | Setup from scratch, the optional extras, updating, and what to check when something is wrong. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the watch, phone, bridge and speech servers fit together, with diagrams. |
| [docs/BRIDGE.md](docs/BRIDGE.md) | Starting and stopping the bridge, its settings, the plugin's hooks and the files it keeps. |
| [docs/MODELS.md](docs/MODELS.md) | The speech models: sources, licences, restrictions and credit lines. |
| [docs/PRIVACY.md](docs/PRIVACY.md) | What is kept where, what leaves your computer and phone, and how to delete it all. |
| [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) | Third-party components and their licences. |

## Contributing, support and security

Questions and bugs: [open an issue](https://github.com/cmthoman-dev/cuff-code/issues) (the bug form asks for the
output of `node bridge/start.js --doctor`). How to build and test, and what a change needs:
[CONTRIBUTING.md](CONTRIBUTING.md). A vulnerability: [SECURITY.md](SECURITY.md); please do not file it as a
public issue. CI builds both apps and runs the bridge's tests on Node 18 and 26, on every push and pull request.

## Licence

Cuff Code's own code is under the [Apache License 2.0](LICENSE); [NOTICE](NOTICE) carries the notices that licence
asks to be kept. It builds on other people's work, listed with publisher and licence in
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md), and the speech models you download have their own terms
([docs/MODELS.md](docs/MODELS.md)).
