# Security policy

## Reporting a vulnerability

Please report it **privately**, not as a public issue. On this repository's **Security** tab, choose
**Report a vulnerability** (GitHub's private vulnerability reporting, a security advisory only the
maintainer can see). Say what you found, how to reproduce it, and which version (the release, or the
commit) and system you saw it on. Do not include real tokens, addresses or chat contents.

Cuff Code is maintained by one person, so replies may take a few days. A confirmed problem is fixed in the
latest release and credited to you if you wish.

## What is in scope

The part that is a network service is the **bridge** (`bridge/`): a small Node.js server on the
computer where Claude Code runs. It holds an access token, answers the phone and watch over your home
network, and can start Claude Code sessions with tools, so these are in scope:

- getting past the bridge's token check, or reading the token or the pairing code without the owner's
  say-so;
- reaching the setup page (`/setup`), which is meant to open only on the computer itself with a
  one-time key;
- the bridge or its speech servers reading or writing files, or running commands, that a caller
  should not be able to cause;
- the phone app relaying the watch's requests to any address other than the bridge it is paired with;
- the phone or watch app accepting a server whose key is not the pinned one (a certificate a public
  authority signed included), connecting over plain http or without a pin, or sending the token
  before the key is checked (`BridgeTls.kt`); the bridge answering the phone and watch's API over
  plain http (from the network or from the computer), or serving its private key;
- the plugin's hooks sending a permission prompt or an answer to anything other than the bridge.

Known and documented, so not vulnerabilities: a phone or watch paired before the bridge used https
sends its token once in plain http before it is told to pair again; the computer's own tools (the
setup page, the permission hook) use plain http on loopback; and the bridge reads the Claude CLI's saved login for three
read-only requests to Anthropic. See
[docs/PRIVACY.md](docs/PRIVACY.md) and [docs/BRIDGE.md](docs/BRIDGE.md) for the threat model and what is
kept where.

## Supported versions

Only the latest release.

Problems in Claude Code, Wear OS, Android or a speech model belong with their publishers.
