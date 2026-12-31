---
name: self-improve
description: Improve Mute from what the repository already learned. Use when a defect, a red check or a repeated mistake should become a rule, a test or a skill instead of a one-off fix.
id: self-improve
type: skill
aliases: [تحسين ذاتي]
---

# self-improve

Record which prompts and approaches scored well on a task (1-5) and recall the best ones next time, so the agent improves from its own history. Idea inspired by Hermes Agent self-evolution (NousResearch/hermes-agent, MIT; ideas only, no code copied).

## Usage

- `node scripts/skill-learn.mjs save --task "كتابة عنوان" --prompt "..." --score 4 [--tags أخبار]`
- `node scripts/skill-learn.mjs best --task "كتابة عنوان" [--json]` — recall the top-rated approach before doing the task again.
- `node scripts/skill-learn.mjs list [--json]`
- Data in $MUTE_DATA_ROOT/skill-learn.json. Rate honestly: 5 = publish as-is, 1 = unusable.
