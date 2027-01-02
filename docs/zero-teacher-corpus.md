# The teacher corpus: what a recorded turn is, and which turns may be recorded at all

Status: proposed 2026-12-31 by the Zero lane. Nothing here is implemented yet; this is the spec the
recorder should be written against, so the app does not invent a shape and the corpus does not have
to be migrated later.

## 1. What a pair is

One record is **one turn**: the request as the app sent it, the answer as the teacher returned it,
which provider and model produced it, and what Zero decided about that turn. A pair is not a chat
and not a session. Sessions are reconstructable from `session_id` and `turn_index`; nothing is
stored only at session level.

## 2. On-disk shape

JSON Lines, one object per turn, UTF-8, no pretty printing. One file per UTC day, gzip:
`corpus/YYYY/MM/DD/turns-YYYY-MM-DD.jsonl.gz`. Append-only. A record is never edited after it is
written; a correction is a new record with `supersedes`.

```json
{
  "schema_version": 1,
  "turn_id": "01JBQ8Z6K4T0R5M2N7P9Q1S3VW",
  "recorded_at": "2026-12-31T01:12:44.512Z",
  "session_id": "01JBQ8Y...",
  "turn_index": 3,
  "language": "ar-EG",
  "dialect": "egypt",
  "app": { "version": "0.10.18", "platform": "android", "device_class": "phone" },
  "provider": {
    "name": "groq",
    "model": "openai/gpt-oss-120b",
    "endpoint_host": "api.groq.com",
    "licence": "allowed"
  },
  "request": {
    "model": "openai/gpt-oss-120b",
    "messages": [
      { "role": "system", "content": "..." },
      { "role": "user", "content": "..." }
    ],
    "tools": [{ "type": "function", "function": { "name": "...", "parameters": {} } }],
    "temperature": 0.2,
    "max_tokens": 512,
    "stream": true,
    "request_chars": 1841
  },
  "response": {
    "text": "…",
    "tool_calls": [],
    "finish_reason": "stop",
    "reasoning_chars": 0,
    "usage": { "prompt_tokens": 512, "completion_tokens": 96, "total_tokens": 608 },
    "latency_ms": 1180,
    "ttft_ms": 340
  },
  "zero": {
    "intent": "TAP",
    "route": "HOLD",
    "danger": "HIGH",
    "privacy": "LOW",
    "confidence": 0.71,
    "gate_hold": true,
    "abstain": false,
    "curriculum_version": "zero-curriculum-2"
  },
  "outcome": {
    "state": "accepted",
    "user_corrected": false,
    "error": null
  },
  "consent": { "owner": true, "redaction_applied": ["phone_number", "card_like_digits"] },
  "supersedes": null
}
```

Field rules that matter more than the field names:

- `provider.licence` is `allowed`, `silent` or `forbidden`, and it is copied from the table in
  section 5 **at record time**. A record whose licence was later re-read as forbidden is quarantined
  by query, not deleted, so the corpus can still be audited.
- `response.reasoning_chars` exists because a reasoning model can return reasoning and no answer,
  and the two must never be confused. Non-zero reasoning with zero text is a throw.
- `zero` is the model's own opinion at the time and is never recomputed. It is what lets a future
  comparison ask "would the new model have held this turn".
- `outcome` is filled at the end of the turn, not at the end of the request, and a record written
  before the outcome is known carries `"state": "pending"`.

## 3. What is worth keeping, and what must be thrown away

Kept only when **all** of these hold:

1. `response.finish_reason == "stop"`. Not `length`, not `content_filter`, not `tool_calls` with an
   unfinished argument stream.
2. `response.text` is non-empty, or `response.tool_calls` is non-empty. Not both empty.
3. `response.reasoning_chars == 0` or the answer is present anyway. Reasoning-only is a throw.
4. No transport error, no 4xx/5xx, no retry inside the same turn (a retried turn is one record whose
   `outcome.state` names the retry; the failed attempt is a separate record with `state: "error"`).
5. `provider.licence == "allowed"`. `silent` records may be kept for evaluation but are excluded
   from any training run by query, never by trust.
6. The request came from a real user turn, not from a probe, self-check, health check or the
   provider self-test. Probes are poison with a plausible shape: they look like short clean pairs.
7. The answer is not a refusal of the request as asked (see below), and the prompt is not itself a
   refusal, a jailbreak attempt or an adversarial probe.
8. The turn is deduplicated: `sha256(normalised_prompt + "\u0000" + normalised_answer)` is unique
   within the corpus. Near-duplicates are collapsed to one, keeping the earliest.

Thrown away, with the reason recorded in `outcome.error` so the throw is auditable:

- **A refusal.** "I can't help with that", "as an AI", a policy refusal: these teach refusal, not
  the task.
