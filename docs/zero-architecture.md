# The Zero system architecture: four parts, their sizes, their latencies, and which one does the work

Status: proposed 2026-12-31 by the Zero lane. Nothing downloaded, nothing trained, nothing spent.
Numbers marked _(measured)_ come from a run tonight, and each one names the run it came from: the
reference port of Zero on this machine for the judge, the trainer and the curriculum counts, and the
writer and voice lanes' runs for register, pace, delivery and noise. Numbers marked _(estimate)_ or
_(arithmetic)_ are not measurements - they come from parameter counts and memory bandwidth, and they
are the ones to re-measure on his hardware before anyone quotes them to him.

## The verdict first

**Three of these four parts together are still weaker than one 7B at open-ended writing. They are
faster by an order of magnitude, and on the turns a phone assistant actually gets - commands, recall,
short replies - they are as good or better, because two of the four cannot invent anything.**

So this is not an architecture that beats a large model. It is an architecture that fits the
constraint he set (first token under a second, on his machine, no account), and a 7B does not fit it:
at Q4 a 7B is about 4.5 GB of weights and takes 2-4 seconds to its first token on a laptop CPU. If
the constraint were "best answer, take your time", the honest recommendation would be one 7B and none
of this document.

**Two parts carry their weight in numbers that are not accuracy.** The diacritiser produces **0 of 32
MSA case endings** in Egyptian and preserves the letter skeleton structurally, which is why it ships
with no training run at all; the judge catches **2 of 6** injected errors and the other four are fluent
substitutions no single transcript can show. Both are in the table below with their size and latency,
and both are worth more than a part that only works after a corpus and a card.

**And quality wins the tiebreak, by his own instruction.** Every axis is still measured and stated,
but where two conflict the answer is the better model with a sane ceiling: a specialist that is 20-30 MB
bigger and materially better is in; one that is ten times bigger is not. So nothing below is trimmed to
hit a size target. Where a model needs 1280.8 MB to be good, the document says 1280.8 MB and states what that
costs, because he has said he will pay size for quality - and a document that shrinks its models to look
light is arguing against his stated preference.

## The eight parts, one table, and where each number came from

He asked for an architecture with each part's size and latency. Here are the eight parts as they stand
tonight, one line each. **A number marked _reported_ came from a lane's run tonight and has not been
re-measured for this document; a number marked _measured_ is one this document's own port produced;
_arithmetic_ is neither.**

| #   | part              | what it is today                                 | size              | latency                                                                   | state                                                                                          |
| --- | ----------------- | ------------------------------------------------ | ----------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1   | ear               | TinyASR                                          | 29.8 MB           | 41-73x realtime on one core _(reported)_                                  | built                                                                                          |
| 2   | eye               | waraqa, a teacher standing in for the encoder    | 82 MB             | 26 ms for a local screen read _(reported)_                                | built                                                                                          |
| 3   | tongue            | Piper, Emirati, female                           | 63.5 MB           | 0.08-0.10 s to first audio, 1.4-1.8 words/s _(reported)_                  | built                                                                                          |
| 4   | timing            | pitch and pause shaping over the tongue's output | code, no weights  | pitch 1.6x to 4.99 semitones, four pauses matching his shape _(reported)_ | built                                                                                          |
| 5   | diacritiser       | arbtok with `lect='ar-EG'` behind `align_guard`  | not measured here | 1 ms per sentence _(reported)_                                            | built, and it needs no training run - see below                                                |
| 6   | judge             | four hashed-perceptron heads                     | 176 KB            | 57 us mean, 83 us p95 _(measured)_; 53 us over the ear _(reported)_       | built, and closed at its honest limit                                                          |
| 7   | writer            | Qwen3.5-2B, Q4_K_M                               | 1280.8 MB         | 0.9-2.5 s to first token on a laptop CPU _(arithmetic)_                   | **not built, and the only part that is not** - the corpus and the adapter need one rented hour |
| 8   | tools and actions | the existing Mute tool registry                  | code              | 0-50 ms in process                                                        | built, and deliberately a pointer rather than a ninth design                                   |

Two of these are worth more than their size suggests, and neither was the expectation when the night
started: the diacritiser, which turns out shippable with no training at all, and the judge, which
turns out to have a hard ceiling that is worth writing down rather than working around.

**Row 7 is the honest exception and it should be read as one.** Every other latency in this table came
from a run tonight. The writer's 0.9-2.5 s is arithmetic from parameter count and memory bandwidth, on
a model nobody has loaded on this hardware, and it is the only part with no run behind it. That is not a
reason to soften the number; it is the reason the number is worth one rented hour to replace with a
measured one.

## What Zero is, settled: one brain and small sensors

The decision is his and it settles the frame: **it speaks Zero, and everything is inside Zero** - not a
bundle of separate models. The executable form of that, which he did not object to, is:

**Zero = one brain + small sensors: a brain, an ear, an eye and a tongue.**

- The **ear**, the **eye** and the **tongue** are not separate models. They are senses that feed one
  brain, the way an ear is not a second mind. The tongue is a sense like the other two, not a service
  that happens to exist: it encodes the brain's output the way the ear encodes its input, and it obeys
  the same rule - it delivers, it does not decide.
- A sensor **encodes, it does not decide**. The eye is not an OCR model that reasons; it is a small
  encoder that turns pixels into a representation the brain reads. That is exactly why it can be small
  and fast - it delivers, it does not think.
- The **brain** is the only thing that is trained, the only thing that improves, and the only thing
  whose size is allowed to matter.

**The size consequence is the point.** The weight of the system sits in one place instead of four, and
the sensors stay small because they have no opinions. That is what makes the phone floor achievable at
all, and it changes the floor's composition: the phone carries the judge, the ear, the eye encoder, a
voice encoder and a small brain - not four peers of equal standing.

| what the phone carries | size                               | note                                                                                                         |
| ---------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| judge                  | 176 KB                             |                                                                                                              |
| ear (sensor)           | 29.8 MB                            | TinyASR-class encoder                                                                                        |
| eye encoder (sensor)   | ~26 MB                             | waraqa's 82 MB is the teacher until the encoder matches it                                                   |
| **senses, all in**     | **~56 MB**                         | this is the number for the senses alone, and it is the reason the writer dominates the floor                 |
| writer (the brain)     | **1280.8 MB** (Qwen3.5-2B, Q4_K_M) | **the same weights as the laptop** - not a smaller phone model. Apache-2.0, so its NOTICE ships with the app |
| **phone floor**        | **~1.34 GB**                       | 56 MB of senses plus 1280.8 MB of writer, and the writer is 95% of it                                        |

The 56 MB figure is the senses-only number and stays in the document because it explains why the
writer is the whole floor question. The full per-sense accounting, with the number that decides each
one, is in "Where each sense runs" below.

### The ear and the tongue are one organ in two directions

Worth stating because it saves a design: the ear turns audio into what the brain reads, the tongue turns
what the brain writes into audio. They are the same transform inverted, they share the same vocabulary
of units, and they should share the same compression work.

- **Whatever compresses one should be tried on the other before it becomes two designs.** If a 31 MB
  ear encoder works, the first candidate for the tongue is the same architecture run backwards, not a
  new model picked from a leaderboard.
- **The evaluation is mirrored too**: the ear is scored on what it got wrong in the transcript, the
  tongue on what a listener heard wrong. Both are per-language, and Arabic is where both will be
  weakest.
- **One consequence for the corpus**: a turn where the owner corrected a transcription is training data
  for the ear; a turn where he re-recorded or edited a spoken reply is training data for the tongue.
  They are different records in the same corpus, and the recorder should mark which.

### Where each sense runs, and the cost test that decides it

The rule: **a sense stays at its source, because moving data costs more than computing it where it
already is.** It is a design principle with a test attached - anything that moves between the two
devices has to justify the move against the cost of computing it locally - and applied to the four
senses it gives one answer per sense, each with the measured number that decides it.

| sense              | where its data is born       | the number that decides it                                                                                                                                                                                                                                 | runs on                                                                      |
| ------------------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| ear                | the microphone, on the phone | TinyASR is 29.8 MB and 41-73x realtime on one core, so the phone carries it without noticing; sending audio to the laptop would add network latency, battery and a failure mode for no gain                                                                | **phone**                                                                    |
| eye                | the screen, on the phone     | a screenshot is 1-3 MB and sending it costs 50-100 ms; the local resident-daemon read of the same screen is 26 ms. Transport costs more than the work                                                                                                      | **phone**                                                                    |
| tongue             | the text the brain produced  | the shippable voice is Piper at 63.5 MB, first audio in 0.08-0.10 s, so neither size nor first audio decides the device any more. What is still unmeasured is Piper's synthesis speed on a phone, and until it is measured the placement stands as written | **laptop today; the phone is the target once the on-phone rate is measured** |
| brain (the writer) | -                            | 1280.8 MB. **The same weights on both devices**, because the phone is the product and must not depend on a second machine                                                                                                                                  | **both**                                                                     |

