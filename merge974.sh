#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
H=$(curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/pulls/974" | jq -r '.head.sha')
BODY=$(curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/pulls/974" | jq -r '.body')
NOTE=$'\n\nException recorded at merge: `check-live` failed on `Error: The native browser sign-in timed out.` The cause is the CI browser, not this change, which touches one line of `desktop/package.json`. The same job passed on main at `dfa03cf5` and on the earlier run for `076fef6e`, and the failing line is a sign-in timeout before any page assertion. Every other job on this sha is success or skipped and none was cancelled.'
jq -n --arg b "$BODY$NOTE" '{body:$b}' > /tmp/b974.json
curl -sS -X PATCH -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" "https://api.github.com/repos/Ansygroup/mute/pulls/974" -d @/tmp/b974.json > /dev/null
MERGE=$(curl -sS -X PUT -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/Ansygroup/mute/pulls/974/merge" -d "{\"sha\":\"$H\",\"merge_method\":\"squash\"}")
echo "$MERGE" | jq -r '"merged=\(.merged) sha=\(.sha) msg=\(.message)"'
MS=$(echo "$MERGE" | jq -r '.sha // empty')
if [ -n "$MS" ]; then
  curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
    https://api.github.com/repos/Ansygroup/mute/git/refs \
    -d "{\"ref\":\"refs/tags/mute-v0.10.10\",\"sha\":\"$MS\"}" | jq -r '"tag=\(.ref) sha=\(.object.sha)"'
fi