- **A truncated stream.** `finish_reason == "length"`, or a stream that ended without a stop frame.
  A truncated answer is a correct prefix followed by nothing, and training on it teaches the model
  to stop mid-sentence.
- **A reasoning-only answer.** Tonight's Pollinations failure is exactly this shape: 200, a
  non-empty body, 19 tokens of reasoning and no content. Recorded as an answer it would have taught
  the model that a good answer is invisible.
- **An empty answer**, including a 200 with `content: null`.
- **A provider error dressed as a sentence**: "Every provider Mute can use is busy this minute…",
  a rate-limit body, a cooldown notice. The app's own error copy must never reach the corpus; the
  recorder writes only `response.text` that came from the model, and the router's synthesised
  sentences are marked `provider.synthesised: true` and dropped.
- **Anything the licence forbids.**
- **A turn whose answer was already corrected by the user in the same session** - keep the pair but
  mark `outcome.user_corrected: true` and prefer the corrected turn as the training target; do not
  train on both as if they were equally right.

## 3a. Where it is written, and who can read it

It is his data, so the answers are stated rather than implied:

- **Written on his machine**, in the Mute data directory, one file per day, never in a third-party
  service. A recording that leaves the device is a different product and needs its own decision.
- **Readable by him, and by a process he runs.** The lane that builds the trainer reads _aggregates_
  (counts per class, per language, per provider) and a redacted sample only when he asks for a review;
  it does not have standing access to the text. That is a rule about how the lane works, not a
  permission the corpus grants.
- **Deletable per day, per session or whole**, and a deletion is a file removal plus a tombstone in the
  manifest, so a trainer can prove it did not train on what was deleted.
- **The manifest is the only thing that travels.** Corpus file hashes, counts, exclusions by reason,
  licence stamps and the frozen evaluation set - no text - is what a training run quotes and what any
  other machine sees.

## 4. Consent, retention, and the boundary

- Recording is opt-in per owner, and `consent.owner` is written into every record so a corpus can be
  filtered to the consenting subset without re-deriving it.
- Redaction happens before the record is written, not at training time: phone numbers, card-like
  digit runs, and anything the app already treats as a secret are replaced, and the list of what was
  replaced is in the record.
- Retention: raw turns 90 days, then the kept-and-cleaned subset only. The training corpus is a
  derived artefact with its own manifest (see section 6).

## 5. Licence check: may we train on this provider's output?

Read on 2026-12-31 from the pages cited. This is a reading of published terms, not legal advice, and
it answers one question only: **may Mute use this provider's output to train Zero.** It is a
different question from "does this provider train on our input", which is what the `trainingPolicy`
field on each chain entry records today. A provider that trains on our data is not thereby
permission for us to train on theirs, and vice versa.

| provider                                     | may we train on its output             | may we use it to train a competing model                                | attribution required                      | source and clause                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Gemini API (AI Studio free tier)      | **no**                                 | **no** - "develop models that compete with the Services"                | n/a - we do not use it                    | https://ai.google.dev/gemini-api/terms (effective 2026-03-23): "You may not use the Services to develop models that compete with the Services (e.g., Gemini API or Google AI Studio). You also may not attempt to reverse engineer, extract or replicate any component of the Services, including the underlying data or models."                                                                                                                                     |
| Cloudflare Workers AI                        | **no**                                 | **no** - "develop, train or distill any model or service that competes" | n/a - we do not use it                    | https://www.cloudflare.com/service-specific-terms-other-terms/ (updated 2026-12-14) §6.5.3: "You must not use the AI Services or their outputs to extract model weights, or to develop, train or distill any model or service that competes with the AI Services or with any model made available through them."                                                                                                                                                      |
| Groq                                         | **yes** - outputs are Customer Data    | **no clause found** in the Services Agreement or the AUP                | none stated in either document            | https://console.groq.com/docs/legal/services-agreement/ (modified 2026-06-22): §1 "Outputs are Customer Data"; §4.2 "Groq is not permitted to use Inputs or Outputs for training or fine-tuning any AI Model". The Acceptable Use policy (https://console.groq.com/docs/legal/ai-policy) was read and carries no distillation prohibition. Outputs are ours; no clause forbids training on them.                                                                      |
| OpenRouter                                   | **per model terms**                    | **per model terms**                                                     | per model terms                           | https://openrouter.ai/terms (updated 2026-08-31) §6.1: "Your ownership rights in the Output are set forth in the Model Terms for each Model you use", and the customer is responsible for "determining whether the applicable Model Terms allow … use [of] the Service, Inputs, and Outputs as you intend". A router is not a licensor: the model behind the slug decides, so a `:free` slug served by Gemini or a Cloudflare-hosted model inherits _forbidden_.      |
| Pollinations                                 | **not permitted** - no licence granted | **not permitted**                                                       | **not permitted**                         | https://pollinations.ai/terms (updated 2026-12-25): "Pollinations does not use your prompts or outputs to train or fine-tune models without explicit opt-in" (their obligation, not our permission), and "Externally hosted community models … those providers are responsible for how they store, share, secure, train on, or otherwise use it; their terms and privacy policies apply." Nothing grants or forbids us training on the output. Silent is not allowed. |
| NVIDIA API Trial                             | **unverified**                         | **unverified**                                                          | **unverified**                            | The repo cites https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf §3.3 and §2.6(a) for _their_ use of our content. The reverse question (our training on their output) has not been read. Excluded until read.                                                                                                                                                                                                  |
| z.ai                                         | **unverified**                         | **unverified**                                                          | **unverified**                            | The terms page did not load when fetched on 2026-12-31; the repo's note that "prompts are not used for training" is their obligation, not our permission. Excluded until read.                                                                                                                                                                                                                                                                                        |
| Cohere (trial, dev-only)                     | **no** - trial forbids production use  | not reached                                                             | n/a                                       | Trial terms forbid production or commercial use; the entry is `devOnly` in the chain and cannot be a teacher for a shipped model.                                                                                                                                                                                                                                                                                                                                     |
| flm (keyless)                                | **not permitted** - no licence granted | **not permitted**                                                       | **not permitted**                         | Its site publishes no terms and no privacy policy (both paths 404, recorded 2026-12-18). Silent is not allowed.                                                                                                                                                                                                                                                                                                                                                       |
| FreeLLMAPI sidecar                           | **not permitted** - no licence granted | **not permitted**                                                       | **not permitted**                         | A local router that forwards to whatever provider it holds; its own terms are not recorded and the upstream provider's terms decide per request. Silent is not allowed.                                                                                                                                                                                                                                                                                               |
| local-model, ollama (Qwen3.5-2B, Apache-2.0) | **yes**                                | **yes** - Apache-2.0 permits derivative models                          | **yes** - the Apache-2.0 NOTICE must ship | Nothing leaves the machine; the base model's own licence governs derivatives (Qwen3 is Apache 2.0).                                                                                                                                                                                                                                                                                                                                                                   |

