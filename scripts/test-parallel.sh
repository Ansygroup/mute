#!/usr/bin/env bash
# Run all tests/*.test.sh in parallel (JOBS, default = CPU count).
# A failed test prints what it said: "FAIL" alone leaves the reason in a file
# nobody reads.
#
# The exit code is the gate, so it is counted, not grepped. The old version
# ended with `! grep -q FAIL /tmp/par.out`: no tests found, a dead xargs, or a
# crashed runner all left an empty file with no FAIL in it, and empty read as
# green. Now every test file found must report exactly once, a failure is a
# marker file rather than a word in a shared /tmp file, and finding no tests
# at all is a failure, because a suite that ran nothing did not pass.
# No `set -e`: the first failing test must not stop the count. Every failure
# path below exits explicitly instead.
set -uo pipefail
D=$(cd "$(dirname "$0")/.." && pwd) || {
  echo "test-parallel: cannot find the repository root from $0" >&2
  exit 2
}
LOGS=$(mktemp -d) || {
  echo "test-parallel: cannot make a temporary directory" >&2
  exit 2
}
trap 'rm -rf "$LOGS"' EXIT
export LOGS

run() {
  local file=$1 name
  name=$(basename "$file")
  if bash "$file" >"$LOGS/$name.log" 2>&1; then
    echo "PASS $file"
    : >"$LOGS/$name.pass"
  else
    echo "FAIL $file"
    : >"$LOGS/$name.fail"
    sed "s/^/    /" "$LOGS/$name.log" >&2
  fi
}
export -f run

shopt -s nullglob
files=("$D"/tests/*.test.sh)
if [ ${#files[@]} -eq 0 ]; then
  echo "test-parallel: no tests/*.test.sh under $D; nothing ran, so this is not a pass" >&2
  exit 1
fi

jobs=${JOBS:-$(nproc 2>/dev/null || echo 4)}
printf '%s\0' "${files[@]}" |
  xargs -0 -P "$jobs" -n 1 bash -c 'run "$1"' _ |
  sort
status=("${PIPESTATUS[@]}")

passed=("$LOGS"/*.pass)
failed=("$LOGS"/*.fail)
echo "test-parallel: ${#passed[@]} passed, ${#failed[@]} failed, ${#files[@]} found"
if [ ${#failed[@]} -gt 0 ]; then
  exit 1
fi
if [ $((${#passed[@]} + ${#failed[@]})) -ne ${#files[@]} ]; then
  echo "test-parallel: only $((${#passed[@]} + ${#failed[@]})) of ${#files[@]} tests reported; a runner that lost tests is not a pass" >&2
  exit 1
fi
for code in "${status[@]}"; do
  if [ "$code" -ne 0 ]; then
    echo "test-parallel: the runner pipeline exited $code; that is not a pass" >&2
    exit 1
  fi
done
exit 0
