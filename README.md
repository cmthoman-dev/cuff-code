# gh-pages: the Cuff Code website

This branch holds only the GitHub Pages site, served from `docs/` at
<https://cmthoman-dev.github.io/cuff-code/>. It has no code and no workflows, so a push here
publishes the site and runs no app build.

- Edit the site: commit to this branch (`git switch gh-pages`, change `docs/`, push). It is live a minute later.
- Bring in the docs from `main` after they change there: `git checkout origin/main -- docs` on this branch, then commit.
- The docs in `main` stay the source for the repository's own pages (README links, the guide); this branch is what the website shows.
