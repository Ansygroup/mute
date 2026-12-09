#!/usr/bin/env bash
# Run before every push. These are the checks the pull request runs, in the order that fails fastest,
# so a red run is found here instead of on CI.
set -euo pipefail
cd "$(dirname "$0")/.."

# bun and the local tool binaries live outside the default PATH on a machine set up for this repo.
export PATH="$HOME/.bun/bin:$PWD/node_modules/.bin:$PATH"

# A node older than the one the package asks for fails tests that pass on the pull request, because
# the runtime is missing the API they use, and the failure reads like a code fault. Measured
# 2026-12-09: node 22.23.5 has no navigator.locks, which failed 15 browser-notification tests that
# pass on the 24.22.3 the pull request runs.
echo '[prepush] 1/6 node version'
if ! node -e '
const minimum = String(require("./package.json").engines?.node ?? "").replace(/^[^0-9]*/, "");
const want = minimum.split(".").map(Number);
const have = process.versions.node.split(".").map(Number);
const older = want.some((part, index) => {
  const before = have.slice(0, index).every((earlier, position) => earlier === want[position]);
  return before && have[index] < part;
});
process.exit(older ? 1 : 0);
'; then
  echo "[prepush] refusing to push: node $(node --version) is older than the $(node -p 'require("./package.json").engines.node') the package asks for" >&2
  echo '[prepush] install that version, then run this again' >&2
  exit 1
fi

echo '[prepush] 2/6 format'
node scripts/check-format.mjs

# The same type check `pnpm run typecheck` runs, so this cannot pass here and fail on CI. Measured
# 2026-12-09: 943 files in 3.7s. Plain `tsc --noEmit` needs more than 1.4 GB on the same tree and is
# killed on a 2 GB machine, so it is not the command to use.
echo '[prepush] 3/6 typecheck'
bun check --no-script

# oxlint caught what the others did not: a comment line that starts lowercase. Measured 2026-12-09 on
# this tree, it finishes in under a second.
echo '[prepush] 4/6 lint'
./node_modules/.bin/oxlint

# The database tests skip themselves when TEST_DATABASE_URL is unset, which made two of them reach CI
# unseen on 2026-12-09. This refuses instead of skipping, so a push never leaves them untested.
# The default is a tcp address, not a socket: some tests parse the url with `new URL`, which rejects
# `postgresql://nod@/nod_test?host=/tmp/pg` even though the driver accepts it.
echo '[prepush] 5/6 database'
DATABASE_URL_UNDER_TEST="${TEST_DATABASE_URL:-postgresql://nod@127.0.0.1:5433/nod_test}"
if ! TEST_DATABASE_URL="$DATABASE_URL_UNDER_TEST" node -e '
const { Client } = require("pg");
const client = new Client({ connectionString: process.env.TEST_DATABASE_URL });
client
  .connect()
  .then(() => client.end())
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
' >/dev/null 2>&1; then
  echo "[prepush] refusing to push: no database at $DATABASE_URL_UNDER_TEST" >&2
  echo '[prepush] start one, for example:' >&2
  echo '  /tmp/pg/bin/pg_ctl -D /tmp/pgdata-fresh -l /tmp/pg.log -o "-p 5433 -k /tmp/pg" start' >&2
  echo '  then create the database once with: createdb nod_test' >&2
  exit 1
fi
export TEST_DATABASE_URL="$DATABASE_URL_UNDER_TEST"

echo '[prepush] 6/6 tests'
# The pull request runs one file at a time and triples every harness wait.
# Measured 2026-12-09 here: the default concurrency reported 51 failed tests.
# The same files, one at a time, pass, so this runs the pull request's invocation.
CI_TIMEOUT_MULT=3 ./node_modules/.bin/tsx --test --test-concurrency=1 --test-timeout=120000 tests/*.test.ts

echo '[prepush] all six passed'
