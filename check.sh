#!/bin/bash
cd /workspace/win3
TOKEN=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
curl -sS -H "Authorization: Bearer $TOKEN" "https://api.github.com/repos/Ansygroup/mute/pulls/971" | jq -r '"971 changed_files=\(.changed_files) head=\(.head.sha[0:8])"'
for j in 156132389383 156132796418; do
  echo "== job $j"
  U=$(curl -sS -o /dev/null -w '%{redirect_url}' -H "Authorization: Bearer $TOKEN" "https://api.github.com/repos/Ansygroup/mute/actions/jobs/$j/logs")
  curl -sSL "$U" -o /tmp/j.log
  grep -nE "error|Error|not ok|FAIL" /tmp/j.log | tail -5
  echo "--- tail"
  tail -12 /tmp/j.log | cut -c1-220
done
