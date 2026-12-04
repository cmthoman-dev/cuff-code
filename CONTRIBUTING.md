# Contributing to Cuff Code

Thanks for looking. Cuff Code is a one-person project, so expect slow replies. For anything bigger than a
small fix, please open an issue first so we can agree on it before you spend the time.

[CLAUDE.md](CLAUDE.md) has the project's layout, how to build and test, and the rules for changes (it
is written for Claude Code and for people). The short version:

## Build and test

- **Bridge** (Node.js, no dependencies): `node --check bridge/bridge.js`, then, from inside `bridge/`,
  `node --test` (every `*.test.js`; they run their own bridge on a throwaway port and state folder,
  never yours).
- **Installer scripts:** `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-scripts.ps1`.
- **Apps:** `.\gradlew.bat assembleRelease test` (JDK 25 and the Android SDK; `./gradlew` elsewhere).
  Build release, not debug, for anything you put on a device.
- **A changed watch screen:** redraw the guide's pictures and update the guide's text
  ([Updating the pictures](docs/GUIDE.md#updating-the-pictures)).

CI runs the same on every push and pull request.

## What a change needs

- A behaviour change comes with a test that fails without it, and with the docs that describe it.
- Changing a hook, or a script the plugin runs, means raising the version in
  `.claude-plugin/plugin.json` so installed copies update (CI checks this on pull requests).
- **No personal data** in code, tests, docs, pictures or commit messages: no names, email addresses,
  tokens, host names, IP addresses or paths with a user name. Tests and guide pictures use made-up chats.
- The bridge has no dependencies, and that is on purpose. Speech runs on the CPU by default; do not make
  a graphics card a requirement.
- Keep latency in mind: the watch waits on the bridge for every screen.
- Work in a branch and open a pull request; do not touch your real `~/.cuffcode` folder in tests.

## Internal names

The project was called Claude Watch before version 2.0.0, and every name changed with it: the
Android package `dev.cuffcode`, the `~/.cuffcode` state folder, the `CUFF_*` settings, the
`cuffcode://` pairing link and so on. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#internal-names)
lists them; `bridge/migrate-from-claude-watch.js` is the only code that still knows the old ones.

## Conduct

Be kind and assume good faith. The [Contributor Covenant 2.1](https://www.contributor-covenant.org/version/2/1/code_of_conduct/)
is the standard here; report problems through a private security advisory or the maintainer's GitHub profile.

## Security

Please report vulnerabilities privately: see [SECURITY.md](SECURITY.md).
