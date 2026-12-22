---
name: quick-note
description: quick-note skill.
---

# Quick note

- Add: `node /opt/mute/scripts/quick-note.mjs add "the idea"` (one line, timestamped, stored in ~/.mute-notes.md or MUTE_NOTES_FILE).
- Recall: `node /opt/mute/scripts/quick-note.mjs list [N]` for recent notes, `search TERM` to find one, `--json` for machine use.
- Keep the captured text verbatim, in the owner's language (Arabic stays Arabic); do not rewrite or summarize the note.
- The notes file is plain markdown, so it stays readable and portable; back it up with the rest of the owner's files.
