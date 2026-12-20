#!/bin/bash
set -eu
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
cat > /tmp/vwin.md <<'BODY'
The check could only say the window appeared, and the window appears before the engine starts: `desktop/main/main.mjs:3197` opens `setupWindow`, and `:3202` generates the access token that `:3244` hands to the engine. A run that stops at the window can pass on a dead app.

This drives the app the way a person does. `scripts/lib/browser-driver.mjs` gains an `attachTo` port: instead of launching Chrome it reads the app's own debugging port, picks the page the app shows, and returns the same object the rest of the checks already use, with no browser started or killed. `scripts/first-run-chat-windows.mjs` starts the installed `mute.exe` with `--remote-debugging-port`, waits for the port, walks onboarding to the composer, types the message, presses Enter, and reads the assistant bubble. `release-verify.yml` now runs that script in place of the token-based message step, installs Node 24 for it, and prints the app's own `logs\startup.log` afterwards with `if: always()` so a failure still leaves the evidence.

Verification: `node --check scripts/lib/browser-driver.mjs` and `node --check scripts/first-run-chat-windows.mjs` both pass, and the workflow parses: steps are `Resolve the release tag, Download the published installer and its manifest, Remove every runtime already on this machine, Install it, Drive the app's own window and read its first reply, Show what the app wrote while it started, Check the runtime that the first run fetched, Keep the evidence`.

Adversarial: a build that closes the debugging port fails with the port and the app's exit code named, rather than passing on a window; a page that never shows a composer fails after the walk; a reply that begins with a failure word fails the job; and the log step runs even when the driver fails, so the next run has the engine's own words.
BODY
jq -n --arg t "ci(release): drive the installed app's own window for the first reply" --arg h "ci/window-driver" --rawfile b /tmp/vwin.md '{title:$t,head:$h,base:"main",body:$b}' > /tmp/prvwin.json
curl -sS -X POST -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Ansygroup/mute/pulls -d @/tmp/prvwin.json | jq -r '"pr=\(.number) url=\(.html_url)"'
