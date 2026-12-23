#!/usr/bin/env bash
# Prepare a Mute working copy that a sandbox can actually install, typecheck and test.
#
# Why this exists. A task sandbox is a one or two CPU container whose /workspace is a
# network volume, not a disk. Writing 1,353 packages there is slow enough that the
# command is killed partway through, which leaves a half-written node_modules whose
# links point at a path from an earlier container. That is the "dangling vite link"
# every agent hit today. On local disk the same install takes about twenty seconds.
# So this script puts the tree where the install is fast, and pins the toolchain to the
# versions CI uses: Node 24.22.3, the pnpm the repository declares, PostgreSQL 17.12.0
# taken from the repository's own pinned build.
#
# Usage:
#   scripts/sandbox-setup.sh                       # clone main into ~/mute and install
#   scripts/sandbox-setup.sh --from /workspace/x   # copy a tree (with a patch) and install
#   scripts/sandbox-setup.sh --dir ~/mute --ref my-branch
#
# Options:
#   --dir PATH      Where the working copy goes. Default ~/mute.
#   --from PATH     Copy an existing tree instead of cloning. Uncommitted changes come with it.
#   --ref REF       Branch or tag to clone. Default main.
#   --repo URL      Clone URL. Default https://github.com/Ansygroup/mute.git
#   --no-node       Use the node already on PATH, even if it is older than engines allows.
#   --no-db         Do not fetch the PostgreSQL binaries.
#   --no-smoke      Skip the typecheck that proves the install works.
set -euo pipefail

REPO_URL="https://github.com/Ansygroup/mute.git"
REF="main"
FROM=""
TARGET="$HOME/mute"
WITH_NODE=1
WITH_DB=1
SMOKE=1
NODE_VERSION="24.22.3"

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) TARGET="$2"; shift 2 ;;
    --from) FROM="$2"; shift 2 ;;
    --ref) REF="$2"; shift 2 ;;
    --repo) REPO_URL="$2"; shift 2 ;;
    --no-node) WITH_NODE=0; shift ;;
    --no-db) WITH_DB=0; shift ;;
    --no-smoke) SMOKE=0; shift ;;
    -h|--help) sed -n '2,26p' "$0"; exit 0 ;;
    *) echo "sandbox-setup: unknown option $1" >&2; exit 2 ;;
  esac
done

CACHE="${MUTE_SANDBOX_CACHE:-$HOME/.cache/mute-sandbox}"
mkdir -p "$CACHE"

say() { printf '\n== %s\n' "$*"; }

