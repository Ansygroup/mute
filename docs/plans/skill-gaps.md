# Skill gaps: what is still missing after the guide port

Status: notes only. Nothing here is built, and no issue has been filed. Each item states the problem, what the code does today, and the smallest step that would show it is solved. No design is proposed and nothing here is scheduled.

Paths below were read at main `1436b01` on 2026-12-07, the day the guides were ported.

## 1. No learned behaviour with confidence and evidence

- Problem: Mute can save what it learned, but nothing records how sure it is or what made it think so, so a wrong lesson lives as long as a right one.
- Now: `skills save` and `skills patch` write free text (see `docs/src/content/docs/how-it-works/skills.md`). A learned skill has no confidence, no evidence count, and no promotion or demotion.
- Smallest proof: a learned skill record carries a confidence value and an evidence count, and a test shows that saving the same trigger twice raises its evidence count.

## 2. Token spend is not routed by task difficulty

- Problem: the cheapest model that can do the work is not chosen for the work; spend depends on whichever connection answered.
- Now: `task start` takes `model` only when the owner names one. Provider fallback exists for availability, not for cost.
- Smallest proof: one line per turn naming the model used and why it was chosen, plus a weekly cost figure that moves after the routing changes.

## 3. Evals are not tied to guide changes

- Problem: a guide can be edited with no measurement of whether the work got better, so the port rests on judgment alone.
- Now: one saved evaluation is quoted in `docs/src/content/docs/how-it-works/skills.md`. `tests/` holds no pass@k harness.
- Smallest proof: an eval definition with five capability cases and three regression cases, run before and after one guide change, reporting pass@3 and pass^3.

## 4. Guides carry rules that only a human notices are missing

- Problem: rules from six of the ported guides live inside existing guides rather than in their own files, so an edit to one of those files can drop a rule with nothing failing.
- Now: `tests/skill-compat.test.ts` checks structure (tool names, reference paths, foreign host tokens), not content. `connected-apps`, `work-detail`, `schedules-and-watches` and `travel` carry the load.
- Smallest proof: a test that fails when one named rule sentence is removed from `work-detail`, or a rule-to-guide map that is checked against the files.

## 5. The interruption judgment is not tunable

- Problem: how much is worth interrupting the owner for is one fixed rubric for every owner and every hour.
- Now: `work-detail` § Worth interrupting for sets that rubric. Notification preferences change what is watched, not how much is worth a nudge.
- Smallest proof: one setting or rule that changes nudge frequency and is read on the proactive path, shown by a test where the same prepared item is delivered or held depending on it.

## 6. Restaurant taste has no structured data

- Problem: the venue guide asks the model to use what the owner has liked, but nothing retrieves that as a list.
- Now: memory holds owner notes written by `memory_learn`; a restaurant task starts with no structured food preferences.
- Smallest proof: ten owner-stated food preferences retrievable in one read at the start of a restaurant task.

## 7. Tool results do not follow one shape

- Problem: every tool returns its own shape of text or JSON, so a caller cannot rely on a status, a summary or a next step being present.
- Now: tool descriptions define their own output; nothing enforces a common envelope.
- Smallest proof: one tool family returns a fixed set of fields (status, summary, next step, artifacts) and a test asserts the shape.

## 8. Merge note, not a gap

- The skill library table in `docs/src/content/docs/how-it-works/skills.md` is edited by two open pull requests (#316 and #317). Whoever merges second resolves two rows.