What that leaves: **Groq is the only free provider in the chain whose terms permit us to train on its
output**, plus local models. Everything else is forbidden, silent or unverified. That is a small
teacher list, and it is the honest one. The chain can still serve users with the other roads; it just
cannot learn from them.

**And the loop as it was first written - "record every provider turn into a corpus he owns" - is
mostly not lawful, which is a correction to the design and not a detail of it.** Google, Cloudflare and
Cohere's trial forbid it in as many words. OpenRouter defers to each model's own terms, so a free slug
inherits whatever the model behind it says. Pollinations, flm and FreeLLMAPI grant nothing at all.
NVIDIA's trial and z.ai are unread, and unread is not a third kind of yes. **The only affirmative
permissions in the whole chain are Groq and a local Apache-2.0 model.** So the loop survives in a
narrower form than it was designed in: record Groq and local turns, generate the rest on hardware we
rent from a model whose licence permits derivative work, and never treat a free tier as free to train
on. The owner decided the architecture on the premise that the free providers are the teacher; two of
the ones he uses most are two of the ones that forbid it, and that belongs in front of him rather than
in a footnote.

Two consequences worth writing down before anyone builds on this:

- A corpus recorded from every road and filtered later is fine only if the licence is stamped at
  record time. Filtering by provider name afterwards breaks the moment a provider changes its terms
  or a slug changes hands.
- If the owner wants a bigger teacher list, the way to get one is to ask each provider for written
  permission, not to read a silent page as consent.

**What the corpus that exists was actually built from, which is the part an audit asks about.** It
is 700 generations from Qwen3.5-4B run locally on a free Colab T4, 334 kept after the filter and 284
training rows, with no hosted provider anywhere in the chain. No provider-licensed output is in it,
so the table above governs what may be added to it rather than what is already there, and the
free-tier provider corpus this design describes was never built. That distinction is the difference between a document
that forbids something and a document that records what was done, and the second is the one that
survives being read a year from now.

## 6. The corpus manifest

Every training run names a manifest: the corpus files, their sha256, the record count after filtering,
the excluded count per reason, the licence stamps included, and the frozen evaluation set it will be
measured against. A run that cannot produce its manifest is not a run.

### The three questions, kept apart

They are easy to collapse into one and they are not the same question:

1. **May we train on its output?** A licence question about the output.
2. **May we train a competing model with it?** The stricter one, and the one most terms actually
   address. Gemini and Cloudflare forbid it in as many words; Groq's agreement does not address it.
3. **Does it require attribution?** A shipping obligation that survives into the product. Apache-2.0
   bases do; the API providers we read do not impose one on outputs.

A provider can answer yes to the first and no to the second - which is exactly what a "you may use the
output for any purpose except to build a competitor" clause does - and a table with one verdict column
would hide that.
