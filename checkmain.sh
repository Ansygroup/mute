#!/bin/bash
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/actions/runs/50605500933/jobs?per_page=50" \
  | jq -r '.jobs[] | select(.conclusion=="failure") | "\(.name) id=\(.id)"'
