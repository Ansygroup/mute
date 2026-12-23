#!/usr/bin/env bash
# Startup-speed regression: every lightweight script must start fast (median
# under budget, default 2000ms; tune with MUTE_START_BUDGET_MS).
D=$(cd "$(dirname "$0")/.." && pwd)
F=$(mktemp); BDIR=$(mktemp -d); trap 'rm -f "$F"; rm -rf "$BDIR"' EXIT
fail=0
bench() { node "$D/scripts/bench-startup.mjs" --runs 3 --budget-ms "${MUTE_START_BUDGET_MS:-2000}" -- node "$@" >/dev/null || { echo "FAIL bench: $*"; fail=1; }; }
bench "$D/scripts/link-check.mjs" scan --dir "$D/tests/fixtures/links"
bench "$D/scripts/chunk-text.mjs" --file "$D/tests/fixtures/docs/a.md"
bench "$D/scripts/memory-note.mjs" --file "$F" list
bench "$D/scripts/doc-search.mjs" --dir "$D/tests/fixtures/docs" قهوة
bench "$D/scripts/spec-init.mjs" new bench-tmp --dir "$BDIR"
bench "$D/scripts/design-review.mjs" check --dir "$D/tests/fixtures/review-site"
bench "$D/scripts/lead-score.mjs" score --seo 1
[ "$fail" = 0 ] && echo "startup-bench tests: OK (7 scripts, budget ${MUTE_START_BUDGET_MS:-2000}ms)"
