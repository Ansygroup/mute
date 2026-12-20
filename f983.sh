#!/bin/bash
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
H=$(curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/pulls/983" | jq -r '.head.sha')
ID=$(curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/commits/$H/check-runs?per_page=100" | jq -r '.check_runs[] | select(.name=="fast") | .id')
echo "fast job $ID"
U=$(curl -sS -o /dev/null -w '%{redirect_url}' -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/actions/jobs/$ID/logs")
curl -sSL "$U" -o /tmp/f983.log
grep -nE "\[error\]|error TS|not ok|warn\]" /tmp/f983.log | tail -8
