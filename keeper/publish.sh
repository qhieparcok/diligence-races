#!/bin/bash
# publish.sh — commit keeper work and push via the GitHub API.
#
# Plain `git push` over HTTPS returns 401 from this VM (the stored
# custom.github credential is only swapped for the real PAT on
# api.github.com), so the push goes through git-api-push.py (Git Data API:
# blobs -> tree -> commit -> ref). Local commit history is NOT reproduced
# remotely (one fresh commit per push) — the local commit below is the
# durable record on this machine.
#
# Usage: keeper/publish.sh "<commit message>"
# Publishes ALL tracked files in the repo (git-api-push.py pushes the full
# local tree), so only `git add` what belongs in the repo.
set -euo pipefail
cd "$(dirname "$0")/.."

MSG="${1:-keeper: update}"
git add keeper data/races.json .gitignore
if git diff --cached --quiet; then
  echo "nothing new staged — pushing current tracked tree as-is"
else
  git commit -m "$MSG"
  echo "committed: $(git rev-parse --short HEAD) $MSG"
fi
python3 ~/workspace/custom-connectors/custom.github/bin/git-api-push.py \
  "$PWD" qhieparcok diligence-races main "$MSG"
