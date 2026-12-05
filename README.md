# gh-pages: the Cuff Code website

This branch publishes <https://cmthoman-dev.github.io/cuff-code/>. It holds no app code, and the only
workflow on it is the one that publishes the site, so nothing here touches `main` or its builds.

- `site/`: the landing page (`index.html`) and the demo player (`demo/`).
- `.github/workflows/publish.yml`: on every push to this branch, takes `main`'s `docs/` as it is then,
  lays `site/` over it, and deploys the result. The guide's pictures and the docs on the site are
  therefore always `main`'s.

To change the site: `git switch gh-pages`, edit `site/`, push. It is live a minute or two later.
To publish docs that changed on `main` without changing the site: push an empty commit here
(`git commit --allow-empty -m "Publish main's docs"`), or re-run the latest "Publish the website" run
on the Actions page.

To preview locally, copy `main`'s `docs/` into a folder, copy `site/` over it, and open `index.html`.
