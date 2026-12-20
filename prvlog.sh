#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
git add -A
git -c user.email=agent@ansygroup.local -c user.name="Mute agent" commit -q -m "ci(release): print what the app wrote before asking it for a message"
git push -q "https://x-access-token:$T@github.com/Ansygroup/mute.git" HEAD:refs/heads/ci/verify-log
cat > /tmp/vlog.md <<'BODY'
The job could not say whether the engine started, so it now prints the evidence before it tries to talk to it.

`desktop/main/main.mjs:937` writes `%APPDATA%\Mute\logs\startup.log` through `writeDiagnostic`, and line 974 reads the same file back to find the previous start. The job's earlier listing stopped at the first twenty files and only showed Chromium caches, which said nothing about the engine. A new step lists every file the app wrote with its size, then prints the last 120 lines of `logs\startup.log`, and says plainly when that file does not exist.

It also settles where the access value comes from: `desktop/main/main.mjs:3202` generates it in the main process and passes it to the engine as `NOD_DESKTOP_AUTH_TOKEN` (line 3244). It is never written to disk, so scraping a log for `#access=` could never work on a packaged build. The next step for the first message has to be the app's own UI, not a token read from a file.

Verification: the workflow parses, `yaml ok`.

Adversarial: the step runs before the message step, so a run that cannot talk to the app still leaves the log in the job output; a missing log file is reported as a fact rather than swallowed; nothing in the runtime or reply checks changes.
BODY
jq -n --arg t "ci(release): print what the app wrote before asking it for a message" --arg h "ci/verify-log" --rawfile b /tmp/vlog.md '{title:$t,head:$h,base:"main",body:$b}' > /tmp/prvlog.json
curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Ansygroup/mute/pulls -d @/tmp/prvlog.json | jq -r '"pr=\(.number) url=\(.html_url)"'
