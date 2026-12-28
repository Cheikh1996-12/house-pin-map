#!/bin/bash
set -e
cd /c/Users/cheik/Documents/house-pin-map
export GIT_AUTHOR_NAME='Cheikh1996-12'
export GIT_AUTHOR_EMAIL='374244302+Cheikh1996-12@users.noreply.github.com'
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME"
export GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
git add app.js
git commit -m "$(cat <<'EOF'
Show a car while driving and a walking icon while on foot.

EOF
)"
git status --short --branch
git log -1 --format='%an %ae %s'
