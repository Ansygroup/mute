#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
git fetch -q --depth 1 "https://x-access-token:$T@github.com/Ansygroup/mute.git" main
MAIN=$(git rev-parse FETCH_HEAD)
echo "main=$MAIN"
git tag -f verify/mute-v0.10.10 "$MAIN"
git push -f "https://x-access-token:$T@github.com/Ansygroup/mute.git" "refs/tags/verify/mute-v0.10.10"
echo "moved verify tag to $MAIN"
