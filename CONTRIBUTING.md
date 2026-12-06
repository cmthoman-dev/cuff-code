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
- Changing a hook, or a script the plugin runs, needs no version bump of its own: the plugin is released
  with the product (its marketplace follows the `release` branch, moved when a release is published), and
  `VERSION` with `.claude-plugin/plugin.json` goes up once per release, written by the Staging workflow (CI checks
  the two agree; the Release workflow checks the version is newer than the last release).
- **No personal data** in code, tests, docs, pictures or commit messages: no names, email addresses,
  tokens, host names, IP addresses or paths with a user name. Tests and guide pictures use made-up chats.
- The bridge has no dependencies, and that is on purpose. Speech runs on the CPU by default; do not make
  a graphics card a requirement.
- Keep latency in mind: the watch waits on the bridge for every screen.
- Work in a branch named `<your GitHub username>/<type>/<what it does>` and open a pull request **into `staging`**,
  not `main`: `main` takes only `staging` itself, which is the release. The type is one of `feature`, `fix`, `docs`,
  `refactor`, `test` or `chore`; the last part is a few words joined by hyphens, e.g.
  `cmthoman-dev/feature/add-demo-video-render`. Do not touch your real `~/.cuffcode` folder in tests.
- The type decides the next release's version ([Semantic Versioning](https://semver.org/spec/v2.0.0.html)): a
  `feature` makes it a minor release, a `fix` or `refactor` a patch release, and `docs`, `test` and `chore` go out
  with whatever comes next. A change that **breaks compatibility** gets the label `breaking`, which makes it a major
  release whatever the type: one after which an older watch app, phone app or plugin no longer works with the new
  bridge (or the other way round), or that changes a `CUFF_*` setting, the pairing link or the `~/.cuffcode` folder
  so that an existing setup stops working. A label named as a type says the type when the branch's name does not.
  You do not change `VERSION` yourself ([Releases](docs/SETUP.md#releases-for-maintainers)).

## Internal names

The Android package is `dev.cuffcode`, the state folder `~/.cuffcode`, the settings `CUFF_*` and the
pairing link `cuffcode://`. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#internal-names) lists them.

## Conduct

Be kind and assume good faith. The [Contributor Covenant 2.1](https://www.contributor-covenant.org/version/2/1/code_of_conduct/)
is the standard here; report problems through a private security advisory or the maintainer's GitHub profile.

## Security

Please report vulnerabilities privately: see [SECURITY.md](SECURITY.md).