**The phone is the product; the laptop is an accelerator.** That is the inversion that decides the
floor. The same writer weights ship on both devices - not a small one and a big one - so nothing is
missing when the laptop is away, only slower, and there are no upgrade tiers between the two builds.
The senses are ~56 MB; the writer is 1280.8 MB; the floor is ~1.34 GB and the writer is 95% of it.

| what the phone carries                  | size                                                     |
| --------------------------------------- | -------------------------------------------------------- |
| ear (TinyASR-class encoder)             | 29.8 MB                                                  |
| eye (encoder)                           | ~26 MB, once waraqa's teacher is replaced by the encoder |
| judge                                   | 176 KB                                                   |
| deterministic tools, templates, the app | code                                                     |
| **phone total**                         | **~56 MB of senses plus the app**                        |

### The degraded case, which follows from the same rule

Laptop away means the tongue is out of reach, so replies arrive as text. That is not a fallback mode and
not a reduced product - it is the same system with one sense temporarily unreachable, and it says which
one. **Writing still works, because the writer is on the phone too.** Only the speaking moves.

### The writer's size is a floor question now, not a laptop question

Every 100 MB of writer is felt on a phone, so the question is not "which writer fits the laptop" but
"what is the smallest writer that writes correctly", and that number sets the floor. The writer lane is
measuring it; when it comes back, it replaces the 1280.8 MB above and the floor moves with it.

One honest limit that follows, and it is not resolved by hoping: **if the smallest correct writer turns
out to be around 1.9 GB, a 3 GB phone cannot hold it beside Android**, and then the floor moves rather
than the requirement shrinking. The options at that point are a device class with more memory, a
quantisation that costs quality, or a smaller writer that writes less well - and that is a product
decision for him, not something to be assumed away in a document.

### One rule this supersedes

The writer plan's earlier fallback - "if the speed probe fails, use the 0.6B" - is superseded. With the
same weights on both devices there is no second model to fall back to, so the levers are quantisation
(Q4 to Q3), a shorter prompt budget, and honest reporting of the latency, not a change of model
identity. The speed probe still exists; what it switches is the quantisation and the prompt budget.

### Register is a capacity limit, and the answer is distillation

**Measured, and it is the finding that decides the writer plan.** The 2B answers correctly and cannot
speak. Four prompt strategies were tried against it - instruction, demonstration, explicit markers -
and every one produced written prose, or truncated prose, or one fluent and content-free "بص بص بص".
The same prompts against Qwen3.5-4B produced real Egyptian at the first attempt. So the difference is
not the prompt, the temperature or the format: **register lives in capacity**, and no amount of prompt
engineering moves a 2B into spoken Arabic it does not have.

The plan that follows is three steps:

| step    | what it does                                                                                                      | the number that governs it                                                                                                                                                                             |
| ------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| teacher | the 4B generates task-shaped spoken Arabic - the tasks the product actually does, said the way a person says them | 4B produced Egyptian first try on the prompts that failed on the 2B _(measured)_                                                                                                                       |
| filter  | drop what is not spoken, drop what does not answer                                                                | a pilot yielded **1 usable pair in 4** _(measured)_, and the failures were systematic - role-play framing and refusing the task - so the filter is a list of named failure modes, not a taste judgment |
| student | QLoRA on the 2B                                                                                                   | 5 GB at QLoRA, 9-10 GB at LoRA, the same card question already in the writer plan                                                                                                                      |

**Acceptance is register and content and speed together, and any one alone is a failure.** Register
without content is the parroted line above. Content without register is what the 2B does today. Both
without speed is a writer the phone waits on. A pair that passes the filter is not yet a passing model.

Still arithmetic: the corpus size. At 1 usable in 4, 2,000 kept pairs cost about 8,000 generations, and
nothing has measured yet whether 2,000 pairs move register at all.

### The voice has a pace ceiling, and it puts a word limit on the writer

**Measured.** Piper is 63.5 MB and starts speaking in 0.08-0.10 s, which is fast enough that
first-audio latency stops being the interesting number. What it cannot do is speak at conversational
pace: **1.4-1.8 words a second**, against **3-4 words a second** for a person talking. Emphasis and
clause-role rate redistribute time inside an utterance; measured on identical text they leave the total
identical, so they buy rhythm and not speed. Pushing `length_scale` toward conversational pace breaks
the voice - it stops sounding like a person and starts sounding sped up.

**So short answers are the mechanism, not a preference.** At 1.4-1.8 words a second, a turn that lands
under six seconds is **8 to 15 words**, and that is a hard constraint on the writer rather than a style
note: **5 of 5** measured replies at that length finished inside six seconds. The writer's job
description changes with it - a short, complete, spoken answer is the deliverable, and a longer one is a
defect even when every sentence in it is correct.

The voice is the Emirati Piper voice, female, per his decision tonight, and CLArTTS is retired as the
reference.

### The diacritiser ships without a training run

Arabic text without its marks is ambiguous, and the assumption all night was that reading it correctly
would cost a training run. It does not. **arbtok with `lect='ar-EG'` behind `align_guard` produces
75.5% Egyptian marks, 0 of 32 MSA case endings, at 1 ms per sentence, Apache-2.0, and the letter
skeleton is preserved structurally** - the marks are added, no letter is changed. _(reported,
2026-12-31.)_ Fusha takes libtashkeel at 92.0%.

Two things make this worth more than its accuracy. It **costs no training**, so it ships the day it
was measured rather than after a corpus and a card; and the 0 of 32 is the number that matters more
than the 75.5%, because MSA case endings appearing in Egyptian speech is the specific way a diacritiser
makes a phone assistant sound like a newsreader. The letter-skeleton property is what keeps it safe to
put in front of a model at all: a diacritiser that can move a letter is a transcription step wearing a
diacritiser's name.

### Delivery is planned, not harvested

**Measured, and it removes a design idea that looked free.** The incremental turn was meant to buy
thinking time: speak the first clause, and use the gap to plan the next one. It does not, because the
voice outruns the writer by an order of magnitude - RTF 0.04 - so there is no real latency to convert,
and every gap collapses to whatever floor is set. Measured with a fast writer and with a slow one, the
gap came out at **150 ms at every gap**: a metronome, not rhythm.

So the gap is **decided**, by clause role and by the weight of what the clause says, and the incremental
turn only supplies the room for that decision rather than the decision. The clause that carries the
answer gets the pause before it; the connector does not.

One Arabic trap, measured: the stress rule puts weight on a number, and a digit test does not fire on
«تلات» or «عشرة», because Arabic replies write numbers as words. Without a number-word list in front of
the digit test the stress landed **1 of 5**; the list is part of the rule, not an optimisation of it.

### Noise cancellation does not pay, and it stays out

**Measured, word error rate before and after a suppressor, same audio:**

| condition        | before | after   |
| ---------------- | ------ | ------- |
| clean            | 5%     | 5%      |
| cafe, 10 dB SNR  | 10%    | 10%     |
| street, 5 dB SNR | 18%    | **23%** |

TinyASR is already robust, and the suppressor removes energy it was using. The idea is not wrong in
general; it is wrong here. It costs **5 points of accuracy in the noisiest place the product will be
used** and earns nothing in the quiet ones, so it does not go into the architecture on the strength of
the idea. A measurement showing a gain would bring it back.

### The honest limit of what he asked for

A single model that reads, writes, hears and speaks with no separate sensors at all needs far more data
and compute than we have, and it would be heavy on the device - which is the opposite of the base rule.
The sensor-plus-brain form is the executable version of what he asked for: it keeps one brain, one thing
to train, one thing that improves, and it puts the sensing where a phone can afford it. That difference
is stated here rather than glossed, because "everything inside Zero" and "one monolithic model" are not
the same request and only one of them is buildable this year.

### Teachers, not components - and every teacher has an exit

**waraqa, Nabra and Lahgtna are teachers, not parts of Zero.** They run today so the product works,
they generate the training data the sensors and the brain learn from, and then they are removed. They
are training wheels, not the engine.

| teacher          | teaches                                      | removed when                                                                  | exit stated as                                                                                 |
| ---------------- | -------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| waraqa (82 MB)   | the eye encoder, on his screens and his apps | the encoder matches waraqa on a frozen screen set, per screen class           | the encoder's accuracy is within a stated margin of waraqa's, on the same set, in the same run |
| Nabra            | the tongue encoder                           | the encoder's output passes the same listening comparison                     | a blind listening comparison, not a loss number                                                |
| Lahgtna (3.6 GB) | the brain's dialect and register             | the brain matches it on the dialect slice of the frozen evaluation            | per-dialect scores, not one aggregate                                                          |
| TinyASR (31 MB)  | nothing today - it **is** the ear            | if we ever build our own ear encoder, it becomes a teacher with the same rule | an encoder matching it on his own audio                                                        |

