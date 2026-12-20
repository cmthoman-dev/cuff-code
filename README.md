<img src="docs/guide/icon.svg" width="112" align="right" alt="The Cuff Code icon: a watch with a speech bubble on its screen">

# Cuff Code

Use Claude Code, OpenAI Codex, or Google Antigravity from your Wear OS watch.

Start a chat while you're away from your desk, dictate a reply, or check what a background task is doing.
Your computer runs the session. The Android phone app connects your watch to the bridge on that computer.

[Set up Codex](docs/OPENAI.md), [set up Google Antigravity](docs/GEMINI.md), or [get started with Claude Code](docs/SETUP.md#quick-start). You can use all three on the same watch.

> Cuff Code is an independent project. None of Anthropic, OpenAI, or Google endorses it. You need an account for each provider you use.

<a href="https://cmthoman-dev.github.io/cuff-code/demo/"><img src="https://cmthoman-dev.github.io/cuff-code/demo/poster.jpg" width="680" alt="Watch the four-minute demo video"></a>

**[Watch the demo](https://cmthoman-dev.github.io/cuff-code/demo/)** (four minutes, with sound). More on the
[website](https://cmthoman-dev.github.io/cuff-code/).

<p>
<img src="docs/guide/annotated/home.png" width="220" alt="Home: your sessions on the watch">
<img src="docs/guide/annotated/chat-reply.png" width="220" alt="A chat">
<img src="docs/guide/annotated/dictation-listening.png" width="220" alt="Dictation: your words as you speak">
</p>

## What it does

- Start a chat in a folder or return to an existing session.
- Change the model or effort, stop a turn, or compact, rename or archive a chat.
- Dictate on your watch or use your computer for speech recognition. You can also listen to replies.
- Turn on conversation mode for hands-free replies. When a reply finishes playing, the microphone opens for your answer.
- Check your weekly usage and see how much context a chat has left.
- Switch between Claude and ChatGPT accounts.
- Choose from six colour themes in Settings.

Chats from the claude.ai chat app are not included, because Anthropic has no public API for reading
them. Every screen is covered in the [user guide](docs/GUIDE.md).

## Requirements

- Windows 10 or 11. The project is built and tested there. macOS and Linux are untested: the bridge is
  plain Node.js and should run, but `install.sh` and the plugin's hooks have only been tried under Git Bash.
- [Claude Code](https://claude.com/claude-code), [Codex CLI](https://developers.openai.com/codex/cli/), or both. Install and sign in before setup.
- [Node.js](https://nodejs.org/en/download) 18 or later (use a current LTS release) and
  [git](https://git-scm.com/downloads).
- A Wear OS watch, paired with an Android phone that has Google Play services. It is used on Wear OS 3
  and later.
- For dictation, [Python 3.12](https://www.python.org/downloads/). For the computer voice,
  [WSL 2](https://learn.microsoft.com/windows/wsl/install). Both are optional. You download the speech
  models yourself; their licences are in [docs/MODELS.md](docs/MODELS.md).

## Install

For detailed instructions, see the [setup guide](docs/SETUP.md).

1. Download the watch and phone APKs from the
   [Releases](https://github.com/cmthoman-dev/cuff-code/releases) page, and check them against
   `SHA256SUMS` ([how](docs/SETUP.md#verifying-a-download)). You can build them instead with
   `.\gradlew.bat assembleRelease`.
2. Download the bridge bundle `bridge-bundle-vX.Y.Z.tar.gz` from the same release,
   [check its signatures](docs/SETUP.md#verifying-a-download), unpack it and install it with
   `node cuff-code-bridge-X.Y.Z\bridge\bridge.js --update` (it installs into `%LOCALAPPDATA%\cuff-code`).
   Then run the installer from there. It asks its questions once at the start, shows the plan, and then
   sets everything up without stopping (`-WhatIf` shows the plan and changes nothing):

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\cuff-code\versions\X.Y.Z\install.ps1"
   ```

   When prompted, allow connections from your home network so your phone can reach the
   bridge. Otherwise, only your computer can connect. The apps use HTTPS and verify the
   key in the pairing code. Choose your providers, startup options and speech tools during setup.
   Run `node bridge/start.js --doctor` from the installed version’s folder to check the
   installation, or `.\uninstall.ps1` to remove it.
3. Open the phone APK on your phone. Wear OS can’t open APKs directly, so
   [install the watch app over wireless debugging](docs/SETUP.md#4-install-and-pair).
4. Run `node "$env:LOCALAPPDATA\cuff-code\start.js" --setup` from PowerShell.
   If you cloned the repository, run `node bridge/start.js --setup` instead.
   Click **Show pairing code** and scan it with Cuff Code on your phone.

**Updating from a release**

Run `node "$env:LOCALAPPDATA\cuff-code\start.js" --update`. The updater checks the
release signatures and checksum, installs the bridge and restarts it. If the bridge doesn’t
respond, the updater restores the previous version. Use `--check-update` to check without
installing or `--rollback` to restore the previous version yourself.

Node.js 24.6.0 and later require both Ed25519 and ML-DSA-65 signatures on the release
checksums. Older versions verify Ed25519 alone and display a warning.

Install the matching watch and phone APKs. The plugin updates automatically.
See [Versions and updating](docs/BRIDGE.md#versions-and-updating) for details.

**Updating a Git checkout**

Run `git pull`. To switch to release updates, run
`node bridge/bridge.js --update --switch-to-releases`.

### Release signing keys

The release workflow signs `SHA256SUMS` with both keys below. Before your first install,
[verify the download](docs/SETUP.md#verifying-a-download) and compare these fingerprints
with [SECURITY.md](SECURITY.md) and the release notes. All three should match.

Each fingerprint is the SHA-256 hash of the [public key](bridge/release-key.pub) in SPKI
format. The first 16 hexadecimal digits form the key ID.

| Key | ID | SHA-256 fingerprint |
| --- | --- | --- |
| Ed25519 | `f8e84a18fb026548` | `f8e84a18fb026548e7cc6bf976f61695e75c6efba7df6c88f6d58edd18f1e57b` |
| ML-DSA-65 | `98e73aa225bbfb2f` | `98e73aa225bbfb2f601f132153dfde4ba2a9a7b534f3b0272cc534397c990b79` |

To start the bridge automatically, choose Windows sign-in, the [Codex startup plugin](docs/OPENAI.md#start-the-bridge-automatically), or the [Claude plugin](docs/SETUP.md#2-start-the-bridge-with-claude). You can combine these options.

## How it works

```
Watch app → phone relay → bridge → Claude Code or Codex CLI
```

The phone relays requests over HTTPS using the bridge key saved during pairing. The bridge uses the local CLI for the selected provider.
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the details.

## Privacy

Cuff Code has no telemetry. Your chosen provider processes the messages you send. If you enable Codex,
paired watches and approved MCP readers can see local Codex chats. The MCP server is optional.
For Claude usage figures, the bridge uses the Claude CLI login on your computer. Those endpoints are not documented public APIs and may change. Read Anthropic's
[Commercial](https://www.anthropic.com/legal/commercial-terms) and
[Consumer](https://www.anthropic.com/legal/consumer-terms) terms to see how they apply to you.
[docs/PRIVACY.md](docs/PRIVACY.md) lists what is kept and how to delete it
([the saved login](docs/PRIVACY.md#the-claude-clis-saved-login)).

## Status

This is a beta from one developer, built and tested on one setup: Windows 11, a Pixel 9 Pro XL and a
Pixel Watch 4. Much of it was developed through the app itself: each version was used from the watch to
work with Claude Code on the next. The install and pairing steps have not been tried on many devices. The apps are not in the Play Store. Wear OS 2
watches, macOS and Linux are untested. Between the phone (or watch) and the bridge the traffic is https,
held to the bridge's own key by the pairing code; a phone paired before that has to be paired again
([what changes](docs/SETUP.md#updating-to-https-on-the-home-network)).

## More

- [docs/GUIDE.md](docs/GUIDE.md): every screen, with annotated pictures
- [docs/SETUP.md](docs/SETUP.md): setup, optional extras, updating and troubleshooting
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the parts fit together
- [docs/BRIDGE.md](docs/BRIDGE.md): running the bridge, its settings and the plugin's hooks
- [ChatGPT and Codex](docs/OPENAI.md) for two-way messages with Claude and local Codex chats on the watch and phone
- [Google Antigravity and Gemini](docs/GEMINI.md) for local Antigravity/Gemini chats on the watch and phone and two-way messages across accounts
- [docs/MCP.md](docs/MCP.md): the optional MCP server for Claude, ChatGPT, Codex and Antigravity (read-only, unless you give
  it the write tools)
- [docs/MODELS.md](docs/MODELS.md): speech model sources and licences
- [docs/PRIVACY.md](docs/PRIVACY.md): what is stored and what leaves your devices

Bugs and questions go in [issues](https://github.com/cmthoman-dev/cuff-code/issues); the bug form asks for
the output of `node bridge/start.js --doctor`. To build and test, see [CONTRIBUTING.md](CONTRIBUTING.md).
Report a vulnerability as described in [SECURITY.md](SECURITY.md), not as a public issue.

Cuff Code is under the [Apache License 2.0](LICENSE) (see also [NOTICE](NOTICE)). The libraries it uses are
listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md), and the speech models have their own terms.
