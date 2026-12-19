#!/usr/bin/env bash
# The verdict on one measured row, decided in one place so a test can call it without a runner
# and without a database.
#
# Three inputs, in this order, and the first one that answers wins:
#   1. a ceiling was passed        -> fail
#   2. the task phase did not run  -> the word it recorded (unmeasured-no-key, -quota, -over-budget)
#   3. the turn did not finish     -> unmeasured-turn-failed
#   4. otherwise                   -> pass
#
# The third line is why this file exists. A turn that died halfway still leaves a peak, and that
# peak belongs to interrupted work. Before this, the verdict was computed from the ceilings alone,
# so a row whose task turn failed could read "pass" while measuring a turn nobody finished.
verdict() { # within_baseline, task_state, turn_status
  if [ "$1" = "false" ]; then
    printf 'fail'
    return
  fi
  if [ -n "$2" ]; then
    printf '%s' "$2"
    return
  fi
  if [ "${3:-}" != "succeeded" ]; then
    printf 'unmeasured-turn-failed'
    return
  fi
  printf 'pass'
}

# Run directly, the file answers one question on the command line: verdict.sh false "" succeeded
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  verdict "${1:-}" "${2:-}" "${3:-}"
  printf '\n'
fi
