#!/bin/bash
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
echo "== part1:"
curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/releases/tags/mute-v0.10.10" | jq -r '.assets[] | select(.name|test("part1")) | "\(.name) \(.size) bytes"'
echo "== manifest:"
ID=$(curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/releases/tags/mute-v0.10.10" | jq -r '.assets[] | select(.name=="release-win32-x64.json") | .id')
curl -sSL -H "Authorization: Bearer $T" -H "Accept: application/octet-stream" "https://api.github.com/repos/Ansygroup/mute/releases/assets/$ID" | jq -c '{version, installer, runtime}'
echo "== SHA256SUMS:"
ID2=$(curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/releases/tags/mute-v0.10.10" | jq -r '.assets[] | select(.name=="SHA256SUMS") | .id')
curl -sSL -H "Authorization: Bearer $T" -H "Accept: application/octet-stream" "https://api.github.com/repos/Ansygroup/mute/releases/assets/$ID2"
echo "== smoke job:"
curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/actions/runs/50605502539/jobs?per_page=20" | jq -r '.jobs[] | "\(.name) id=\(.id) \(.conclusion) started=\(.started_at) ended=\(.completed_at)"'
