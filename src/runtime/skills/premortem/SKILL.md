---
name: premortem
description: 'Premortem a plan before it is committed to: it has already failed, so say how. Gives the failure stories, the earliest warning sign for each, the one assumption several failures share, and the plan as changed. Use for "premortem this", "what could kill this", "stress test this plan" or "find the blind spots", before a launch, a hire, a contract, a large spend or more than a month of work.'
license: MIT
metadata:
  title: 'Premortem'
  category: 'Planning'
  author: 'Mute'
  version: '1.0.0'
---

Asked what could go wrong, people answer with polite risks. Told that the plan has already failed, they name the causes. That is the whole trick, and it is Gary Klein's pre-mortem (_Harvard Business Review_, 2007): keep the past tense from the first line to the last.

## When to use

- The owner says "premortem this", "what could kill this", "stress test this plan", "find the blind spots".
- A plan is about to be committed to: a launch, a hire, a contract, a large spend, more than a month of work.

Not this: work that already exists and needs breaking (`adversarial-review-pass`, `code-review`), a document that needs a reviewer with fresh context (`fresh-eyes-review`), or a decision that can no longer change.

## Method

1. **Get the real plan in front of you.** Read what actually says what will be done — the conversation, the file, the branch — not a summary of it. Three things must be clear before you write one failure: what will be done, for whom, and what counts as success by which date. Ask only for what is missing, one question at a time. A plan with no measure of success gets one first, because failure has nothing to be measured against.
2. **Say the failure once, with a date.** "It is <date>. It has failed. Here is what happened." Everything after this stays in the past tense.
3. **Write the causes.** Each one names a detail of this plan — a number, a person, a date, a dependency — so it would make no sense in another plan; is a chain of events rather than a noun ("no marketing" is not a cause); and could kill the plan, not merely annoy it. Usually four to ten. Then look where plans rarely look: the people who must say yes and gain nothing; the work after launch; a success larger than the plan can serve; what the plan depends on and does not control; what a rival or a platform does in response; the one person holding it all; the date nobody challenged.
4. **Give each heavy cause its own row.** Story (when it turned, and why nobody stopped it, under 100 words), the assumption everyone took for granted in one sentence, the earliest sign (something that can be seen or counted, with a date), and the cheapest test that would show it this week.
5. **Write the verdict.**
   - Most likely and most harmful, which are often two different causes.
   - The assumption under several causes at once. That is the finding.
   - The plan as changed, where every change names the cause it answers. "Think about the price" is not a change; "sell to ten people at full price before 1 March, stop below three" is.
   - The stop line: the number, on the date, that ends it. Written now, before anyone is in love with the work.
   - What the plan rests on and nobody knows.
6. **Hand it over.** Save the full premortem as `premortems/<slug>.md` in the workspace and give the owner the short version in the reply: the most likely failure, the shared assumption, and the one change that matters most. A sign is worth something only if somebody looks at it, so offer to put its dates into the plan or a schedule. Do not create the schedule or change the plan without their word.

## Rules

- **Past tense throughout.** "The launch slipped" produces causes; "the launch could slip" produces hedging.
- **Causes that would fit any project are padding.** Delete them; do not reword them.
- **Do not soften it because the owner is fond of the plan, and do not invent doom because the guide is called premortem.** A sound plan may come back with two small changes: say so.
- **Order, not percentages.** A probability here is a guess dressed as data.
- **A guide authorizes nothing.** It does not spend, send, book or change the plan; those stay with the owner.

## Check yourself

Every cause names something only this plan has. Every row has a sign with a date. Every change in the revised plan answers a named cause. The stop line has a number and a date. The short version carries all four parts: the failures, the signs, the one assumption, the changed plan.
