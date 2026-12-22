---
name: agent-memory
description: 'Persistent memory notes for facts the user states (preferences, decisions, context): add, search, list, forget. Idea adapted from the Apache-2.0 mem0 project (https://github.com/mem0ai/mem0, 69k+ stars); the store is a small dependency-free implementation, not copied code.'
---

# agent-memory

Persistent memory notes for facts the user states (preferences, decisions, context): add, search, list, forget. Idea adapted from the Apache-2.0 mem0 project (https://github.com/mem0ai/mem0, 69k+ stars); the store is a small dependency-free implementation, not copied code.

## Usage

- `node /opt/mute/scripts/memory-note.mjs add "black coffee" [--tags coffee,prefs]`
- `node /opt/mute/scripts/memory-note.mjs search "coffee" [--json]` | `list [--json]` | `forget ID`
- Data lives in $MUTE_DATA_ROOT/memory-notes.json (or `--file`).
- Store only durable facts the user stated, never secrets or credentials. Search before answering preference questions; forget on request.
