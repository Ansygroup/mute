#!/usr/bin/env bash
# Run before every push. These are the checks the pull request runs, in the order that fails fastest,
# so a red run is found here instead of on CI.
set -euo pipefail
cd "$(dirname "$0")/.."

echo '[prepush] 1/4 format'
node scripts/check-format.mjs

# The same type check `pnpm run typecheck` runs, so this cannot pass here and fail on CI. Measured
# 2026-12-09: 943 files in 3.7s. Plain `tsc --noEmit` needs more than 1.4 GB on the same tree and is
# killed on a 2 GB machine, so it is not the command to use.
echo '[prepush] 2/4 typecheck'
bun check --no-script

# oxlint caught what the other three did not: a comment line that starts lowercase. Measured
# 2026-12-09 on this tree, it finishes in under a second.
echo '[prepush] 3/4 lint'
./node_modules/.bin/oxlint

echo '[prepush] 4/4 tests'
./node_modules/.bin/tsx --test tests/*.test.ts

echo '[prepush] all four passed'
