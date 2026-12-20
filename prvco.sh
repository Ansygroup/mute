#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
git add -A
git -c user.email=agent@ansygroup.local -c user.name="Mute agent" commit -q -m "ci(release): check the repository out before running the driver"
git push -q "https://x-access-token:$T@github.com/Ansygroup/mute.git" HEAD:refs/heads/ci/verify-checkout
cat > /tmp/vco.md <<'BODY'
The job never checked the repository out. It downloaded the installer through the API, so nothing failed until the driver step:

`Error: Cannot find module 'D:\a\mute\mute\scripts\first-run-chat-windows.mjs'`

`actions/checkout@v4` is now the first step. Everything else is unchanged.

Verification: the workflow parses and the step order is `actions/checkout@v4, Resolve the release tag, Download the published installer and its manifest, Remove every runtime already on this machine, Install it, actions/setup-node@v4, Drive the app's own window and read its first reply, Show what the app wrote while it started, Check the runtime that the first run fetched, Keep the evidence`.

Adversarial: the checkout is the tag's own tree, so the driver script that runs is the one published with the release under test rather than whatever main holds later.
BODY
jq -n --arg t "ci(release): check the repository out before running the driver" --arg h "ci/verify-checkout" --rawfile b /tmp/vco.md '{title:$t,head:$h,base:"main",body:$b}' > /tmp/prvco.json
curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Ansygroup/mute/pulls -d @/tmp/prvco.json | jq -r '"pr=\(.number) url=\(.html_url)"'
