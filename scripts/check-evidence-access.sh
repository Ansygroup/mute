#!/usr/bin/env bash
# Whether a run's evidence carries the access value it was collected with.
#
# This was inline in the workflow and it failed on absence: `test -n "$key" || exit 1` turned three
# first-run walk runs on 2 January red for the step that runs *after* their real failure, so the log
# read "no access value in the boot log" about runs that never got far enough to print one. Absence
# is not a failure - there is nothing to redact - but the evidence still has to be clean, so the
# pattern is checked directly instead of against a key that does not exist.
set -u
boot_log="${1:-mute.log}"
evidence="${2:-first-run-evidence}"

key="$(grep -oE '#access=[^[:space:]]+' "$boot_log" 2>/dev/null | head -1 | cut -d= -f2-)"
if [ -z "$key" ]; then
  # Per value, exact match. Matching per line let a file holding both a redacted and a live value
  # pass: `grep -v` drops the whole line, so `#access=REDACTED and #access=abc123` read as clean and
  # the gate reported "none in the evidence" with a live credential in it.
  if grep -rhoE '#access=[^[:space:]]+' "$evidence" 2>/dev/null | grep -qvx '#access=REDACTED'; then
    echo "::error::the evidence carries an access value and the boot log carried none to check it against"
    exit 1
  fi
  echo "no access value in the boot log, and none in the evidence"
  exit 0
fi
if grep -rlF -- "$key" "$evidence" 2>/dev/null; then
  echo "::error::the access value is in the evidence; refusing to upload it"
  exit 1
fi
encoded="$(printf '%s' "$key" | node -e 'let text = ""; process.stdin.on("data", (chunk) => (text += chunk)); process.stdin.on("end", () => process.stdout.write(encodeURIComponent(text)));')"
if [ "$encoded" != "$key" ] && grep -rlF -- "$encoded" "$evidence" 2>/dev/null; then
  echo "::error::the encoded access value is in the evidence; refusing to upload it"
  exit 1
fi
echo "evidence carries no access value"
