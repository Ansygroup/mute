---
name: fresh-eyes-review
description: 'Review a design, spec or plan with reviewers that never saw the conversation, before any code is written.'
license: 'MIT'
metadata:
  title: 'Fresh-Eyes Review'
  category: 'Engineering'
  author: 'Mute'
  version: '1.0.0'
---

# Fresh-eyes review

The agent that wrote a design shares its own blind spots. A reviewer started in the same conversation inherits them: it has already read the rationale, so the gaps in the document look filled. This skill puts the document in front of reviewers that have not seen the conversation, before any code exists.

Idea adapted from google/elephant-goldfish-model (Apache-2.0, 27k stars): the elephant holds the project context and drafts, the goldfish reviews with fresh eyes. The steps here are Mute's own.

## When to use it

- A spec, design or plan exists and code is about to start.
- The owner asks "is this right?", "review this plan", "check the design", "before you build it".
- A change is big enough that one wrong assumption costs more than the review.

Not this: a diff that already exists (use `code-review`), a static page's visual checks (use `design-review`), or a second model's opinion on the same work (`cross-modal-review`).

## Steps

1. **Make the document the only handoff.** Save the design at a path the reviewers can read, and list the files, commands and symbols it names. Everything a reviewer needs is in the document and the repository. The conversation is not part of the handoff.
2. **Dispatch three reviewers in one step, in parallel, with `delegate`.** Each instruction stands alone and names the document path, the repository folder and one lens. Take the lenses from [references/REVIEWER-PROMPTS.md](references/REVIEWER-PROMPTS.md):
   - **Gaps** reads the document only, and finds what it assumes but never says.
   - **Fit** reads the document and the code it names, and finds claims about the codebase that are not true.
   - **Buildability** reads the document and its plan, and finds steps that cannot be checked or cannot run in that order.
3. **Refute before you report.** For every finding, open the document and the code yourself. Drop what the document already answers or the code already guards. A finding nobody can point at a line for is dropped, not softened.
4. **Write the report** to `design-review-<date>.md` beside the design: what was reviewed, the three lenses, and each surviving finding with its severity (blocks the build, fix before merge, later), the sentence it comes from, and the smallest change that closes it.
5. **Put the decisions to the owner.** Which findings to accept and which to reject, with the reason. Do not rewrite the design silently, and do not start the build while a blocking finding is open.
6. **Verify the handoff worked.** Read the report as the person who wrote the design: does every finding quote something that is actually in the document? A finding that misquotes the design is a reviewer error, not a design error, and it goes back to that lens instead of into the report.

## Drift

When code has moved and the design has not, run the same three lenses against the current code and write a dated drift report: for each disagreement, the document's line, the code's file and line, and which side is right. The owner chooses. Never edit the design to match the code without saying so.

## Rules

- **Fresh context is the whole point.** A reviewer that has read this conversation is not a reviewer. If a lens needs the rationale to make sense, the document is missing it; fix the document instead of passing the rationale along.
- **One lens per reviewer.** A reviewer asked for everything returns style nits.
- **Findings are reproducible.** The sentence, the file, the line.
- **No volume.** Three lenses, one pass. Blockers first; a report of forty nits buries the two that matter.
- **A review is not a test.** Passing it proves the document is clear, not that the build works.

## Output

The report path, the counts by severity, and the owner's decisions. If the owner accepts nothing, keep the report anyway; the next design starts from its findings.
