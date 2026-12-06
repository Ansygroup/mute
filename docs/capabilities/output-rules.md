# Output rules

What Mute says is held to four rules, each the inverse of a habit that makes an
answer untrustworthy: the same shape twice, "done" with nothing behind it, a
condition guessed instead of read, and a wall of detail where one result was
asked for.

## Inputs

- `previous` — the text of the output before this one, or nothing.
- `next` — the text of the output being checked.
- `completion` — the sentence that claims a finished state, with its evidence:
  `{ source, id, version }` per item, where source is a source id, tool name or
  command, id is the record, sha or job id, and version is the digest or
  timestamp that proves this is the read that counts.
- `sourceConditions` — for each outside source a condition is stated about, the
  `https` address it was read from, the condition in the source's own terms, and
  the time it was read.

Limits: any UTF-8 text up to the size of a message; no limit on evidence count.

## Outputs

- `layoutShape(text)` — `{ length, form, headline }`, where length is short,
  medium or long, form is prose, bullets, numbered, headings, table or mixed,
  and headline says whether the first line stands alone.
- `repeatsShape(previous, next)` — true when the two outputs share a shape.
- `completionProblem(completion)` — undefined when the claim holds, otherwise
  the reason it does not.
- `sourceConditionProblem(condition)` — the same, for one source condition.
- `defaultOutput(output, askedForDetails)` — the one result by default, the
  result followed by the details when they were asked for.
- `outputProblems(input)` — every violation at once, empty when the output
  passes all four.

An empty or partial input is never a pass: a missing condition and a missing
piece of evidence are both refusals.

## Rules

1. Two consecutive outputs do not share a shape. The shape is read from the
   form and length, not the words, so the same facts said in prose after a list
   pass and the same list twice does not.
2. A finished state carries the evidence that produced it. A claim using done,
   finished, complete, merged, deployed, shipped, sent, booked or saved with no
   evidence is refused, and so is evidence with a blank source, id or version.
   A sentence that claims nothing is not held to evidence.
3. A condition about an outside source is read from that source and stored with
   the output: the `https` address, the condition itself, and the time it was
   read. An assumed licence, price or policy is refused.
4. The default output is the one result. Details are returned only when they
   were asked for.

## Rejections

Each refusal is one sentence, returned rather than thrown, so a caller can show
it next to the answer it belongs to:

- `This output repeats the shape of the one before it.`
- `A finished state needs the evidence that produced it, not a description of it.`
- `Every piece of evidence needs a source, an id and a version.`
- `A condition about an outside source must be read from that source.`
- `A source condition needs the https address it was read from.`
- `The condition itself is empty.`
- `A source condition needs the time it was read.`

## Where the fields live

Rules three and four need data the send tool did not carry, so `send_message`
takes three more optional fields: `conditions` — one `{ url, condition, readAt }`
per outside source a condition is stated about, `details` — the lines that belong
behind the result, and `detailsAsked` — whether the owner asked for them. A
message that breaks either rule is refused with the failure reason
`message_rules`, and the body that goes out is the result alone unless the
details were asked for.

## Measurement

17 tests: 10 in `tests/output-rules.test.ts` for the rules themselves,
six in `tests/reply-gate-rules.test.ts` for the gate, and one in
`tests/agent-guard.test.ts` that sends through the real tool and checks what
reached the owner. Every bad case is refused and every good case accepted.

The wiring is `createReplyGate.check` in `src/server/reply-gate.ts`, which every
message passes through on its way out. A refusal throws `ReplyNotVerified` with
the sentence above, so the model sees what is wrong and says it again; nothing
is rewritten on its behalf, because only the model knows what it meant. Before
this there was no rule and no test: a reply repeating the previous shape, or
claiming a finished state with nothing recorded in the turn, went out.