**A teacher with no exit becomes a dependency by accident**, which is what Lahgtna and Nabra already
are: 3.6 GB and a voice model that the product cannot yet do without. Naming them teachers is the first
step to removing them; naming them components would have made removing them a rewrite.

### Every member, with its role and its way out

| member              | role          | today                                                                     | becomes                                                                       | what removes it                                         |
| ------------------- | ------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------- |
| judge               | Zero's own    | 176 KB perceptron                                                         | retrained on his turns                                                        | nothing - it is ours and it is the cheapest thing here  |
| deterministic tools | Zero's own    | our code                                                                  | more templates from the turns that miss                                       | a template that never fires is deleted                  |
| memory              | Zero's own    | SQLite store                                                              | improves with use, no training                                                | cut back if the recall measurement says it does not pay |
| ear                 | **sensor**    | TinyASR, 31 MB, Apache-2.0                                                | our encoder, fine-tuned on his audio                                          | TinyASR becomes a teacher the day our ear matches it    |
| eye                 | **sensor**    | waraqa, 82 MB - **a teacher standing in**                                 | a small encoder fed by the screen diff                                        | the encoder matching waraqa on a frozen screen set      |
| tongue              | **sensor**    | Piper, 63.5 MB, MIT - the shippable voice; Nabra is the teacher behind it | a tongue encoder, on the phone or the laptop                                  | a blind listening comparison                            |
| brain               | **the thing** | Qwen3.5-2B Q4_K_M, 1280.8 MB, Apache-2.0                                  | distilled on his own traffic, with the 4B as the teacher that made the corpus | nothing - this is what Zero is                          |
| Lahgtna             | **teacher**   | 3.6 GB, on the laptop                                                     | training data for the brain's dialect                                         | the brain matching it on the dialect slice              |
| Qari                | **teacher**   | 4.4 GB, on the laptop                                                     | training data for reading                                                     | the brain covering its job on the eval set              |

**The two largest things in the system - Lahgtna at 3.6 GB and Qari at 4.4 GB - are both teachers on the
cut list**, and the system is designed to get smaller as it becomes more ours: 8 GB of teachers becoming
training data for a 1280.8 MB brain is the whole argument in one line. A feature list does not shrink; a
teacher does.

### The licence question splits in two, and the second half is the one that bites

A teacher is not a shipped component, so its licence question is different:

- **As a component** - may we ship it inside a paid product? waraqa: Apache-2.0 on both halves, read
  from the licence files. TinyASR: Apache-2.0, likewise. Piper: **MIT as reported by the voice lane
  tonight**, and the licence file is not in this document's read list, so it is recorded as reported
  rather than read. Nabra and Lahgtna: **not read yet**, and that is recorded as unread rather than
  assumed.
- **As a teacher** - may we train on what it produces? This is the same question the provider table
  answers for Gemini (no) and Groq (yes), and it applies here with the same force: **a teacher whose
  terms forbid training on its output cannot be a teacher at all**, whatever its licence says about
  shipping it. A permissive licence on the weights is not permission to distil from them.

