#!/bin/bash
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
U=$(curl -sS -o /dev/null -w '%{redirect_url}' -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/actions/jobs/156152307219/logs")
curl -sSL "$U" -o /tmp/mainlive.log
grep -nE "##\[error\]|Error:" /tmp/mainlive.log | head -6
