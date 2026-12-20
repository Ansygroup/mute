#!/bin/bash
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
CODE=$(curl -sS -o /tmp/dispatch.json -w '%{http_code}' -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/Ansygroup/mute/actions/workflows/release-verify.yml/dispatches" \
  -d '{"ref":"main","inputs":{"tag":"mute-v0.10.10"}}')
echo "dispatch http=$CODE"
head -c 400 /tmp/dispatch.json