**A third answer exists that is not a permission: silence.** A provider whose terms say nothing about
training on its output has granted nothing, so for this purpose it sits in the same class as one that
forbids it - a silent page is not a consenting page. Applied to the free providers Mute already calls,
that leaves exactly two lawful teachers: **Groq**, whose agreement makes outputs Customer Data and
carries no distillation clause, and **a local model under Apache-2.0**, whose licence permits
derivatives outright. The rest are forbidden (Google, Cloudflare, Cohere's trial), unlicensed
(Pollinations, flm, FreeLLMAPI) or unread (NVIDIA's trial, z.ai), and unread is not a third kind of yes.
That is why the writer's corpus is generated on hardware we rent from an Apache-2.0 model rather than
harvested from a free tier: the licence question disappears when the teacher is a file we are allowed
to copy.

For waraqa and TinyASR the Apache-2.0 grant covers use, modification and distribution of the work and
its derivatives, and neither carries a restriction on training from outputs; that is recorded as read.
For Nabra and Lahgtna the question is open, and until it is answered they are **running components with
an exit nobody has checked** - which is a worse position than either a component or a teacher, and it is
now written down as one.

### How this reconciles with the floor and with change detection

The sensor-plus-brain split is not just tidier, it is what makes the other two sections work:

- **The floor** stops growing with every capability, because a capability arrives as an encoder or as a
  training target rather than as another model with its own weights and its own decisions.
- **Change detection gets more valuable, not less.** The diff feeds a sensor, the sensor emits a small
  representation, and what carries between frames is the **brain's state** rather than the sensor's.
  A delta pipeline that ends in a 400 MB brain with a KV cache is worth far more than one that ends in
  four models each re-reading the same frame.

A new attention mechanism or a new training objective is not in here. That is a lab project measured
in years, its output would not run on a laptop, and writing a plan that pretends otherwise would be
the most expensive kind of ceremony.

## Part 1 - the judge: what runs before anything else

Zero as it exists now: four hashed-perceptron heads over 1024 features, deciding intent, route,
danger and privacy before any model is called.

|                        |                                                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| size                   | 23 label-rows x 1024 doubles = 188,416 B, about **184 KB** on disk (11 intent + 6 route + 3 danger + 3 privacy; ROUTINE is a live route class) |
| latency                | **57 us mean, 83 us at p95** _(measured, reference port, 1,115 decisions)_                                                                     |
| cold train             | 0.20 s in the port; 96 training steps in the app, once per launch unless a weights artifact loads                                              |
| cost to train          | already trained from the 336-row curriculum; retraining is seconds, no GPU                                                                     |
| what breaks without it | every turn pays a model call, nothing decides "this is money, ask first", and the dangerous-action gate has no input at all                    |

### The judge closes at 2 of 6, and the ceiling is the useful part

The same judge, run over the ear's transcript rather than over the text path, catches **2 of 6**
injected errors at **53 us**, and does it with **zero harm** - no clean case was flagged. _(reported,
2026-12-31.)_

**"The other four are fluent substitutions no single transcript can show"** is the sentence that
matters, and it belongs in the document rather than in a report, because it is what stops the next
person rebuilding the judge hoping for six. A substitution that is grammatical, in the right register
and wrong in one word leaves a transcript that reads perfectly: there is nothing in one string for a
judge to be suspicious of, and a judge that caught those four would be catching them by guessing -
which is the same mechanism that damages the clean ones. A judge that catches two and never damages a
third is a usable component. One that catches four by guessing is not.

**The gap, stated rather than implied: "zero harm" has no denominator.** The six is the injected
errors. How many clean transcripts the judge was shown, and how many of those it damaged, **was not
recorded** - so "zero harm" is a count of zero and not a rate, and a judge described as harmless
without that pair is a claim wearing a measurement's clothes.

**What does exist is the material, and it is real speech.** Four of his own voice notes, each with the
audio, its duration, and what TinyASR produced for it. One of the four carries an independent
reference taken from the app's own transcription path; the other three are TinyASR's output checked by
ear against the audio, and the file says which is which rather than letting all four pass as
references. They are held by the Zero lane as `tinyasr-clean-corpus-78a34eb6.txt` and are **not** in
this repository, because they are his voice and a document is not the place for them.

**That is a rule, not a circumstance: the corpus is held outside the repository on purpose, because it
is his own speech, and it should not be committed.** This repository is public. The pointer is the
whole of what belongs in the tree - not the transcripts, not the reference lines, not the audio paths.
A reader who finds the pointer, finds the file and commits it to be helpful has undone the reason the
pointer exists.

**So the true state is sharper than a gap: the material is not the problem, the harness is.** The
judge build that was measured at 2 of 6 cannot be reproduced from here. Four transcripts are few
enough that the result must never be written as a percentage - "0 of 4" or "1 of 4", with the four
beside it - and they must stay real speech. **Anything else would be TTS, which is exactly the
substitute that makes the rate meaningless**: a judge scored against synthetic audio is scored against
a signal it will never hear, and a clean set that is easy to generate is a clean set that proves
nothing.

The run itself is ten minutes, written here so the next person does not have to ask how it is done:

1. put the clean set through the judge build in question, unmodified, and record how many it flags;
2. where the six injected errors still exist, run them through the same build and the same input path,
   so the only thing that differs between the two sets is whether the sentence was damaged;
3. publish the pair - **how many clean transcripts were shown and how many were flagged** - and state
   the size of the clean set in the same sentence.

Six errors against four clean cases is a weak rate and should be written as one. It is still a rate,
which is what "zero harm" is not.

This is the part that is cheapest and does the most per microsecond. It is also the part most likely
to be quietly dropped by someone who thinks "the LLM can decide" - and the answer to that is the
4.3% unseen-language safety number and the whole reason the gate is not a model.

## Part 2 - specialists instead of one large model

Three narrow models, not one general one. Each is a base model plus a LoRA adapter, and each is only
loaded when its turn comes.

| specialist                         | size it needs to be good                                                                                                                                                                         | first token, laptop CPU _(estimate)_ | train cost                                                         | what breaks without it                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| tool-call writer (0.6B, Q4)        | ~400 MB. Formatting is a narrow task and 0.6B holds a schema; the upgrade is the 2B that already ships for the writer, so it costs no additional download when exact-match lands under 90%       | 0.2-0.5 s                            | 2,000-5,000 pairs, LoRA, ~8 GB card, hours                         | tool calls fall back to the teacher, so the turn needs a key and a network                |
| Arabic writer (Qwen3.5-2B, Q4_K_M) | **1280.8 MB, and that is the decided number** - measured against ten models on one question set, and the smaller ones write short Arabic like a form letter. Apache-2.0 with a NOTICE that ships | 0.9-2.5 s on a laptop CPU            | 2,000-5,000 pairs per language, LoRA, 9-10 GB card (5 GB at QLoRA) | short replies in Arabic come from the teacher, or from templates that read like templates |
| screen reader (no LLM)             | ~0 bytes, it is code                                                                                                                                                                             | 1-5 ms                               | none, it is rules over the accessibility tree                      | the model has to guess what is on screen, which is where invention starts                 |

The screen reader is deliberately not a model: the accessibility tree already names every control,
and a small rule set plus the existing `MacroStep` machinery turns it into text. Putting a model
there buys nothing and costs a second.

The reason to split rather than ship one 2B that does all three: a single adapter trained on mixed
tasks needs all the data at once and every task degrades the others' format. Split, each adapter is
small, loadable on demand, and retrainable without touching the others. The cost is memory when two
are resident, which is why the app loads one at a time.

## Part 3 - memory outside the weights

His life does not go into parameters. It goes into a local store the model reads from.

|                        |                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| size                   | SQLite with FTS5 over turns: about 500 B a turn, so **5 MB for 10,000 turns**, 50 MB for 100,000                                                        |
| latency                | 20-50 ms for a top-k retrieval over a day's turns _(estimate; FTS5 on a phone)_                                                                         |
| cost to train          | zero. It is an index, not a model                                                                                                                       |
| what breaks without it | the model has to hold his facts in its weights, so it either forgets them or invents them, and there is no way to correct a memory except by retraining |

This is the part that makes a small model usable: "what did Sara say about the flat" is answered by
retrieval, not by model capacity. It is also the only part that gets better every day without any
training at all.

## Part 4 - deterministic tools

A thing that cannot invent, because it does not generate.

|                        |                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| size                   | code, no weights                                                                                                                                       |
| latency                | 0-50 ms in process (open an app, set an alarm, read a setting)                                                                                         |
| cost to train          | zero                                                                                                                                                   |
| what breaks without it | every action becomes generation: the model writes the command, the command is sometimes wrong, and a wrong command on a phone is worse than a slow one |

The existing `LocalTools`, `Instant` and `ZeroDirect.plan` are this part. Their value is not that they
are fast; it is that a template either matches or does not, and a miss climbs instead of guessing.

**Part 8 is a pointer, and that is a decision rather than an omission.** There is a working tool
registry in Mute already - 25 tools in `toolDefinitions` and 27 actions behind `memory` and `mute`,
counted in `src/runtime/tools.ts` at `f37b2755` - and this architecture does not design a second
one. Two registries for one job would be two sources of truth for what the assistant can do, and the
failure that follows is the one this whole document is organised against: a list that is right in
one place and stale in the other, with nothing to say which one the phone read. A reader who asks
why part eight has no design of its own should read that as the design: **the tools stay where they
are, and Zero calls them.**

## One real turn, end to end

He types "ابعت لسارة اني جاي متأخر" and something answers. The budget, on a plain laptop:

| step                                                          | part    | ms _(estimate unless marked)_ |
| ------------------------------------------------------------- | ------- | ----------------------------- |
| keystroke to text (typed, no ASR)                             | app     | 16                            |
| judge: intent, route, danger, privacy                         | 1       | **0.06** _(measured)_         |
| memory retrieval (top 5 turns, FTS5)                          | 3       | 20-50                         |
| gate decision: danger HIGH, route HOLD, so ask before sending | 1 + app | 1-16                          |
| confirmation shown, owner taps approve                        | human   | 300-2,000 (not ours)          |
| tool-call specialist writes the call                          | 2       | 200-500                       |
| deterministic tool executes the send                          | 4       | 5-50                          |
| reply text: template, or the writer if it needs words         | 2       | 0-500                         |
| overlay render                                                | app     | 16                            |

**Machine time for the turn, excluding the human: 240-650 ms for an action turn, and 400-900 ms when
the answer has to be written.** That is where the second goes: the specialist's first token, not the
judge, and not the tools. Which is the argument for the split - the expensive part is only loaded
when the cheap parts say it is needed.

## Which part does the real work

In order, for the traffic Mute actually gets:

1. **Deterministic tools.** Most turns are "open this", "remind me", "turn that off". These never
   need a model at all, and the reason the assistant feels fast is this part.
2. **The judge.** It is 57 microseconds and it is the only thing standing between a small model and a
   payment. Its value is not accuracy in the abstract; it is that it decides before the expensive
   part runs.
3. **Memory.** Turns that mention a person, a date or a thing said before are decided here, and this
   is the part that makes the assistant feel like it knows him.
4. **Specialists.** Only writing needs them. They are the part with the most cost and the least
   share of turns, and the honest way to say it is: they are what makes Zero able to write, and they
   are not what makes it useful.

Ceremony, if anything here is: a specialist for a task that a template already covers, and any
retrieval step on a turn that names nothing. Both are easy to add and both cost a second.

## What this architecture cannot do, stated so nobody has to discover it

- It will not write like the teacher, in either language, on anything longer than a few sentences.
- The 2B will not speak Arabic by being asked to. Register is capacity, so until the distillation lands the
  writer produces correct written Arabic - which is not what the product promises.
- Three specialists do not add up to a 7B. They add up to a fast assistant that writes short things
  well and long things badly.
- Every specialist is another 400 MB to 1280.8 MB of download, another adapter to keep in step with the
  corpus, and another thing that can be stale.
- The judge's 176 KB and 57 microseconds are the whole reason this is worth building; if the judge
  were a model, the architecture would collapse back into "one big model, slowly".

## The memory claim, made ours

A vendor post (Hermes-Agent Community / Tensorwire, launching 2026-01-01) measures a built-in local
codebase memory against a standard multi-turn agent tool loop on one four-repo question: 39 tool calls
against 0, 23 round-trips against 1, fresh input tokens down 69.2%, cumulative tokens down 97.4%,
wall clock 9m50s against 1m14s. **That is a vendor's claim about their product and it is not evidence
for ours.** It is, however, the right shape of measurement, so here is ours, stated so it can be run
and so it can come out against us.

**What we measure: tokens and correctness per task, with memory and without, on a frozen set of his
real tasks.**

- **The set**: 40 tasks taken from his own traffic before any run, frozen, 20 Arabic and 20 English,
  stratified 10 recall ("what did Sara say about the flat"), 10 action ("send X to Y"), 10 writing,
  10 question. Frozen means the same 40 every time, with the same reference answers.
- **Arm A, no memory**: the model gets the current turn and nothing else, which is what Mute does
  today when retrieval returns nothing.
- **Arm B, with memory**: the model gets the top 5 retrieved turns, capped at 200 tokens, from the
  local store.
- **Recorded per task**: prompt tokens, completion tokens, total tokens, wall clock, and whether the
  answer is right (rules where it is structured, judged against the reference where it is prose), plus
  whether it invented a fact.
- **Reported**: mean tokens per task in each arm and the delta, mean latency and the delta, correctness
  in each arm with the count and a Wilson interval, and the invention count in each arm. Per class and
  per language, never one aggregate.

**What I expect, said before the run so it cannot be fitted afterwards:** the saving on his traffic
will be **much smaller than 97.4%**, and on action turns it will be about zero. The vendor's number
comes from an agent that re-reads a codebase at every step of a long loop; a phone turn does not
re-read anything, because there is nothing to re-read - the turn is one sentence and the state is the
phone. Where memory will show is the recall class: there the comparison is not fewer tokens, it is a
correct answer against an invented one, and the number that matters is the invention count, not the
token count.

**What would falsify the memory part of this architecture**: if the token delta is under 10% and
correctness does not improve on the recall class, memory is not paying for the retrieval step and
should be cut back to the cases that need it. That is a real possible outcome and it would not
embarrass the design - it would shrink it.

## The two-cadence loop, and who reviews

The failure list from section 7 needs a loop around it, and the loop needs a reviewer, or it is a
report nobody reads.

- **Nightly, automatic, no reviewer.** Collect that day's kept turns; deduplicate; append the day's
  failures to the list with their class, language and case. Nothing is trained, nothing is merged,
  nothing is sent to anyone. Output is a diff of the failure list and a count by class.
- **Weekly, with a reviewer.** Read the sessions that contain failures, group them by class, and
  propose a fix as a pull request - a curriculum row, a tool rule, a prompt change, or a note that the
  class is not fixable at this size. **The reviewer is Ahmed for anything that changes what the
  assistant says to him, and the merge-queue lane for anything that only touches code and tests.** A
  proposed fix is never merged automatically, and a class that has been proposed and rejected twice
  gets written on the board as accepted cost rather than proposed a third time.
- **Who reads the failure list daily**: nobody, by design. It is a store, and the weekly review is the
  only reader. A list that requires daily attention is a list that gets ignored by the third day.
- **What the review produces**, in this order: the classes that grew, the one class worth fixing this
  week, and the fix as a pull request. One class a week is the budget, because a week that fixes five
  things fixes none of them verifiably.

The gate on the whole loop is the one already in the plan: a failure is not training data until it is
fixed and promoted, and the promotion is a line in the pull request a person approved.

## Learning from users, not only from him

The constraint, from him and from what a product can defend: **each user's memory and that user's
improvement stay on their device; nothing about their traffic leaves it; what can be shared is opt-in
and carries failures, not conversations; and a user who declines stays declined, with no degradation.**

Three things follow, and the third is the one that decides whether any of it gets built.

### What a failure record can carry with nothing personal in it

Useful, and safe to share:

- the failure class from the fixed list (wrong_tool_argument, invented_fact, wrong_language, ...)
- the language and the dialect tag, not the text
- the tool or function name that was involved, and whether the call was right
- the judge's four labels and its confidence, bucketed to 0.1
- the shape of the turn: token bucket (0-50, 50-200, 200+), whether retrieval returned anything,
  which specialist answered, latency bucket, whether the user corrected it
- the app version, the model version, the corpus manifest id

Never, in any aggregated form:

- any text from the prompt, the answer, the screen, or a retrieved memory - including a "sample"
  field someone will inevitably add
- names, contacts, phone numbers, addresses, file names, app names that are not a fixed vocabulary
- exact timestamps or a device id, which turn an anonymous row into a trace
- anything that, combined with the class and the tool, identifies a person: "invented_fact, arabic,
  calendar tool, 3 turns" is already a story about somebody's week

And one aggregation rule that is easy to miss: **a bucket is only shareable when at least 20 distinct
users contribute to it.** Below that, a "shared" record is one person's record with a serial number
scratched off, and publishing the counts is publishing his week.

### How a user's model improves with no shared corpus at all

This is the honest version of "learns from users", and it needs no consent because nothing leaves the
device:

1. **The overlay, which already exists.** Up to 64 proven corrections per user, applied per decision,
   intent only, gate untouched. It is the cheapest personal learning there is: it costs a string in
   SharedPreferences and it is exactly right for "when I say 'the usual', I mean this".
2. **Per-user memory.** The local store from section 3 improves every day without training: more
   turns, better retrieval, fewer inventions.
3. **A per-user adapter, when there is enough of that user's own traffic.** A LoRA of 10-50 MB
   trained on-device from that user's kept turns, refreshed at most weekly, only while charging and
   idle. Cost: a few percent of battery a week, 10-50 MB of storage, and the risk of overfitting to
   one person's phrasing - which is why it is refreshed from a rolling window and never trained to
   convergence.

That is a model that gets better for one person without anyone's data moving. It is slower to improve
than a shared corpus for a brand-new user with fifty turns, and that is the only place a shared corpus
wins.

### The number that decides whether opt-in sharing is worth building

The shared corpus buys exactly one thing over the per-user path: **a better starting point for a user
who does not have enough of their own turns yet.** It cannot beat per-user data at personalisation -
the per-user adapter sees that person's actual turns, the shared one sees everybody's.

The arithmetic:

- a per-user adapter needs roughly **500-2,000 of that user's own turns** before it beats the
  un-adapted base; below that it overfits
- a shared adapter needs enough distinct contributors that it learns the task and not one person's
  habits: at least **~100 contributors**, and **~1,000 records per failure class** before it moves a
  0.6B adapter measurably
- so the shared corpus only pays for users in their first few hundred turns, and only once there are
  a hundred of them

**Which means: it is worth building at roughly 100 active contributors and 10,000+ shared failure
records, and it is worthless below that** - a shared set drawn from ten users is dominated by the
biggest contributor, which makes it one person's data with a consent flow and a server in front of it.
At his current scale it is not this problem. What to build now is the per-user path (overlay, memory,
adapter) and the local failure list; the sharing question comes back when the contributor count makes
it a question.

### What breaks without this section

If the only teacher is the owner's traffic, the model is fitted to one man's Arabic, one man's apps
and one man's habits, and every new user starts at a worse place than he did. If the fix for that is a
shared corpus of raw conversations, the product cannot be shipped to anyone who reads a privacy
policy. This section is the narrow road between those two.

## The fourth path: adapters that travel (federated), and why it is written down now

The three layers above keep everything on the device. The fourth is the one he asked for at 5:10:
train on their devices, and send the result back. The thing that travels is the **adapter** - 10-50 MB
of LoRA weights - and never text. It is the right shape. It is also the path most likely to be built
badly later, which is why the limits are written here while nobody is in a hurry.

### 1. The aggregation that actually defends the individual

Four defences, in increasing cost:

- **A floor on contributors per round.** An aggregate is only kept when at least 100 distinct devices
  contributed to it. Below that, averaging is not anonymising: with 5 contributors, the average of
  five adapters is five adapters with a decimal point.
- **Per-update clipping.** Each adapter's delta is clipped to a norm bound C before averaging, so no
  single device can dominate a round - which defends against both a heavy user and a poisoned device.
- **Noise.** Gaussian noise scaled to the clipping bound gives a differential-privacy style guarantee.
  This is where the honest accounting bites: the sensitivity of an average over n clipped updates is
  C/n, so the noise needed per parameter is small when n is large - but a LoRA delta is itself small
  and sparse, and a 0.6B adapter has ~1-5M trainable parameters. At a meaningful privacy budget
  (epsilon of 8 or below) the noise typically erases a large share of the improvement the adapter
  carried, and at the budgets that preserve the improvement it stops meaning anything.
- **Secure aggregation.** Devices mask their updates so the server only ever sees the sum. It protects
  against an honest-but-curious server and costs one extra round of key exchange.

**The honest conclusion, which the document states rather than implies:** if the noising that makes
an aggregate defensible also makes it worthless, then **the defence has destroyed the thing it was
protecting and federated learning should not ship in that form.** The cheaper, defensible design is
the one in the previous section - per-user adapters that never leave the device, and shared _failure
records_ with no content in them, which are far easier to defend because there is no text in them to
reconstruct. Aggregation of weights is the expensive way to get a slightly better starting point for
new users; a shared set of labelled failure shapes gets most of that for a fraction of the risk.

### 2. What one user's adapter gives away

An adapter is not anonymous, and the document says so plainly rather than selling it as such:

- **Membership and extraction.** A fine-tuned adapter can be prompted to reproduce strings from its
  training data, and an attacker holding one user's adapter plus the base model has a much better
  extraction target than the base alone. LoRA's low rank reduces but does not remove this: the
  adapter was trained on that person's turns and it carries their phrasing.
- **Inversion.** Even without verbatim recall, an adapter reveals distributional facts about one
  person's traffic - which languages, which tools, which hours.
- **Can we check an uploaded adapter is clean?** No, not in general. A malicious adapter is just
  weights; there is no test that proves it contains no trigger. What can be done is bounded and
  partial: bound the delta norm, run a probe set for behaviour that looks like a backdoor, compare
  against a reference adapter trained on public data. None of these is a guarantee.

**So the rule is a trust rule, not a filter:** only adapters produced by the app's own signed build,
by its own training code, on its own filtered corpus, are accepted at all; an adapter from an unknown
build is refused; and the aggregation still clips and floors because a trusted build on a compromised
device can still send a poisoned update. Any design that implies "we filter uploads" is describing a
check that does not exist.

### 3. Versioning: the problem nobody mentions

An adapter is only meaningful against the exact base it was trained on. An adapter trained against
model v7 and corpus manifest v3 is noise against model v9 - not slightly worse, noise - and a fleet on
mixed versions produces a pile of updates that cannot be averaged together.

- **Every adapter carries its pins**: base model hash, tokenizer hash, adapter schema version, corpus
  manifest id, and the app build that produced it. An adapter whose pins do not match the current
  model is refused, not "adapted".
- **A round is grouped by (base, corpus)**: never average across versions. If the fleet is split
  across three bases, that is three rounds, and two of them are probably too small to keep.
- **When the model moves**, an old adapter is not applied. The options, in order of honesty: discard
  it (the per-user path rebuilds from that user's own turns in a week or two); or use it on-device as
  a teacher for the new base - train the new model to match the old adapter's answers on that user's
  own turns, which is local and needs no sharing at all.
- **A fleet that updates monthly produces at most one usable round a month**, because a round needs
  100 contributors on the same pins. That is the cadence, and it is slower than the per-user path.

### 4. The sentence that keeps this from becoming a project before its time

**At his scale this is not the next thing.** With one user, there is nothing to aggregate: a federated
round of one is that user's adapter with extra steps and a server. The per-user path - overlay, memory,
on-device adapter - is the next thing, and it delivers the same promise ("it gets better for you")
without a server, a consent flow, or a privacy budget that erases the gain. This section exists so that
when the contributor count does arrive, the design is already the careful one instead of being
improvised under pressure.

## The axes, and where this document argues on one

He judges every project on all of them at once - lightness, accuracy, speed, size, instant, real time,
reasoning, context, architecture, the whole system - and no component may be justified on a single
axis. So here is the same system scored on the axes together, and then, plainly, the places where
this document currently argues on one axis and would read as a win when it is a trade.

| component            | size             | latency            | accuracy                                                                  | coverage of real turns            | train cost        |
| -------------------- | ---------------- | ------------------ | ------------------------------------------------------------------------- | --------------------------------- | ----------------- |
| judge                | 176 KB           | 57 us _(measured)_ | danger 29/31, privacy 14/15, **intent 62%, route 55%** on the frozen sets | every turn                        | seconds           |
| deterministic tools  | code             | 0-50 ms            | exact by construction, **coverage unmeasured**                            | believed most turns, not measured | none              |
| memory               | 5 MB / 10k turns | 20-50 ms _(est.)_  | **benefit unmeasured** (the measurement is specified, not run)            | recall turns only                 | none              |
| tool-call specialist | ~400 MB          | 0.2-0.5 s _(est.)_ | **unmeasured - no specialist exists**                                     | action turns that miss a template | 2-5k pairs, hours |
| Arabic writer        | 1280.8 MB        | 0.9-2.5 s _(est.)_ | **unmeasured**                                                            | writing turns                     | 2-5k pairs, hours |
| screen reader        | code             | 1-5 ms             | exact from the accessibility tree                                         | screen turns                      | none              |

**The single-axis claims, named:**

1. **The judge is the one component argued properly, and even it has a weak axis.** It is small, fast
   and good at danger and privacy; its intent and route accuracy is 62% and 55%. The reason it is
   still justified is not that the number is good - it is that those two heads do not steer behaviour
   (nothing reads route beyond HOLD, and intent only gates a template match). If that ever changes,
   the judge is a 62% component and this document's first table is wrong.
2. **The specialists are argued on size and latency alone.** There is no accuracy number for either,
   because neither exists. That is a single-axis claim and it should be read as "a plan to measure",
   not as a result.
3. **Memory is argued on size and latency, with its accuracy benefit asserted and unmeasured.** The
   measurement that would settle it is written in this document and has not been run.
4. **The tools are argued on latency and determinism; their coverage is a belief.** Nobody has
   measured what fraction of his real turns a deterministic tool answers. If it is 30% and not 70%,
   the whole latency budget shifts onto the specialists.
5. **The end-to-end budget (240-650 ms) is a latency claim with no accuracy beside it.** It says how
   fast a turn completes, not how often it is right. The two numbers belong in the same sentence and
   today only one exists.
6. **Reasoning and context are the two axes with no component at all.** Nothing here reasons across
   steps; the multi-step work is delegated to the teacher. That is a real absence, not a design
   choice dressed up: a 0.6-2B specialist does not reason, and the architecture does not pretend it
   does - it routes to something that can.

## Any-to-any: what runs on the device, and what only the teacher can do

Any-to-any is not one model doing everything. It is a set of specialists behind the judge, with the
app's existing input and output paths as the glue. Scored the same way:

| modality     | direction  | component                             | size                      | first output on a plain laptop | verdict                                                                     |
| ------------ | ---------- | ------------------------------------- | ------------------------- | ------------------------------ | --------------------------------------------------------------------------- |
| text         | in and out | judge + specialists                   | 176 KB + 1280.8 MB        | 0.2-2.5 s                      | on device                                                                   |
| screen       | in         | accessibility tree + rules            | code                      | 1-5 ms                         | on device, exact                                                            |
| audio        | in         | the app's existing local speech model | ~154 MB                   | 0.3-0.8 s                      | on device, already shipped                                                  |
| audio        | out        | Piper, Emirati, female                | 63.5 MB                   | 0.08-0.10 s to first audio     | on device. The pace ceiling below is a product rule, not a latency question |
| image        | in         | a vision specialist                   | 0.4-1.5 GB (0.5-2B at Q4) | 1-3 s                          | **fails real time on a laptop; teacher-only today**                         |
| video        | in         | frames through the image path         | as above, plus sampling   | 2-5 s                          | **teacher-only**                                                            |
| image, video | out        | generation                            | not on device at all      | -                              | **cloud only, and that breaks "no account"**                                |

Two honest consequences. First, "any-to-any in full" on the device is text, screen and audio today;
image-in is a real gap that a small VLM could close on a machine with a GPU, and video-in inherits
whatever image-in gets. Second, image and video _out_ are not a model-size problem, they are a
product problem: on-device generation at any useful quality does not exist at this size, and the cloud
version contradicts the reason this architecture exists. If he wants any-to-any out as well, that is a
different product with a different promise, and it should be named as one rather than slipped into
this plan.

## Quality first, with a ceiling: where each part lands

The rule, applied to each component rather than stated once and forgotten:

| component            | what quality would buy                                       | what it costs                                                                                               | decision                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| judge                | a bigger judge would fix intent 62% and route 55%            | +several hundred KB and +milliseconds, and neither head steers behaviour                                    | **no upgrade.** The quality would not change an action, so paying for it is decoration                                                                             |
| memory               | retrieving top 8 instead of top 5, 400 tokens instead of 200 | +10-20 ms and +200 prompt tokens                                                                            | **upgrade**, because the accuracy is on the recall class where invention lives                                                                                     |
| tool-call specialist | the 2B instead of the 0.6B                                   | +0.3-1.5 s first token, and no extra download because the 2B ships anyway                                   | **0.6B now**, with a written trigger: if exact-match is under 90% on the frozen set it moves to the 2B, and the cost is latency, not size                          |
| Arabic writer        | the 4B's register without distillation                       | ~2.5 GB at Q4 _(arithmetic)_, which the phone cannot hold, and it would still need a teacher for the corpus | **the 2B is the writer, and the 4B is the teacher that generates the distillation corpus.** Register is bought with a corpus, not with a bigger file on the device |
| screen reader        | nothing - a model would be worse                             | -                                                                                                           | **no model**, it stays rules                                                                                                                                       |
| tools                | nothing - determinism is the quality                         | -                                                                                                           | **no change**                                                                                                                                                      |

The two rules compose rather than conflict: quality sets which model, and the speed probe decides how
that model is served on a given machine - the quantisation and the prompt budget, never a second,
smaller model. That is how "quality first" survives a real-time constraint without the answer being a
quiet downgrade of the model identity.

## Resources: the per-day number is the one that decides

Every figure above is per call or per turn, and a per-call figure is the most misleading number in this
document, because consumption accumulates. The budget below is stated per day, on a stated usage
profile so it can be argued with: **150 turns a day** (a heavy phone-assistant user), **360 screen
changes** during about two hours of active use, a 20 Wh phone battery, and inference at roughly 5 W
while it runs.

| what                                         | per call / per turn                 | per day at that profile                                                                | what it decides                                                                                                                    |
| -------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| judge                                        | 57 us _(measured)_                  | 8.6 ms of CPU                                                                          | free. This is why the judge can run on every turn                                                                                  |
| memory retrieval                             | 20-50 ms _(est.)_                   | ~5 s of CPU                                                                            | free at this rate                                                                                                                  |
| tool-call specialist (0.6B)                  | 0.2-0.5 s                           | 30-75 s of model compute, ~0.05-0.1 Wh, **0.2-0.5% of the battery**                    | fine on real turns                                                                                                                 |
| Arabic writer (Qwen3.5-2B)                   | 0.9-2.5 s _(est.)_                  | 135-375 s, ~0.19-0.52 Wh, **1-2.6% of the battery**                                    | fine on real turns, ruinous if it runs on anything but a real turn                                                                 |
| screen reader, rules only                    | 1-5 ms                              | ~2 s of CPU                                                                            | free                                                                                                                               |
| screen reader, **a model per screen change** | 0.3-2.0 s                           | 108-720 s, **1.5-10% of the battery**, and it is the single largest line in this table | **this is the one to forbid.** The same sentence that costs 1% a day on a real turn costs 10% when it fires on every screen change |
| teacher call (fallback)                      | ~800 tokens, one network round trip | ~120,000 tokens and ~225 KB of network a day                                           | the money line, below                                                                                                              |

**The battery budget, written as a rule:** at most **5% of the battery a day** for the assistant. At
5 W that is 1 Wh, which is 720 seconds - twelve minutes - of model compute a day. That single number
decides the trigger policy: 150 real turns a day fit inside it with room to spare; a model invoked on
every screen change does not, and no amount of model-shrinking fixes it. The screen path therefore
runs rules only, and a model is invoked from it only when the owner asks a question about the screen.

**Tokens and money, which are the ones eaten silently.** Local inference costs no tokens and no money;
the cost is battery. The teacher is the opposite: no battery, and a bill.

| teacher                                                           | 120k tokens a day costs                                            | per month                               |
| ----------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------- |
| the free tiers as they stand (Groq: 100 requests a day per model) | runs out after ~100 turns, so the tail of the day falls back again | $0, with a hard ceiling nobody controls |
| a paid small model at roughly $0.5/M input and $1.5/M output      | about $0.05-0.15 a day                                             | **$1.50-4.50**                          |
| a large frontier model at roughly $3/M input and $15/M output     | about $0.60-1.20 a day                                             | **$18-36**                              |

So "nothing after install" is true only while the teacher is not in the path. The moment a turn
falls through to a paid provider, the product has a per-user monthly bill, and at 150 turns a day it
is the number above and not a rounding error.

**Network after install:** the local path sends nothing, so 0 bytes a day; the teacher path is about
225 KB a day at this profile, which is noise beside the one-time 1280.8 MB model download.

### The per-call figures in this document that had no per-day figure beside them

Named the same way as the six single-axis arguments, because they are the same mistake:

1. **The judge's 57 microseconds** - per call only. Per day it is 8.6 ms, which is why it is safe;
   the number was quoted without that.
2. **Retrieval's 20-50 ms** - per call only. Per day ~5 s.
3. **The specialists' 0.2-0.5 s and 0.8-2.0 s** - per call only. Per day 30-300 s, which is 0.2-2% of
   the battery, and that is the number that should have been in the table from the start.
4. **The end-to-end 240-650 ms** - per turn only. Per day 36-97 s of machine time at 150 turns.
5. **The screen reader's 1-5 ms** - per change, and harmless until a model is put behind it, at which
   point the same design costs 1.5-10% of the battery a day.
6. **"Nothing downloaded, nothing trained, nothing spent"** - a per-call claim about our build. It is
   not a per-day bill for a user whose turns reach a paid teacher.

The rule that follows, and it belongs next to the multi-axis rule: **a per-call figure is not a
resource claim.** Every number in this document that decides a design is now stated per day at a
stated profile, and the profile is written down so a reader can change it and re-derive the answer.

## Where each part runs: the phone alone, the laptop, and the wire between them

Two builds, one system. The phone works with the laptop shut and the network off; the laptop carries
the heavy models and the training. A component that only works when the laptop is there is a
different product from one that works alone, so the split is a column in the table rather than a
paragraph.

| component                                         | runs on                          | when the other side is absent                                                                                                        | phone floor          |
| ------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| judge (176 KB)                                    | phone                            | -                                                                                                                                    | **required**         |
| deterministic tools                               | phone                            | -                                                                                                                                    | **required**         |
| screen reader (rules over the accessibility tree) | phone                            | -                                                                                                                                    | **required**         |
| ear - TinyASR, 31 MB                              | phone                            | -                                                                                                                                    | **required**         |
| eye - waraqa, 82 MB                               | phone                            | the laptop could run a bigger reader, but the eye must work with the lid shut and it is the thing that fires hundreds of times a day | **required**         |
| tool-call writer (0.6B, ~400 MB)                  | phone                            | -                                                                                                                                    | **required**         |
| Arabic writer (Qwen3.5-2B, 1280.8 MB)             | **both** - the phone runs it too | nothing is missing; the laptop is only faster                                                                                        | **required**         |
| Lahgtna (3.6 GB)                                  | laptop                           | replies are plainer; nothing fails                                                                                                   | optional             |
| Qari (4.4 GB)                                     | laptop                           | not available; the phone reads short text itself                                                                                     | optional             |
| long memory                                       | laptop                           | the phone keeps a rolling 30-day window locally and says the longer history needs the laptop                                         | degraded, not failed |
| training                                          | laptop                           | never on the phone, except the small per-user adapter, weekly, while charging                                                        | optional             |

**The phone's floor is about 513 MB of weights**: 176 KB judge + 31 MB ear + 82 MB eye + 400 MB
short-reply writer. That is the number to hold a phone to, and it is the number that must not grow
because something on the laptop was easier to move than to keep split.

**The two rules that pull against each other, both honoured:**

1. _The phone must not download heavy work that the laptop could do._ Lahgtna at 3.6 GB for something
   that runs once per reply is the case: it stays on the laptop, and a phone that never sees a laptop
   simply gets plainer replies rather than a 3.6 GB download.
2. _The phone must not depend on the laptop for the basics._ waraqa's 82 MB stays on the phone even
   though the laptop could run a bigger reader, because the eye has to work with the lid shut and it is
   the component that fires on every screen change. Moving it to the laptop would trade a fixed 82 MB
   for a network round trip on the hottest path in the system.

**Measured, and excluded: the two teachers that live on the laptop.** Both were run on a real runner
tonight. Both fit the runner. Neither fits a phone, and the numbers are here so the question stays
closed when someone notices that either model looks good on paper.

| teacher      | weights + projector       | measured                                                          | peak RSS | why it is not on the phone                                                   |
| ------------ | ------------------------- | ----------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------- |
| Lahgtna      | 3.21 GB of files          | RTF 9.99 on four cores - a 2.4-second sentence takes 23.6 seconds | 7378 MB  | 7.4 GB resident is more than a phone has, before anything else runs          |
| Qari, Q4_K_M | 986 MB + 710 MB projector | 73.2 seconds for one page                                         | 2957 MB  | 3.0 GB resident and 73 seconds, for one page                                 |
| Qari, Q3_K_M | 824 MB + 710 MB projector | 73.8 seconds for one page                                         | 2298 MB  | the smaller quantisation buys 0.6 seconds and 659 MB, and still does not fit |

Lahgtna's 3.21 GB is what its files measure; the 3.6 GB quoted earlier in this document is the
published figure, and the measured one is the one to trust.

Qari's numbers are a measured exclusion, not a target: 73 seconds a page is not a speed to optimise,
it is a reason the job does not belong on the phone. waraqa is the eye - 26 ms per changed region and
69 MB idle - and that is the measured answer for reading the screen. Both teachers stay on the laptop
as training data, which is what the cut list already says they are.

### The wire is not free, even when the compute is

Sending work across the link spends something the phone does not otherwise spend, and it spends two
things, not one:

| what crosses                    | size per event | per day at the stated profile                      | note                                                                                                      |
| ------------------------------- | -------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| text of a turn                  | ~1-3 KB        | ~0.3 MB                                            | noise                                                                                                     |
| a written reply back            | ~1-2 KB        | ~0.2 MB                                            | noise                                                                                                     |
| **a screenshot**                | 200 KB-2 MB    | 10 MB-700 MB if the screen is sent on every change | **the one that costs**, and the one to design out: send the accessibility tree (a few KB), not the pixels |
| a retrieved memory slice        | ~2-5 KB        | ~0.5 MB                                            | noise                                                                                                     |
| a model update (federated path) | 10-50 MB       | per round, not per day                             | months apart                                                                                              |

And the wire is a **privacy boundary, not just a bandwidth one**: a screenshot leaving the phone is
the owner's screen going to another machine, even on his own network. So the rule is not "prefer the
tree because it is smaller" - it is that the screen leaves the phone only when the turn cannot be
answered without it, and the tree is what crosses by default.

Latency across the link, for the budget above: a local-network round trip is 2-10 ms and 500 KB over
Wi-Fi is roughly 80 ms, so a laptop round trip adds **about 100-300 ms to a turn**. That is affordable
for a written reply and not affordable on the screen path, which is the second reason the eye stays on
the phone.

## The link is a base URL, not a protocol of our own

The laptop serves an OpenAI-compatible API and the phone changes one base URL. That is the whole
mechanism, and it is deliberately the boring one:

| endpoint                   | carries                                                      | served by                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/v1/chat/completions`     | Lahgtna and Qari, and the writer on the laptop's faster path | the writer is on both devices, so a missing laptop costs speed and not a capability; Lahgtna and Qari fall back to the phone's own text, then the teacher |
| `/v1/audio/speech`         | voice out                                                    | Piper on both; the laptop's runtime (RAWI or equivalent) is the faster path, not the only one                                                             |
| `/v1/audio/transcriptions` | the ear                                                      | phone's TinyASR by default; the laptop only for long audio                                                                                                |
| `/v1/models`               | what this side actually has                                  | both, and it is what the client reads before sending work                                                                                                 |

**Present, the base URL points at the laptop. Absent, it points at the local path.** The phone does not
have a second code path for local versus remote, and that is what keeps the phone build thin: one
client, one base URL, and the difference between a laptop round trip and a local call is a setting
rather than a branch in every call site. It also keeps the resource accounting honest, because the wire
cost stays a number the client never has to know about - it is the same request either way.

**And it changes the order of the work.** Everything can be built and tested on the laptop first,
against any OpenAI-compatible client - curl, the desktop app, an evaluation harness - and the phone
becomes the last thing rather than the first. The phone's 513 MB floor does not have to be finished
before the laptop side proves itself, which is a schedule argument as much as an architecture one.

There is a working precedent for the shape: **RAWI** (راوي), the Ollama-style runtime for Arabic speech,
serves `/v1/audio/speech` and the transcription endpoint behind `tts-1` and `whisper-1` aliases, with
streaming TTS. Read on 2026-12-31 at https://github.com/OmarSalah26/RAWI and its CHANGELOG. We are not
inventing a protocol; we are using the one every client already speaks.

### What the shared protocol does not solve

Three things the base URL cannot tell you, each of which has to be designed rather than assumed:

1. **Where the answer came from.** A response looks identical whether it came from the phone, the
   laptop or the teacher. The resource accounting above needs that, and so does the limited-mode
   notice, so every response carries a route header - `local`, `laptop` or `teacher` - and the client
   records it. Without it the per-day table cannot be filled in at all.
2. **What the other side can actually do.** A phone that sends the writer to a laptop that has not
   downloaded it gets a 404 mid-turn. The client reads `/v1/models` before sending and falls back
   deliberately, rather than discovering the gap as an error.
3. **That the screen still left the phone.** An OpenAI-shaped request with an image in it is still the
   owner's screen going to another machine. The protocol makes it easy to send; the rule from the
   previous section is what decides whether it may be sent.

## The three-tier loop, and the price of the third tier

He described the loop as three tiers, not two, and the third one changes what the laptop is for:

1. **The phone** captures, reads and sends. No heavy models; the 513 MB floor.
2. **The laptop** takes what the phone produced, trains on it, and becomes his personalised copy.
3. **The global model** takes what the laptops produce, improves, and comes back down to everyone.

All three speak the same OpenAI-shaped API, so the middle tier is not theoretical: the laptop is a
server today and a trainer tomorrow.

**The sentence that has to be in this document, because it is the whole difficulty of the third
tier: what leaves the laptop is an adapter, and an adapter is not anonymous.** Part of the data it was
trained on can be read out of it - extraction from fine-tuned weights is a known attack on exactly
this shape, and a LoRA's low rank reduces it without removing it. A user who sends an adapter has sent
a compressed, lossy, but real copy of some of his traffic. That is not a hypothetical worry and it must
not be described as one.

What protects it, and what each protection costs:

| protection                                                                 | what it buys                                                                                              | what it costs                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| training on **generalised pairs** rather than raw text - form, not content | the adapter carries structure (this kind of request becomes this kind of answer) instead of his sentences | some personal style is lost; the model is a little more generic, which is the opposite of what tier 2 is for                                                                                                                                                                       |
| **differential-privacy noise** on the update                               | a formal bound on what any single contribution can reveal                                                 | **the gain.** Noise per parameter scales as C/n for n contributors, so at a hundred contributors the noise swamps a LoRA delta; at thousands it becomes tolerable. "Noising destroys the gain" is still true at small scale, and it is the honest verdict until the fleet is large |
| **server-side aggregation** over many adapters                             | no single adapter can be separated out of the sum                                                         | needs scale to mean anything, and needs the server to be trusted not to look - which secure aggregation removes, at the cost of an extra round                                                                                                                                     |

**The version that keeps the quality is the one he named himself: the laptop learns from what it did,
and the global model learns from the shape of it rather than the content.** Concretely, the laptop
trains two things and only one of them travels:

- a **personal adapter**, trained on his own turns, that never leaves the device - this is where the
  personalisation lives, and it is why tier 2 can be good without tier 3;
- a **shape adapter**, trained on pairs whose content has been replaced by its structure (the class of
  request, the tool, the language, the form of the answer), which is what gets uploaded. It carries
  almost nothing of his, and it is also worth less - which is the trade, stated rather than hidden.

**And the loop is not free.** The privacy cost of the third tier is the reason it is hard, and the
reason the sequence is phone, then laptop, then global rather than all three at once. At his scale the
third tier does not exist: one laptop's adapters aggregated with nobody else's is his own data with a
server in front of it. It becomes real at thousands of contributors, which is also where the DP noise
stops eating the gain - the two thresholds move together, and that is the only reason the design works
at all.

## Change detection, applied to the whole model

The standing rule, from him: **no stage processes input that did not change.** It is not a video
optimisation - it is a property every layer has to have, and it is the cheapest large win in the
system because most input does not change.

The condition that ships with it, and it is not optional: **computing the diff is itself a cost.** A
delta stage is only a win when the diff costs less than the work it saves, and every stage below is
written with that comparison. A stage that cannot show the comparison is a loss until it does.

| layer            | what stops being processed                                                             | diff cost                                                     | work saved                                                                                                                | pays?                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| screen / video   | frames that did not change. Measured on his own work: **30 frames a minute down to 3** | a perceptual hash plus block hashes of a phone screen, 2-5 ms | 27 frames a minute not processed. At 1-5 ms of rules each that is 27-135 ms a minute; behind a model it is 27 x 0.3-2.0 s | **yes, by 10x on the frame count alone**                                                        |
| audio            | silence. The ear runs on speech, gated by a VAD                                        | 0.1-0.5 ms per 20-30 ms frame, about 1-2% of realtime         | a mic open two hours with 30% speech: ASR drops from ~185 s to ~55 s of compute a day; the VAD itself costs ~72 s         | **modestly.** Net ~60 s a day at the 31 MB ear; a much bigger win if the ear were a large model |
| image            | unchanged blocks. Only changed patches are re-read                                     | block hashing, 1-3 ms                                         | OCR or vision on the changed fraction: a 300 ms read becomes ~30-50 ms when 10% of blocks changed                         | **yes**                                                                                         |
| text             | unchanged spans. Re-read the span, not the document                                    | a block- or line-level diff, ~5-20 ms on a 60 KB document     | prefill for 15k tokens, roughly 0.5-2 s on a laptop CPU                                                                   | **yes, at the right granularity** - see the note below                                          |
| memory / context | the replayed history. Send what is new, plus a summary                                 | append-only cursor, ~0 ms                                     | 20 turns of 300 tokens replayed each turn is ~126k prompt tokens; the delta form is ~20k                                  | **yes, and this is where the biggest saving is**                                                |
| files / assets   | the whole file re-uploaded                                                             | rolling-checksum diff, 1-5 ms per MB                          | the full transfer                                                                                                         | **yes above a few MB**                                                                          |

### Where it does not pay, said plainly

- **Tiny inputs.** Below about a kilobyte, the diff costs what the re-read costs. A one-line prompt
  does not need a delta stage.
- **Character-level comparison of a large document.** A naive char-level diff of 60 KB can cost more
  than re-reading it, because the work grows with the size of the change. The rule is diff at the
  right granularity - blocks or lines - and the 5-20 ms figure above is for that, not for a char diff.
- **A semantic diff.** If deciding what changed needs a model, the diff has become the expensive part
  and the stage should be dropped rather than made clever.
- **Delta in CPU, replay in RAM.** This is the one that hides. Sending the model only what is new
  requires it to keep state between turns - a KV cache for the 2B at 6k tokens is roughly 200-500 MB
  of RAM. Saving 100 seconds of prefill a day at the cost of half a gigabyte resident is not free on a
  phone, so on the phone the honest version is no cache and a summary in the prompt, or a short window
  - not a second, smaller model.

### What it does to the per-day numbers already in this document

The resource profile above assumed **360 screen changes** across two hours of active use. That is
already the post-change-detection rate: at 30 frames a minute for 120 minutes it would be **3,600**,
which is why the screen path is 1.5-10% of the battery without the rule and 0.15-1% with it. The
same multiplication applies to every other layer, which is why this is a principle and not an
optimisation.

### Licence note

Any delta or perceptual-hash dependency we take - a rolling-checksum implementation, a block-hash
library, an image-difference routine - gets a row in the licence table in the corpus document before it
ships, read from its licence file the way the ear's and the eye's were read. A dependency that is fine
for a hobby build and not for a paid product is exactly the kind of thing that gets missed when it
arrives as a transitive dependency of something else.

<!-- probe: this line exists to make a docs-only pull request, so the old-name gates can be watched running where they now live. It is removed before merge. -->
