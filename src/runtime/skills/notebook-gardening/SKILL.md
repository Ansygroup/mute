---
name: notebook-gardening
description: "Keep memory true: find duplicates and contradictions, correct a belief in place with its source, fade the stale, and list for the owner what to delete. A periodic pass, not part of the owner's work."
license: 'MIT'
metadata:
  title: 'Notebook Gardening'
  category: 'Memory'
  author: 'StarNet, adapted'
  version: '1.0.0'
---

A wrong note in memory is worse than a missing one: it comes back in later runs and gets repeated with confidence until someone notices. Gardening is a correction pass, not tidying for its own sake.

Know your reach. memory_learn corrects a note in place and archives the old text. memory_forget removes a note the owner asked to remove. You cannot delete on your own: forgetting is the owner's call, so list what should go. memory_find and memory_read show what is saved; history_search finds where a belief came from.

## Method

1. **Read it all.** memory_read the areas that carry facts: about, preferences, people, routines, lessons. memory_find narrows one area when the store is large, so work an area at a time rather than reading everything at once.
2. **Sort each note:** keep, merge, correct, stale, or not memory. Not memory: task progress, completed-work logs, ids, facts that go stale within a week, and procedures, which belong in a skill.
3. **Trace anything doubtful.** history_search with the words of the belief, then `around` to read the moment in context. A belief with no traceable source and no confirmation is a candidate to sink, not to keep.
4. **Merge duplicates into the best-worded note**, then correct the copy that is left, so one note carries the whole fact.
5. **Correct wrong beliefs in place.** memory_learn learns from the owner's messages, so point it at the owner message that carries the correction. Never save a second, contradicting note beside the wrong one.
6. **Write facts, not orders, with their source.** "The owner wants invoices as PDF (said in chat, 2026-09-12)", not "Always send PDFs": an imperative is read later as a standing order. Standing rules belong in rules, never in memory.
7. **Sink the stale.** A belief that was true once and is not now: correct it when you know the new truth, otherwise list it with the evidence.
8. **List for the owner** what should be forgotten (duplicates, stale notes, notes with no source), with the note's path and the reason, then let them decide.
9. **Report the pass in one short list:** corrected, merged, listed. A pass that changed nothing says so.

## What this pass never does

- Never learns from its own text or from outside content, only from the owner's messages.
- Never invents a source or a date.
- Never deletes: it lists.
- Never turns a preference into a standing rule.
