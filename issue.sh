#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
BODY='`check-live` fails on `Error: The native browser sign-in timed out.` on unrelated changes, and it takes the `check` aggregator with it, so a pull request goes red for something it did not touch.

Evidence:
- PR #972, head `1aacc612`: `check-live` failed on `The native browser sign-in timed out.`, `check` failed because it aggregates that job.
- PR #974, head `d203421e`: the same, job `156148750368`, and the only change in that PR is one line of `desktop/package.json`.
- main at `67b268ee`, run `50605500933`: `check-live` failed at 09:17:43Z, job `156152307219`.
- The same job passed on the same code earlier: on `dfa03cf5` and on `076fef6e`.

So the failure is the browser runner, not the tree. The job is also the only one that has to hold a live browser session for the whole shard, which is why it is the one that times out.

Fix, in the same pull request as this issue: one automatic retry of the live test step, and only when the failure text is the sign-in timeout. Any other failure is reported on the first attempt, and a retry that fails again still fails the job. Nothing is skipped and no coverage is reduced.

Measured before the fix: 4 red runs out of the last 6 that included `check-live` (the three above plus the earlier #972 run), all with the same line.'
jq -n --arg t "CI: check-live fails on a browser sign-in timeout that is not the pull request's fault" --arg b "$BODY" '{title:$t,body:$b}' > /tmp/issue.json
curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Ansygroup/mute/issues -d @/tmp/issue.json | jq -r '"issue=\(.number) url=\(.html_url)"'
