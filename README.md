# gh-pages: the Cuff Code website

This branch publishes <https://cmthoman-dev.github.io/cuff-code/>. It holds no app code, and the only
workflow on it is the one that publishes the site, so nothing here touches `main` or its builds.

- `site/`: the landing page (`index.html`) and the demo player (`demo/`).
- `docs/`: optional. A doc fixed here is published without going near `main` (same paths as `main`'s
  `docs/`, e.g. `docs/SETUP.md`). Bring the fix over to `main` when it is convenient.
- `.github/workflows/publish.yml`: builds and deploys the site.

**What the site shows:** for every doc, the newer of `main`'s copy and this branch's copy (by the date of
the last commit to each), then `site/` on top. So it always has the latest version, wherever it was made.

**When it publishes, by itself:**
- on every push to this branch;
- on every push to `main` that changes `docs/` (main's `.github/workflows/pages.yml` calls this workflow).

Nothing needs pushing just to publish. To republish by hand: Actions, "Pages", Run workflow (on `main`).
