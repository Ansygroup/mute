#!/usr/bin/env bash
# Run all tests/*.test.sh in parallel (JOBS, default = CPU count).
# A failed test prints what it said: "FAIL" alone leaves the reason in a file
# nobody reads.
D=$(cd "$(dirname "$0")/.." && pwd)
LOGS=$(mktemp -d)
trap 'rm -rf "$LOGS"' EXIT
export LOGS

run() {
  local file=$1 name
  name=$(basename "$file")
  if bash "$file" >"$LOGS/$name.log" 2>&1; then
    echo "PASS $file"
  else
    echo "FAIL $file"
    sed "s/^/    /" "$LOGS/$name.log" >&2
  fi
}
export -f run

ls "$D"/tests/*.test.sh | xargs -P "${JOBS:-$(nproc)}" -I{} bash -c 'run {}' | sort | tee /tmp/par.out
! grep -q FAIL /tmp/par.out
