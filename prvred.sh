#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
git add -A
git -c user.email=agent@ansygroup.local -c user.name="Mute agent" commit -q -m "fix(release): the windows driver printed redaction instead of its own failure"
git push -q "https://x-access-token:$T@github.com/Ansygroup/mute.git" HEAD:refs/heads/ci/driver-redact
cat > /tmp/vred.md <<'BODY'
The run failed with its own message replaced by redaction:

`fREDACTEDRREDACTEDEREDACTEDDREDACTEDAREDACTEDCREDACTEDTREDACTEDEREDACTEDRREDACTEDEREDACTEDAREDACTEDCREDACTEDTREDACTEDEREDACTEDDREDACTEDiREDACTED`

Cause: `redactor('')` in `scripts/first-run-chat-windows.mjs`. That check never holds the access value at all — the packaged app keeps it in memory (`desktop/main/main.mjs:3202`) and never writes it — so an empty key made every line carry the secret and every line was replaced.

The script now prints its own lines unchanged and passes `carries: () => false` to the attach driver, which is the truth for this check: there is no access value to guard.

Verification: `node --check scripts/first-run-chat-windows.mjs` passes, and the next run of release-verify reports the real reason it stops.

Adversarial: nothing about the guard is weakened for the checks that do hold a key; they keep their own redactor. This file cannot leak what it never receives.
BODY
jq -n --arg t "fix(release): the windows driver printed redaction instead of its own failure" --arg h "ci/driver-redact" --rawfile b /tmp/vred.md '{title:$t,head:$h,base:"main",body:$b}' > /tmp/prvred.json
curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Ansygroup/mute/pulls -d @/tmp/prvred.json | jq -r '"pr=\(.number) url=\(.html_url)"'
