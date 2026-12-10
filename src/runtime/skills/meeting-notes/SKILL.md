---
name: meeting-notes
description: Turn a meeting or voice-note transcript into an Arabic summary with decisions and follow-up action items, offline. Use when the owner shares call or meeting notes.
---

# Meeting notes

Run `node /opt/mute/scripts/meeting-notes.mjs --file TRANSCRIPT` (add `--json` for structured output). The transcript is one utterance per line, optionally prefixed with "Name:". The script reports participants, top topics, decisions, and follow-up actions in Arabic. No API key needed. Idea adapted from BasedHardware/omi (MIT).
