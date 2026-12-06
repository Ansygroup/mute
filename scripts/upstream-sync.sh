#!/usr/bin/env bash
# Show how far this fork is behind n8n-io/nod upstream. Usage:
#   upstream-sync.sh          report only
# Requires network; run from the repository root.
set -e
D=$(cd "$(dirname "$0")/.." && pwd)
cd "$D"
if ! git remote get-url upstream >/dev/null 2>&1; then
  git remote add upstream https://github.com/n8n-io/nod.git 2>/dev/null || true
fi
git fetch -q upstream main
behind=$(git rev-list --count HEAD..upstream/main)
ahead=$(git rev-list --count upstream/main..HEAD)
echo "fork is $behind commits behind, $ahead commits ahead of upstream/main"
if [ "$behind" -gt 0 ]; then
  git log --oneline HEAD..upstream/main | head -20
fi
