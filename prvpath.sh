#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
git add -A
git -c user.email=agent@ansygroup.local -c user.name="Mute agent" commit -q -m "ci(release): install where the installer actually writes"
git push -q "https://x-access-token:$T@github.com/Ansygroup/mute.git" HEAD:refs/heads/ci/verify-path
cat > /tmp/vpath.md <<'BODY'
The first run of release-verify failed on its own install path, not on the release:

`Exception: ... throw "The installer wrote no C:\Program Files\Mute\mute.exe."`

The installer is per user. The release smoke installs and reads `%LOCALAPPDATA%\Programs\Mute` and the uninstall entry under `HKCU`, so that is where this job looks now. It also removes a stale install at that path before it starts, and refuses to run if one is already there.

Verification: the workflow parses, `yaml ok`, and the path now appears in both the clean step and the install step: `grep -n "Programs/Mute" .github/workflows/release-verify.yml` -> lines 61 and 83.

Adversarial: a leftover install fails the job before anything runs rather than passing on an old build; the runtime clean still covers `%APPDATA%\Mute` and `%LOCALAPPDATA%\Mute`, which are data, not the install directory, so the two removals cannot hide a warm cache behind a fresh install.
BODY
jq -n --arg t "ci(release): install where the installer actually writes" --arg h "ci/verify-path" --rawfile b /tmp/vpath.md '{title:$t,head:$h,base:"main",body:$b}' > /tmp/prvpath.json
curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Ansygroup/mute/pulls -d @/tmp/prvpath.json | jq -r '"pr=\(.number) url=\(.html_url)"'
