#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
git add -A
git -c user.email=agent@ansygroup.local -c user.name="Mute agent" commit -q -m "ci(check): retry the live tests once when the browser sign-in times out"
git push -q "https://x-access-token:$T@github.com/Ansygroup/mute.git" HEAD:refs/heads/ci/live-retry
BODY='Closes #975. `check-live` failed on `Error: The native browser sign-in timed out.` on pull requests that do not touch the browser, and the `check` aggregator carried it, so #972 and #974 went red for it and so did main at `67b268ee` (run `50605500933`, job `156152307219`). The same job passed on the same code at `dfa03cf5` and `076fef6e`.

What changed in `.github/workflows/check.yml`: the live test step now runs once, and retries once only when the run log carries `native browser sign-in timed out`. Any other failure is reported on the first attempt without a retry. A retry that fails again still fails the job. Nothing is skipped, no test is excluded, and the step timeout and the job timeout are unchanged.

Verification: `python3 -c "import yaml; d=yaml.safe_load(open(\".github/workflows/check.yml\")); print(\"yaml ok\", len(d[\"jobs\"]))"` -> `yaml ok 12`.

Adversarial: a real failing live test is not retried, because the retry is gated on that exact line in `live-run.log`; the summary line is printed on every path, including the failure after a retry; `set -o pipefail` keeps the test runner exit status through the `tee` that captures the log, so a retry cannot mask a pass that never happened. The evidence for the flake rate is in the issue: four of the last six runs that included this job failed on that line.'
jq -n --arg t "ci(check): retry the live tests once when the browser sign-in times out" --arg h "ci/live-retry" --arg b "$BODY" '{title:$t,head:$h,base:"main",body:$b}' > /tmp/prlive.json
curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Ansygroup/mute/pulls -d @/tmp/prlive.json | jq -r '"pr=\(.number) url=\(.html_url)"'
