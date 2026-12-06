#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
git init -q -b main "$T/upstream" && git -C "$T/upstream" -c user.name=ci -c user.email=ci@test commit -q --allow-empty -m base && git -C "$T/upstream" -c user.name=ci -c user.email=ci@test commit -q --allow-empty -m newer
git clone -q "$T/upstream" "$T/fork" 2>/dev/null
git -C "$T/fork" reset -q --hard HEAD~1
git -C "$T/fork" remote set-url upstream "$T/upstream" 2>/dev/null || git -C "$T/fork" remote add upstream "$T/upstream"
git -C "$T/fork" remote remove origin 2>/dev/null || true
mkdir -p "$T/fork/scripts" && cp "$D/scripts/upstream-sync.sh" "$T/fork/scripts/"
out=$(cd "$T/fork" && bash scripts/upstream-sync.sh)
echo "$out" | grep -q "1 commits behind" || { echo FAIL: "$out"; exit 1; }
echo "upstream-sync tests: OK"
