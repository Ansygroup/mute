#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
cat > /tmp/vp.md <<'BODY'
The `-verify` suffix was wrong: `mute-v0.10.10-verify` also matched `windows-build` (`mute-v*`), so a verification tag started a second release build. Only two workflows trigger on tags, `windows-build` on `mute-v*` and this one, so the fix is a prefix the release build cannot match.

`on.push.tags` is now `verify/mute-v*`, and the job strips a leading `verify/` to get the release tag: `verify/mute-v0.10.10` checks the `mute-v0.10.10` release. The dispatch input is unchanged.

Verification: `grep -rn -A 2 "tags:" .github/workflows/*.yml` -> `release-verify.yml: - 'verify/mute-v*'` and `windows-build.yml: - 'mute-v*'`; the workflow parses with `yaml.safe_load` -> `yaml ok`.

Adversarial: `mute-v*` is anchored at the start, so `verify/mute-v0.10.10` cannot match it and no release build starts; a dispatch still takes its tag from the input, so the prefix rule cannot change what a manual run checks.
BODY
jq -n --arg t "ci(release): a verify/ tag prefix keeps the release build out of the check" --arg h "ci/verify-prefix" --rawfile b /tmp/vp.md '{title:$t,head:$h,base:"main",body:$b}' > /tmp/prvp.json
curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Ansygroup/mute/pulls -d @/tmp/prvp.json | jq -r '"pr=\(.number) url=\(.html_url)"'
