#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
git fetch -q --depth 1 "https://x-access-token:$T@github.com/Ansygroup/mute.git" main
SHA=67b268ee1697f96d2c8acfda2b4944a7508efe53
git fetch -q --depth 1 "https://x-access-token:$T@github.com/Ansygroup/mute.git" "$SHA" 2>/dev/null || true
git tag -f mute-v0.10.10-verify "$SHA"
git push -f "https://x-access-token:$T@github.com/Ansygroup/mute.git" "refs/tags/mute-v0.10.10-verify"
echo "tag pushed at $SHA"
