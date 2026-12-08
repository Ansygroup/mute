---
name: security-review
description: security-review skill.
---

# Security review

Answers one question the owner asks: did anyone break into my accounts? Read only.

## Method

1. Pull every security and access notice from connected mail over a window (default 14 days): new sign-in, password changed, phone or email added, account locked, recovery codes, app grants, API keys created, verification codes.
2. Build one chronological timeline across every provider, never a list per provider. Each row: time, provider, event, location, IP, device, message id.
3. Match each access event against the known-devices file. A match is normal and says why.
4. Everything unmatched is flagged and ordered: password or recovery change from an unknown source, then phone or email added, then an unknown new login, then the rest.
5. Say what mail can and cannot prove, in the output, every time.
6. Never open a link in a security email and never use a code from one. Read only, report only.

## The known-devices file

`~/.mute/known-devices.json`, filled once by the owner. It is the whole value of this skill: without it every real sign-in looks hostile.

```json
{
  "cities": ["Cairo", "Giza"],
  "phones": ["iPhone 15"],
  "browsers": ["Safari", "Chrome on macOS"],
  "egress": ["203.0.113.10"]
}
```

## Run it

- `node /opt/mute/scripts/security-review.mjs --mail <fixture-or-export.json> --devices ~/.mute/known-devices.json --days 14`
- `--json` for machine use. `--now <iso>` pins the window for tests.
- With no mailbox connected it says it cannot tell you whether anything happened. It never reports a clean bill of health from silence.

## Output

A short verdict, then the timeline, then the limits of what mail proves.
