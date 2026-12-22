---
name: crew
description: Break a bigger task into a small agent crew (researcher, writer, reviewer) and run the roles in sequence, chaining each role's output into the next. Idea adapted from the MIT-licensed crewAI project (https://github.com/crewAIInc/crewAI, 61k+ stars); the runner is a small dependency-free implementation, not copied code.
---

# crew

Break a bigger task into a small agent crew (researcher, writer, reviewer) and run the roles in sequence, chaining each role's output into the next. Idea adapted from the MIT-licensed crewAI project (https://github.com/crewAIInc/crewAI, 61k+ stars); the runner is a small dependency-free implementation, not copied code.

## Usage

- `node /opt/mute/scripts/crew-run.mjs plan "topic"` — show the role plan for the default `content` crew.
- `node /opt/mute/scripts/crew-run.mjs step --crew content --role Researcher --input "..."` — get the role's instructions, then do that role's work yourself and pass the result to the next step.
- Crews live in `/opt/mute/.agents/crews/*.json` by default: `{ "name", "roles": [{ "role", "goal", "instruction" }] }`. That folder ships with Mute and holds the `content` crew. To add one, pass `--dir` (or set `MUTE_CREWS_DIR`) to a folder you can write, such as one in the task workspace, and put the JSON there. The script never guesses its folder.
- Instructions are English by default; keep each step's output short and factual.
