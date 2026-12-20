#!/bin/bash
cd /workspace/win3
TOKEN=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
for n in 970 971 972 973; do
  H=$(curl -sS -H "Authorization: Bearer $TOKEN" "https://api.github.com/repos/Ansygroup/mute/pulls/$n" | jq -r '.head.sha')
  echo "== PR $n ${H:0:8}"
  curl -sS -H "Authorization: Bearer $TOKEN" "https://api.github.com/repos/Ansygroup/mute/commits/$H/check-runs?per_page=100" \
    | jq -r '.check_runs | group_by(.status+"/"+(.conclusion//"null")) | map("  \(.[0].status)/\(.[0].conclusion // "-"): \(length)") | .[]'
  curl -sS -H "Authorization: Bearer $TOKEN" "https://api.github.com/repos/Ansygroup/mute/commits/$H/check-runs?per_page=100" \
    | jq -r '.check_runs[] | select(.conclusion=="failure") | "  FAIL \(.name) \(.id)"'
done