# A network volume is the one place this install must not happen. Say so before spending
# ten minutes proving it.
case "$(cd "$(dirname "$TARGET")" 2>/dev/null && pwd || echo "$TARGET")" in
  /workspace|/workspace/*)
    echo "sandbox-setup: $TARGET is on /workspace, which is a network volume and too slow to install into." >&2
    echo "sandbox-setup: pass --dir \$HOME/mute, then copy your patch there." >&2
    exit 2 ;;
esac

# Node. CI pins 24.22.3 and engines asks for 24.21.0 or newer. The image ships 22, which
# runs most of the suite but is not what CI runs, so the difference would show up as a
# local pass and a CI failure. Fetch the version CI uses into the cache instead.
say "node"
node_major_minor() { "$1" -v 2>/dev/null | sed 's/^v//' | cut -d. -f1,2; }
need_node=0
if [ "$WITH_NODE" = 1 ]; then
  if [ -x "$CACHE/node/bin/node" ] && [ "$(node_major_minor "$CACHE/node/bin/node")" = "24.22" ]; then
    need_node=0
  else
    need_node=1
  fi
  if [ "$need_node" = 0 ]; then
    echo "using cached node $("$CACHE/node/bin/node" -v)"
  else
    case "$(uname -m)" in
      x86_64) arch="x64" ;;
      aarch64|arm64) arch="arm64" ;;
      *) echo "sandbox-setup: no node build for $(uname -m)" >&2; exit 2 ;;
    esac
    tarball="node-v${NODE_VERSION}-linux-${arch}.tar.xz"
    echo "fetching $tarball"
    curl -fsSL -o "$CACHE/$tarball" "https://nodejs.org/dist/v${NODE_VERSION}/${tarball}"
    rm -rf "$CACHE/node"
    mkdir -p "$CACHE/node"
    tar -xJf "$CACHE/$tarball" -C "$CACHE/node" --strip-components=1
    rm -f "$CACHE/$tarball"
    echo "installed node $("$CACHE/node/bin/node" -v) in $CACHE/node"
  fi
  export PATH="$CACHE/node/bin:$PATH"
else
  echo "using node $(node -v) from PATH (--no-node)"
fi
node -v

# The repository. A copy keeps a patch that is not committed yet, which is the usual case:
# an agent has a diff in /workspace and wants to know whether it passes.
say "working copy: $TARGET"
if [ -n "$FROM" ]; then
  [ -d "$FROM" ] || { echo "sandbox-setup: $FROM is not a directory" >&2; exit 2; }
  mkdir -p "$TARGET"
  # node_modules is the one thing worth dropping: it is a gigabyte of files written by
  # whatever linker the source tree used, and it is what breaks when a path moves.
  tar -C "$FROM" --exclude=node_modules --exclude=.git/index.lock -cf - . | tar -C "$TARGET" -xf -
  echo "copied from $FROM"
elif [ -d "$TARGET/.git" ]; then
  echo "reusing the existing clone at $TARGET"
  git -C "$TARGET" fetch --quiet origin "$REF" || true
else
  rm -rf "$TARGET"
  git clone --quiet "$REPO_URL" "$TARGET"
  git -C "$TARGET" checkout --quiet "$REF"
  echo "cloned $REPO_URL at $REF"
fi
git -C "$TARGET" log --oneline -1 2>/dev/null || true

cd "$TARGET"

# pnpm. packageManager pins 10.34.5 and corepack reads it, so the version is the
# repository's decision and not this script's.
say "pnpm install"
export COREPACK_HOME="$CACHE/corepack"
export PNPM_HOME="$CACHE/pnpm-home"
export PATH="$PNPM_HOME:$PATH"
start=$(date +%s)
pnpm install --frozen-lockfile --store-dir "$CACHE/pnpm-store" --reporter=append-only
echo "install took $(( $(date +%s) - start ))s, node_modules is $(du -sh node_modules | cut -f1)"
[ -x node_modules/.bin/tsx ] || { echo "sandbox-setup: install finished without tsx, the tree is not usable" >&2; exit 1; }

# PostgreSQL, from the repository's own pinned build: the same 17.12.0 the desktop app
# ships and the same major version CI's service container runs. Fetched here so that a
# database is one flag away instead of a Docker daemon the sandbox does not have.
if [ "$WITH_DB" = 1 ]; then
  say "postgres"
  if [ -x "$CACHE/pg/postgres/bin/postgres" ]; then
    echo "using cached postgres $("$CACHE/pg/postgres/bin/postgres" --version)"
  else
    # Run from a file, not `node -e`: the module compares import.meta.url with argv[1],
    # which `-e` leaves undefined.
    cat > "$CACHE/fetch-postgres.mjs" <<EOF
const { copyPostgres } = await import('$TARGET/desktop/scripts/postgres-binaries.mjs');
await copyPostgres({ target: '$CACHE/pg' });
EOF
    node "$CACHE/fetch-postgres.mjs"
    echo "installed $("$CACHE/pg/postgres/bin/postgres" --version)"
  fi
fi

# A typecheck is the cheapest proof that the install is real: it resolves every import in
# the tree, so a missing package or a dangling link fails here in seconds rather than
# twenty minutes into a test run.
if [ "$SMOKE" = 1 ]; then
  say "smoke: typecheck"
  start=$(date +%s)
  pnpm run --silent typecheck
  echo "typecheck took $(( $(date +%s) - start ))s"
fi

say "ready"
cat <<EOF
Working copy: $TARGET
Toolchain:    $CACHE (node, pnpm store, postgres)

Check a patch before you push it, in one command:

  cd $TARGET && scripts/sandbox-check.sh tests/the-test-you-touched.test.ts

Add --db when a test file reads TEST_DATABASE_URL. A database started this way lives for
one command only: the sandbox stops background processes when the command returns.
EOF
