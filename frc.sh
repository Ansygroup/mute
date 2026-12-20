#!/bin/bash
cd /workspace/win4
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
U=$(curl -sS -o /dev/null -w '%{redirect_url}' -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/actions/jobs/156134085031/logs")
curl -sSL "$U" -o /tmp/frc.log
grep -n "##\[error\]" /tmp/frc.log | tail -8
echo "--- 429 or docker:"
grep -nc "429" /tmp/frc.log
