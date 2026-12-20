#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
git add -A
git -c user.email=agent@ansygroup.local -c user.name="Mute agent" commit -q -m "ci(release): a verify/ tag prefix keeps the release build out of the check"
git push -q "https://x-access-token:$T@github.com/Ansygroup/mute.git" HEAD:refs/heads/ci/verify-prefix
BODY='The `-verify` suffix was wrong: `mute-v0.10.10-verify` also matched `windows-build` (`mute-v*`), so a verification tag started a second release build. Only two workflows trigger on tags, `windows-build` on `mute-v*` and this one, so the fix is a prefix the release build cannot match.

`on.push.tags` is now `verify/mute-v*`, and the job strips a leading `verify/` to get the release tag: `verify/mute-v0.10.10` checks the `mute-v0.10.10` release. The dispatch input is unchanged.

Verification: `grep -rn -A 2 "tags:" .github/workflows/*.yml | grep -E "tags:|- '"` -> `release-verify.yml: - \x27verify/mute-v*\x27` and `windows-build.yml: - \x27mute-v*\x27`; `python3 -c "import yaml; yaml.safe_load(open(\".github/workflows/release-verify.yml\")); print(\"yaml ok\")"` -> `yaml ok`.

Adversarial: `mute-v*` is anchored at the start, so `verify/mute-v0.10.10` cannot match it and no release build starts; a dispatch still takes its tag from the input, so the prefix rule cannot change what a manual run checks.'
jq -n --arg t "ci(release): a verify/ tag prefix keeps the release build out of the check" --arg h "ci/verify-prefix" --arg b "$BODY" '{title:$t,head:$h,base:"main",body:$b}' > /tmp/prvp.json
curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Ansygroup/mute/pulls -d @/tmp/prvp.json | jq -r '"pr=\(.number) url=\(.html_url)"'
