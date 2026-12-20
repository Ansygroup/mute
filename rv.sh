#!/bin/bash
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/actions/runs/50612182442/jobs?per_page=20" | jq -r '.jobs[] | "\(.name) id=\(.id) \(.conclusion)"'
ID=$(curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/actions/runs/50612182442/jobs?per_page=20" | jq -r '.jobs[0].id')
U=$(curl -sS -o /dev/null -w '%{redirect_url}' -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/actions/jobs/$ID/logs")
curl -sSL "$U" -o /tmp/rv.log
echo "== errors:"
grep -nE "##\[error\]|throw|Exception|not recognized" /tmp/rv.log | head -10
echo "== tail:"
tail -25 /tmp/rv.log | cut -c1-200
