#!/bin/bash
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
H=$(curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/pulls/974" | jq -r '.head.sha')
ID=$(curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/commits/$H/check-runs?per_page=100" | jq -r '.check_runs[] | select(.name=="check-live") | .id')
echo "check-live id=$ID"
U=$(curl -sS -o /dev/null -w '%{redirect_url}' -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/actions/jobs/$ID/logs")
curl -sSL "$U" -o /tmp/live974.log
grep -nE "##\[error\]|Error:" /tmp/live974.log | head -5
