#!/bin/bash
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/actions/runs?per_page=8" | jq -r '.workflow_runs[] | "\(.name) \(.head_branch) \(.status)/\(.conclusion // "-") id=\(.id)"'
echo "== stray release:"
curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/releases/tags/mute-v0.10.10-verify" | jq -r '.tag_name // "none"'
echo "== main release:"
curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/releases/tags/mute-v0.10.10" | jq -r '"\(.tag_name) assets=\(.assets|length)"'
