#!/bin/bash
# Puts the committed game on GitHub: the source on main, the playable web version on gh-pages.
# Works on a copy, where every commit is signed with GitHub's private address, so no personal
# name or email goes up. Never run a plain "git push" to GitHub from the project folder.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$root/.tools/node/bin:$PATH"
repo="https://github.com/Bl4202/Worldsim.git"
export WHO="Bl4202" MAIL="183251092+Bl4202@users.noreply.github.com"

copy="$(mktemp -d)"
trap 'rm -rf "$copy"' EXIT
git clone -q --single-branch --branch main --no-local "$root" "$copy/source"
cd "$copy/source"
# The same commits always come out the same, so later pushes simply add to what is there.
FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f --env-filter '
  export GIT_AUTHOR_NAME="$WHO" GIT_AUTHOR_EMAIL="$MAIL" GIT_COMMITTER_NAME="$WHO" GIT_COMMITTER_EMAIL="$MAIL"
' main >/dev/null
if git log --format='%ae %ce' | tr ' ' '\n' | grep -qvxF "$MAIL"; then echo "A personal address is left in the history."; exit 1; fi

ln -s "$root/node_modules" node_modules
npx vite build --mode web --logLevel error
git push "$repo" main

cd dist
touch .nojekyll
git init -q -b gh-pages
git add -A
GIT_AUTHOR_NAME="$WHO" GIT_AUTHOR_EMAIL="$MAIL" GIT_COMMITTER_NAME="$WHO" GIT_COMMITTER_EMAIL="$MAIL" git commit -qm "Web version"
# Only ever holds the latest build, so old ones do not pile up.
git push -f "$repo" gh-pages
