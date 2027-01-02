#!/usr/bin/env bash
# The evidence check must not fail on absence, and must still fail on a leak.
#
# Three first-run walk runs on 2 January went red on this step after failing earlier: the check
# required an access value in the boot log and exited 1 when there was none, so a run that never
# booted reported "no access value in the boot log" instead of the compose failure that caused it.
set -u
here="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
fails=0
check() {
  local name="$1" expected="$2"
  shift 2
  "$@" > "$work/out" 2>&1
  local rc=$?
  if [ "$rc" -eq "$expected" ]; then
    echo "ok   $name"
  else
    echo "FAIL $name: expected exit $expected, got $rc"
    sed 's/^/     /' "$work/out"
    fails=$((fails + 1))
  fi
}
setup() {
  rm -rf "$work/ev"; mkdir -p "$work/ev"
}
setup; check "no boot log at all is not a failure" 0 \
  bash "$here/scripts/check-evidence-access.sh" "$work/missing.log" "$work/ev"
setup; echo 'url http://host/#access=abc123' > "$work/ev/leak.txt"
check "no key in the boot log but a leak in the evidence fails" 1 \
  bash "$here/scripts/check-evidence-access.sh" "$work/missing.log" "$work/ev"
setup; echo 'url http://host/#access=abc123' > "$work/mute.log"
echo 'url http://host/#access=REDACTED' > "$work/ev/mute.log"
check "a key with clean evidence passes" 0 \
  bash "$here/scripts/check-evidence-access.sh" "$work/mute.log" "$work/ev"
setup; echo 'url http://host/#access=abc123' > "$work/mute.log"
echo 'url http://host/#access=abc123' > "$work/ev/mute.log"
check "a key found in the evidence fails" 1 \
  bash "$here/scripts/check-evidence-access.sh" "$work/mute.log" "$work/ev"
setup; echo 'nothing' > "$work/mute.log"
echo 'url http://host/#access=REDACTED and #access=abc123' > "$work/ev/mixed.txt"
check "a redacted value beside a live one in the same line still fails" 1 \
  bash "$here/scripts/check-evidence-access.sh" "$work/mute.log" "$work/ev"
[ "$fails" -eq 0 ] && echo "evidence-access: 5 cases pass" || { echo "evidence-access: $fails failed"; exit 1; }
