#!/bin/bash
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/releases/tags/mute-v0.10.10" \
  | jq -r '"release \(.html_url)\ntag \(.tag_name) published \(.published_at)\n" + (.assets[] | "asset \(.name) \(.size) bytes id=\(.id) url=\(.browser_download_url)")'
