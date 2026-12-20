#!/bin/bash
cd /workspace/win3
TOKEN=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
for j in 156133083114 156133302256 156133379175; do
  echo "== job $j"
  U=$(curl -sS -o /dev/null -w '%{redirect_url}' -H "Authorization: Bearer $TOKEN" "https://api.github.com/repos/Ansygroup/mute/actions/jobs/$j/logs")
  curl -sSL "$U" -o /tmp/job.log
  grep -nE "\[error\]|error TS|not ok|✗|warn\]" /tmp/job.log | tail -6
done
