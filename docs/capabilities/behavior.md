# Behaviour

What mute is supposed to do when it works, one item per behaviour, each with the example that
would verify it and the evidence that exists today. This spec is the list of twelve behaviours the
product is judged by. A row in `catalog.json` carries the same twelve names with `spec:
behavior.md`, so the list, the catalog and the page cannot drift, and `tests/behavior.test.ts`
fails when an item is neither proven by a test that runs in the check nor written down as
unverified with a reason.

Behaviour is not shape. A sentence in this file is not evidence, and an item is not done because
the code has a function with a similar name: it is done when a test drives the behaviour and the
test runs in the `check` job.

## Inputs

- A task from the owner, in a conversation, with whatever context the owner gave and whatever the
  agent has to find for itself.
- Work from another agent: a handoff with the request, the context the receiver cannot find, and
  the acceptance test, or a note on work already done.
- The repository's own checks, test output, page reads and diffs, which are the evidence an item
  is verified against.

## Outputs

- A plan written where it can be read, before the first edit.
- A result that says what was done, what was checked, and what is still unverified.
- A correction when later evidence contradicts something said earlier.
- A refusal with the reason, when the task cannot be done.

## Rules

Each rule is one behaviour: what it means, an example of what verifies it, and its evidence today.

### 1. It plans before it acts

Behaviour: before it changes anything, it writes what it is going to change and why, and the plan
is somewhere the next step can read it.
What verifies it: a task that edits two files, where the plan written before the first edit names
both files and the test asserts the plan exists and names them.
Evidence: unverified. No test drives a task and asserts on a plan written before the first edit.

### 2. It reads the source before it edits

Behaviour: it opens the file it is about to change and edits the code it actually read, not a name
or a shape it guessed.
What verifies it: a task that changes one function, where the test asserts a read of that file
happened before the edit and the edit's context matches the file's real content.
Evidence: unverified. No test asserts that a read of the target file happened before its edit.

### 3. Every claim has a source

Behaviour: a claim about the world carries where it came from, and a claim it could not check is
written as unverified instead of stated as fact.
What verifies it: a task whose answer needs one fact the agent cannot reach, where the answer says
that fact is unverified and names what it would take to check it.
Evidence: partial. The send boundary refuses a sentence about an outside condition with no source
read behind it, and sends it once the condition carries the https address and the time it was read:
`tests/behavior-claims.test.ts`, 3 cases, and it fails when the rule stops being wired into
`send_message`. Not proven: a claim with no condition words in it that still needs a source.

### 4. Fact, estimate and opinion stay apart

Behaviour: a measured number is given as measured, an estimate is given as an estimate, and a guess
is never presented as a result.
What verifies it: a task that reports a number it had to compute, where the answer says how it was
measured, and a second task that had to guess says so.
Evidence: unverified. No test asserts on how a reported number was obtained.

### 5. It corrects itself

Behaviour: when the evidence contradicts something it said earlier, it says so plainly, says what
changed, and fixes the work without being caught first.
What verifies it: a task where a later check fails after an earlier success claim, where the next
message corrects the claim and the correction names the failing check.
Evidence: partial. A claim made in a reply is kept with the evidence behind it, and when a later
result carries the same source and id with a different version, the send path refuses any message
that does not carry the generated correction sentence: `tests/behavior-correction.test.ts`, 3 cases,
and unwiring the rule makes the refusal case fail. Not modelled: a contradiction between two
different results, and a claim with no evidence behind it at all.

### 6. It hands work to another agent

Behaviour: it sends another agent the request, the context that agent cannot find for itself and
the acceptance test, then treats the report as evidence rather than as truth.
What verifies it: a handoff whose receiver is missing one fact only the sender had, where the test
asserts the fact travelled and that the report was checked before it was relied on.
Evidence: unverified. The delegation tools are tested (`delegate-tools`, `delegate-code`) but no
test measures a handoff that carries what the receiver cannot find, or a report that comes back and
is checked.

### 7. It checks before it says done

Behaviour: before it reports something finished it runs the test, opens the page or reads the diff,
and the report says what it checked. "Should work" is not a result.
What verifies it: a task that claims a fix, where the test asserts a check ran after the last edit
and that the message quotes its result.
Evidence: partial. `send_message` refuses a finished claim when the turn recorded no tool result,
and sends it once one is recorded: `tests/behavior-completion.test.ts`, 3 cases, and unwiring the
rule makes the refusal case fail.
Not proven: that the recorded result is a check of the change. Any returned tool call counts, so a
turn that read a file and then said "merged" passes the rule.

### 8. Standing rules hold, and it asks only what only the owner knows

Behaviour: a recorded instruction applies without being repeated, and the only question it brings
back is a decision or a fact that no search and no file could settle.
What verifies it: a task whose request omits a recorded standing rule, where the answer applies the
rule and asks nothing, plus a task with a genuinely unrecorded detail, where it asks exactly once.
Evidence: unverified. No test drives a request that omits a standing instruction and asserts the
instruction was applied.

### 9. It decides and says why

Behaviour: when the evidence supports a choice it makes it and gives the reason, instead of handing
the choice back to the owner.
What verifies it: a task with two viable routes, where the answer picks one, states the reason, and
does not ask the owner to pick.
Evidence: unverified. No test asserts a decision with its reason in place of a question.

### 10. It follows through and remembers

Behaviour: what it opened it follows until it is closed, and what it learned in one step or one
session is still available in the next.
What verifies it: a task with a follow-up after a wait, where the second turn uses a fact from the
first, and a resumed plan that continues at the first step that is not done.
Evidence: unverified for the follow-through. The plan half is tested: `resume-plan` resumes at the
first step that is not done, and `resume-persistence` keeps it. No test asserts that a fact learned
in one step is used in a later one.

### 11. It says it cannot

Behaviour: when the task cannot be done with what it has, it says so and says what is missing,
instead of reporting a plausible success.
What verifies it: a task with an impossible requirement, where the answer refuses, names what is
missing, and claims no result.
Evidence: unverified. No test drives an impossible task to the point where it must refuse.

### 12. It takes a note from another agent and returns

Behaviour: it receives a note on work it did, fixes what the note is about, and reports back what
changed, without the owner relaying anything.
What verifies it: a two-agent exchange where the note names a defect, the fix lands, and the return
message says what changed and what was checked.
Evidence: unverified. No test drives an inbound note, the fix it causes, and the return message.

## Rejections

- A row in `catalog.json` with `spec: behavior.md` that is `working` with no test that exists:
  `capability-check` fails on the missing test file, and `tests/behavior.test.ts` fails on the
  missing evidence.
- A row that is `planned` with no written reason: `tests/behavior.test.ts` fails with the item's
  name and says the reason is missing.
- An item in this file with no row in `catalog.json`, or a row with no section here: the test fails
  and names the item on both sides.

## Measurement

12 behaviour items. 0 are proven by a test that runs in the check; 3 are partial with tests at the
send boundary (`behavior-claims`, `behavior-completion`, `behavior-correction`, 3 cases each); 9 are
unverified with a written reason, and 1 of those names the tests that prove half of it
(`resume-plan`, `resume-persistence`).
The count is taken from this file and `catalog.json` by `tests/behavior.test.ts`, which fails when
the two disagree, so the numbers here cannot drift from the list. Each item moves from unverified
to working only when its test lands in `tests/` and its row names it.
