#!/bin/bash
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
echo "== runs for tag:"
curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/actions/runs?per_page=5" | jq -r '.workflow_runs[] | "\(.name) \(.head_branch) \(.status)/\(.conclusion // "-") id=\(.id)"'
echo "== release:"
curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/releases/tags/mute-v0.10.10" | jq -r '"tag=\(.tag_name) url=\(.html_url) assets=\(.assets | length)"'
