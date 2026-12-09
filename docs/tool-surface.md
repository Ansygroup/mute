# A tool surface per client

Status: proposal. Nothing here is implemented. Every claim about the current code names the file and line it was read from; every number that was not measured says **not measured**.

## What exists today

Two filters already run, and they are in different places:

1. **Schema-level, per turn.** `src/providers/pi/index.ts:868` reads `input.allowTool`, and line 871 filters the tool list with it before the provider call: `.filter((tool) => !allowTool || allowTool(tool.name))`. When an allow list is present, `mute_tool_search` is not added (line 874). This is the filter that saves schema tokens.
2. **Execution-level.** `src/runtime/index.ts:771` refuses any call whose tool is not in `context.taskContext?.tools`, through `taskToolAllowed` in `src/runtime/tools.ts:1143`. `alwaysTaskTools` is exempt.

`src/runtime/prompt.ts:65` states the limit to the model: "This task is limited to these tools: …".

So the shape of the feature already exists. What is missing is where the list comes from.

## What is missing

- **The list is per task, not per client.** A task created with a tool list gets a narrow surface; an ordinary chat turn gets the full one. There is no ceiling per channel, per client or per model.
- **No stored ceiling.** `channel_settings` holds provider and enabled state per channel (`src/server/app.ts:477`), and `model_connections` holds model connections. Neither carries a tool ceiling.
- **No kill switch.** There is no environment variable that forces a surface, so a bad ceiling would need a revert.
- **Skill-declared tools are ignored.** `src/providers/pi/skills.ts` parses `tools` from a skill's frontmatter and exposes it as `tools(name)`, but a search of `src/` finds no caller. A skill cannot narrow the surface to the tools it needs.

## Design

One function computes the surface for a turn, and both filters consume it:

```
surface(turn) = clientCeiling
              ∩ modelCeiling
              ∩ taskAllowList        (when the turn is a task)
              ∩ skillTools           (when a skill is selected)
              ∪ alwaysTaskTools      (execution exemptions stay)
```

- `clientCeiling`: the largest surface a client may see, stored where that client is configured. A chat channel, a desktop session and an automation each get a row; `null` means no ceiling.
- `modelCeiling`: the same idea per model connection, because a small model degrades faster on a wide schema than a large one.
- `taskAllowList`: today's `taskContext.tools`, unchanged.
- `skillTools`: the skill's declared `tools`, already parsed and currently unused.

The intersection is applied at assembly time (`input.allowTool`), not at call time, so the schemas the model receives are the narrow set. The execution check stays as the second line of defence and reports the same list in its error.

**Kill switch.** One environment variable, `MUTE_TOOL_SURFACE=off`, makes `surface()` return the unrestricted list, so a bad ceiling is one restart away from being neutralised without a revert.

**Storage.** Two options, and the choice depends on a question this document cannot answer:

| Option                    | Where                                         | Cost                                    |
| ------------------------- | --------------------------------------------- | --------------------------------------- |
| Reuse `channel_settings`  | add a `tool_surface` text column per channel  | one migration, one writer, no new table |
| New table `tool_surfaces` | `(owner_id, client_kind, client_id, ceiling)` | a migration, a reader, an admin surface |

The first covers channels only. The second covers channels, desktop sessions and automations uniformly. The second is the one that matches what a user means by "this client".

**Surfaces, not lists.** A stored ceiling is a named surface (`verbs ⊂ core ⊂ starter ⊂ full` in the gbrain model this borrows from), not a hand-written list per client. Four named surfaces with a fixed membership are easier to reason about and cheaper to test than N lists.

## What has to be true before this ships

- A turn with no ceiling must behave exactly as it does today. The default is no change.
- A skill that declares tools must not silently shrink a surface below what the task needs; the intersection must be logged with the reason each tool was dropped.
- The number of tools actually exposed must be measurable per surface. Today it is **not measured**; the command to add is a small script that builds the tool list for a given surface and prints its length, in the same shape as `scripts/skill-catalog.ts`.

## Cost

**Not measured.** The work is one function, one storage change, one kill switch, and tests for the four inputs. No estimate is given here because no one has written the code yet; an estimate without a measurement is the thing this repository's proof page exists to avoid.
