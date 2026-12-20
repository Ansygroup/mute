#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
rm -f codemap.py
git add -A
git -c user.email=agent@ansygroup.local -c user.name="Mute agent" commit -q -m "ci(release): verify a published release from nothing, on dispatch"
git push -q "https://x-access-token:$T@github.com/Ansygroup/mute.git" HEAD:refs/heads/ci/release-verify
BODY='A release is proven built, not proven runnable. The 0.10.9 first run failed at the runtime download while its smoke job only checked that a window appeared, and that machine already had the pack. This adds `.github/workflows/release-verify.yml`, dispatch only, with the release tag as its input.

What it does on `windows-latest`, in order: downloads the installer and `release-win32-x64.json` from the published release itself and checks the installer sha256 and byte count against the manifest; removes every runtime directory under `%APPDATA%\Mute` and `%LOCALAPPDATA%\Mute` and fails if one survives, logging what it held; installs silently, starts the app, waits for its window; sends a first message through the app API and fails unless a non-empty, non-failure assistant reply arrives; then checks that the first run actually fetched a runtime (over 100 MB in app data) and prints the tail of the app log. Every step throws with one clear line, the job exits non-zero, and the app log is uploaded as an artifact whether it passed or not.

It is dispatch only so a slow Windows run can never block an edition, and any published tag can be re-checked later without cutting a new release.

Verification: `python3 -c "import yaml; d=yaml.safe_load(open(\".github/workflows/release-verify.yml\")); print(\"yaml ok\", list(d[\"jobs\"]))"` -> `yaml ok [\"first-run\"]`.

Adversarial: a leftover runtime fails the job before install rather than passing on a warm cache; a missing or wrong installer hash fails before anything runs; a reply that starts with a failure word fails the job; and a first run that fetched nothing fails on the app-data size. The download time and the joined size are printed in the log rather than assumed.'
jq -n --arg t "ci(release): verify a published release from nothing, on dispatch" --arg h "ci/release-verify" --arg b "$BODY" '{title:$t,head:$h,base:"main",body:$b}' > /tmp/prrv.json
curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Ansygroup/mute/pulls -d @/tmp/prrv.json | jq -r '"pr=\(.number) url=\(.html_url)"'
