#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
git add -A
git -c user.email=agent@ansygroup.local -c user.name="Mute agent" commit -q -m "ci(release): find the access value where the app writes it"
git push -q "https://x-access-token:$T@github.com/Ansygroup/mute.git" HEAD:refs/heads/ci/verify-access
cat > /tmp/vacc.md <<'BODY'
The second run got past the install and the window and stopped at its own access-value lookup:

`No access value was found in what the app wrote, so the first message cannot be sent.`

A packaged Windows app writes nothing to a redirected stdout, so grepping `mute.log` was the wrong place. The step now searches the files the app writes under `%APPDATA%\Mute` and `%LOCALAPPDATA%\Mute` for `#access=`, waits up to five minutes, and prints what those folders hold before it gives up.

That run already proved, on the published 0.10.10 assets: the installer downloaded from the release and matched the manifest, no runtime was on disk before the first run, the silent install exited 0 after 53 seconds, and the window appeared after 58 seconds.

Verification: the workflow parses, `yaml ok`.

Adversarial: a file over 20 MB is skipped so a log scan cannot stall on a huge file; the wait is bounded at five minutes and prints the folder listing on failure so the next run has evidence instead of a bare throw; the reply check and the runtime check after it are unchanged.
BODY
jq -n --arg t "ci(release): find the access value where the app writes it" --arg h "ci/verify-access" --rawfile b /tmp/vacc.md '{title:$t,head:$h,base:"main",body:$b}' > /tmp/prvacc.json
curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Ansygroup/mute/pulls -d @/tmp/prvacc.json | jq -r '"pr=\(.number) url=\(.html_url)"'
