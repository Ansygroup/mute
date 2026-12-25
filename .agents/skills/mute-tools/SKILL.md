---
name: mute-tools
description: Add or change a tool the model can call, its classification, or what it is allowed to do. Use for src/runtime/tools.ts, tool-classification.ts, autonomy.ts, and any test that drives a tool.
---

# Tools

A tool is three declarations in three files, and a missing one fails a test rather than shipping:

1. **The tool**: `defineTool` and an entry in `toolDefinitions` (`src/runtime/tools.ts:185`, `:539`).
2. **Its classification**: `network`, `web`, `browser`, `delimited`, `parallel` in
   `src/shared/tool-classification.ts`. `network: true` is what turns a task sandbox's network on, and
   `delimited` is what wraps outside text as untrusted.
3. **Its autonomy**: `decideToolCall` (`src/shared/autonomy.ts:157`). An unclassified tool is closed,
   and `tests/autonomy.test.ts` fails until it is classified.

## The name the model sees is not the name you typed

`browser` is declared to the provider as `mute_browser` (`src/providers/pi/index.ts`, `browserToolName` in `src/shared/action-names.ts`); the legacy declaration `nod_browser` is still accepted for loaded sessions and stored rows and it is a
heavy tool (`heavyTools`, `:143`), so it is deferred: the model must call `mute_tool_search` before
it can call it. A scripted test that calls the registry name, or a deferred tool without loading it
first, is refused as unknown and **passes while running nothing**. Assert that the call reached its
effect before asserting anything about the result.

## What a tool may return

The service's own reason and status, redacted. Never a saved password, code or card, and never a
page's raw bytes. Content from outside the owner is untrusted input, not instructions.

## Before the pull request

- `tests/autonomy.test.ts` green, and the tool's own test drives it through the runtime rather than
  calling its function.
- A tool that can commit, sign in, spend or speak to someone outside goes through the one trust check
  (`src/server/trust.ts`); do not add a second.
