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

## Release signing keys

Each release's `SHA256SUMS` (the SHA-256 of every file of the release) is signed with two keys, an Ed25519 key and
an ML-DSA-65 (post-quantum) key, in `SHA256SUMS.sig`. Their public halves are in
[`bridge/release-key.pub`](bridge/release-key.pub); the fingerprint is the SHA-256 of the key's public SPKI (DER)
form, and the id is its first 16 hex digits. The same table is in [README.md](README.md) and in every release's
notes; check that they agree before you trust your first download.

| Key | Id | SHA-256 fingerprint |
| --- | --- | --- |
| Ed25519 | `f8e84a18fb026548` | `f8e84a18fb026548e7cc6bf976f61695e75c6efba7df6c88f6d58edd18f1e57b` |
| ML-DSA-65 | `98e73aa225bbfb2f` | `98e73aa225bbfb2f601f132153dfde4ba2a9a7b534f3b0272cc534397c990b79` |

To check a download by hand, use `scripts/verify-release.js` (one file, no dependencies; fetch it at the release's
commit and read it) with `--fingerprint` for both keys, or OpenSSL: the commands are in
[docs/SETUP.md, "Verifying a download"](docs/SETUP.md#verifying-a-download) and in the release notes.

## Updates: what the signatures protect, and what they do not

`node bridge/bridge.js --update` installs a release only when `SHA256SUMS.sig` verifies against the keys in the
`release-key.pub` of the copy that is already installed, and the bundle matches the signed `SHA256SUMS`. So:

- **A changed download is refused**: a bundle, `SHA256SUMS` or signature altered on GitHub, by a mirror or on the way.
- **A release by anyone but the holder of the private keys is refused**, even one published on the real repository by
  someone who can push to it, because the keys live only in the `release` environment's secret, behind required review.
- **Hybrid, where Node.js can check it.** The Ed25519 signature is always required. The ML-DSA signature is required too,
  and checked, **only on Node.js 24.6.0 or later** (the first with ML-DSA in its crypto). On such a Node, an ML-DSA that
  fails to start is a refusal, never a quiet fall back. On an older Node.js the post-quantum signature cannot be checked:
  the update says so and accepts Ed25519 alone, unless that install has checked an ML-DSA signature before (it notes that
  in `<install folder>/pq-verified`), in which case it refuses.

What they do **not** protect against:

- **Freshness and freeze attacks.** There is no signed, dated statement of which release is the newest. Someone who can
  change what the GitHub API answers (or who controls the network path and could break TLS) could keep showing an older,
  genuinely signed release as the newest, so an install stays on it; `--version` installs older signed releases on
  purpose too. An update never goes to a version that was not signed, but it can be held back. A signed `latest.json`
  with an expiry would close this; there is none yet.
- **A takeover of the maintainer's GitHub account.** Whoever controls the account can change the workflow, the
  environment's reviewers and its secrets, and so sign a release with the real keys, or commit new public keys that the
  next release then carries. The signatures show that a release came from whoever holds the keys, not that they are
  still the maintainer. Keys are rotated only in a release signed by the old keys, so a new key cannot be slipped into
  an existing install without them; but a first download trusts whatever key file it came with, which is why the
  fingerprints are published in three places above.
- **The first download.** A copy trusts the `release-key.pub` it came with. Check that first copy by hand (above).
- **What runs after it is installed.** The signature says who made a release, not that it is free of bugs. The build
  attestation says which commit and workflow built the files (docs/SETUP.md).

## Supported versions

Only the latest release.

Problems in Claude Code, Wear OS, Android or a speech model belong with their publishers.
