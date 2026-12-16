<img src="docs/guide/icon.svg" width="112" align="right" alt="The Cuff Code icon: a watch with a speech bubble on its screen">

# Cuff Code

Claude Code on your wrist.

> **Unofficial.** Cuff Code is not affiliated with or endorsed by Anthropic. "Claude" and "Claude Code"
> are Anthropic's trademarks, used here only to say what it works with. You need your own Claude Code
> and Anthropic account.

A Wear OS watch app, an Android phone app and a bridge on your computer let you work with Claude Code
sessions from your wrist. Claude Code keeps running on the computer, and you build conversationally on
the go: talk a change through with Claude, then answer its questions and prompts as it works. The
watch lists your projects and sessions, shows what Claude wrote, takes a reply by voice or keyboard, shows
Claude's questions as options you tap, and lets you allow or deny a permission prompt. A tile shows your
latest chats. The watch has six colour themes, chosen in Settings.

<a href="https://cmthoman-dev.github.io/cuff-code/demo/"><img src="https://cmthoman-dev.github.io/cuff-code/demo/poster.jpg" width="680" alt="Watch the four-minute demo video"></a>

**[Watch the demo](https://cmthoman-dev.github.io/cuff-code/demo/)** (four minutes, with sound). More on the
[website](https://cmthoman-dev.github.io/cuff-code/).

<p>
<img src="docs/guide/annotated/home.png" width="220" alt="Home: your sessions on the watch">
<img src="docs/guide/annotated/chat-reply.png" width="220" alt="A chat">
<img src="docs/guide/annotated/dictation-listening.png" width="220" alt="Dictation: your words as you speak">
</p>

## What it does

Beyond reading and replying, you can:

- start a chat, or a new Claude Code session in a folder
- stop a turn, switch a session's model and effort, compact, rename or archive it
- dictate on the watch, or to a speech server on your computer (it runs on the CPU), and have replies read aloud
- conversation mode: replies are read aloud and the microphone opens by itself for your answer, so you can talk back and forth hands-free
- check weekly usage and the context window
- use more than one claude.ai account

Chats from the claude.ai chat app are not included, because Anthropic has no public API for reading
them. Every screen is covered in the [user guide](docs/GUIDE.md).

## Requirements

- Windows 10 or 11. The project is built and tested there. macOS and Linux are untested: the bridge is
  plain Node.js and should run, but `install.sh` and the plugin's hooks have only been tried under Git Bash.
- [Claude Code](https://claude.com/claude-code), installed first and signed in. It does not come with Cuff Code.
- [Node.js](https://nodejs.org/en/download) 18 or later (use a current LTS release) and
  [git](https://git-scm.com/downloads).
- A Wear OS watch, paired with an Android phone that has Google Play services. It is used on Wear OS 3
  and later.
- For dictation, [Python 3.12](https://www.python.org/downloads/). For the computer voice,
  [WSL 2](https://learn.microsoft.com/windows/wsl/install). Both are optional. You download the speech
  models yourself; their licences are in [docs/MODELS.md](docs/MODELS.md).

## Install

[docs/SETUP.md](docs/SETUP.md) has the full steps. In outline:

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

   To pair a phone, answer that your home network may reach the bridge; otherwise it listens on
   this computer only. The network gets https only, with the bridge's own certificate, whose key the
   pairing code pins. The same questions add the Claude Code plugin and the two speech servers.
   `node bridge/start.js --doctor` checks the result, and `.\uninstall.ps1` removes it.
3. Open the phone APK on the phone. Install the watch app over wireless debugging, because Wear OS
   cannot open an APK ([steps](docs/SETUP.md#4-install-and-pair)).
4. Run `node "$env:LOCALAPPDATA\cuff-code\start.js" --setup` (from a clone: `node bridge/start.js --setup`), press
   Show pairing code, and scan the code with the phone app.

Updating: `node "$env:LOCALAPPDATA\cuff-code\start.js" --update` downloads the newest release's bridge, checks its
signatures (Ed25519 and the post-quantum ML-DSA-65, both over the release's checksums, made by the release workflow;
the hybrid check is enforced on Node.js 24.6.0 or later, and an older Node.js gets Ed25519 alone and a warning) and
the checksum, installs it, restarts the bridge and checks it answers, going back by itself if it does not;
`--check-update` only looks and `--rollback` goes back. A clone (the developer setup) is updated with `git pull`
instead, and `node bridge/bridge.js --update --switch-to-releases` moves one over to releases. You install the
release's new APKs; the plugin follows releases by itself. The apps, the bridge and the plugin share one version
([how](docs/BRIDGE.md#versions-and-updating)).

### Release signing keys

Every release's `SHA256SUMS` is signed with these two keys (public halves in
[`bridge/release-key.pub`](bridge/release-key.pub); the fingerprint is the SHA-256 of the key's public SPKI form, the
id its first 16 digits). The same table is in [SECURITY.md](SECURITY.md) and in each release's notes: check that they
agree before you trust a first download ([how](docs/SETUP.md#verifying-a-download)).

| Key | Id | SHA-256 fingerprint |
| --- | --- | --- |
| Ed25519 | `f8e84a18fb026548` | `f8e84a18fb026548e7cc6bf976f61695e75c6efba7df6c88f6d58edd18f1e57b` |
| ML-DSA-65 | `98e73aa225bbfb2f` | `98e73aa225bbfb2f601f132153dfde4ba2a9a7b534f3b0272cc534397c990b79` |

The installer starts the bridge once. It does not start again after a reboot unless you install the
`cuff-code` plugin, which starts it with each Claude Code session, or add a logon task
([how](docs/SETUP.md#2-start-the-bridge-with-claude)). The plugin also sends permission prompts to
the watch.

## How it works

```
Watch app → phone relay → bridge → claude CLI
```

The watch talks to the phone over the usual Wear OS link (Bluetooth). The phone forwards requests to
the bridge over HTTPS held to the bridge's own key (pinned when you pair), however the phone reaches home, and the bridge runs the `claude` command and reads Claude Code's own session files.
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the details.

## Privacy

There is no telemetry, and Cuff Code runs no server. Your voice is processed on your computer and is not
stored. Only the computer talks to the internet, through Claude Code, with one exception: the bridge
reads the Claude CLI's saved login token, on your computer only, to make three read requests for usage
figures. Those endpoints are not documented public APIs and may change. Read Anthropic's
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
- [docs/MCP.md](docs/MCP.md): the optional MCP server for Claude, ChatGPT and Codex (read-only, unless you give
  it the write tools)
- [docs/MODELS.md](docs/MODELS.md): speech model sources and licences
- [docs/PRIVACY.md](docs/PRIVACY.md): what is stored and what leaves your devices

Bugs and questions go in [issues](https://github.com/cmthoman-dev/cuff-code/issues); the bug form asks for
the output of `node bridge/start.js --doctor`. To build and test, see [CONTRIBUTING.md](CONTRIBUTING.md).
Report a vulnerability as described in [SECURITY.md](SECURITY.md), not as a public issue.

Cuff Code is under the [Apache License 2.0](LICENSE) (see also [NOTICE](NOTICE)). The libraries it uses are
listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md), and the speech models have their own terms.
