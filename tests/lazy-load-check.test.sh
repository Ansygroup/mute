#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/src"
echo '{"name":"x","dependencies":{"sharp":"1.0.0","tiny":"1.0.0"}}' > "$T/package.json"
# Static import of a heavy dep fails
echo 'import sharp from "sharp";' > "$T/src/bad.ts"
node "$D/scripts/lazy-load-check.mjs" --root "$T" >/dev/null 2>&1 && { echo FAIL; exit 1; }
# Dynamic import passes
echo 'const sharp = await import("sharp");' > "$T/src/bad.ts"
node "$D/scripts/lazy-load-check.mjs" --root "$T" | grep -q "lazy-load OK" || { echo FAIL; exit 1; }
# Static import of a non-heavy dep passes
echo 'import tiny from "tiny";' > "$T/src/other.ts"
node "$D/scripts/lazy-load-check.mjs" --root "$T" | grep -q "lazy-load OK" || { echo FAIL; exit 1; }
# A lazy-load-ok waiver comment passes even with a static heavy import
echo 'import sharp from "sharp"; // lazy-load-ok: needed at startup' > "$T/src/waived.ts"
node "$D/scripts/lazy-load-check.mjs" --root "$T" | grep -q "lazy-load OK" || { echo FAIL; exit 1; }
echo "lazy-load tests: OK"
