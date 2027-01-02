# The senses contract

Everything Mute perceives goes through one interface: text, an image, a screen frame, a
sound, a video. A caller says what kind of thing it wants and where the thing is. It does
not name a provider, and it does not care whether the frame came from a screenshot, a
file or a camera, or whether the words came from a local model or a remote one.

The contract is `src/ports/senses.ts`. The registry that routes through it is
`src/providers/senses/registry.ts`. The providers are in `src/providers/senses/`.

## Why it is a contract and not a type

An observation is not just the content. It carries four things that make it usable later,
and a fifth that makes it checkable:

|                              | field                      | what it answers                                                                |
| ---------------------------- | -------------------------- | ------------------------------------------------------------------------------ |
| what it is                   | `kind`, `payload`          | a screen reading, a transcript, a frame                                        |
| where it came from           | `source`                   | window `0x3C051E`, the microphone, `/tmp/a.wav`, the camera                    |
| when                         | `capturedAt`, `observedAt` | when the thing was there, and when it was read                                 |
| what produced it             | `producer`                 | `eyra` over MCP, `bloodasr` over a CLI, the model and its digest               |
| whether it is the same thing | `id`, `digest`             | a content-addressed handle an audit can recompute                              |
| what it may be used for      | `scope`                    | `answer`, `act`, `record`, and which apps; absent means answer and record only |
| how private it is            | `privacyClass`             | `public`, `personal`, `secret`                                                 |
| why it was escalated         | `escalationReason`         | the reason, when it was not acted on                                           |

`id` is `obs_` plus the first 24 hex of the sha256 of the canonical payload, so two
machines that observe the same content produce the same id, and an observation that
travels between a phone and a laptop can be checked rather than trusted
(`fromWire` throws `ObservationIntegrityError` when it does not match).

`lineage.derivedFrom` links a derived observation to the ones it came from, which is how
an action cites the exact frame it acted on. `Senses.trace()` keeps every observation the
process handed out, in order, and `Senses.cite(id)` returns one by id.

## The four calls

| call      | kind     | a caller asks                     | a provider may answer with                        |
| --------- | -------- | --------------------------------- | ------------------------------------------------- |
| `see`     | `screen` | read this window as controls      | the accessibility tree, OCR, or both              |
| `capture` | `image`  | give me the pixels                | a screenshot, a file, a camera frame              |
| `hear`    | `audio`  | record this and give me the words | the sound with its transcript                     |
| `read`    | `text`   | what does this say                | a file read as UTF-8, a transcript of a recording |

The source type is what the caller knows. `capture({ source: { type: 'file', path } })` and
`capture({ source: { type: 'screen' } })` are the same request to the caller, and the
registry picks `file-image` or `redshot` accordingly. That is the sentence this layer
exists to make true.

## Adding a provider

A provider declares what it can do, whether it can do it here, and does one thing:

```ts
export interface SenseProvider<Req, P extends SensePayload> {
  capability(): SenseCapability; // kinds, sources, platforms, needs, transport
  probe(): Promise<Availability>; // ready, or the reason it is not
  accepts?(source: SenseSource): boolean; // when the kind alone cannot tell two apart
  run(request: Req, context: SenseContext): Promise<SenseResult<P>>;
}
```

`probe` is separate from `run` on purpose. A caller deciding whether to ask for a screen
frame should learn that the only eye is Windows-only without paying for a failed attempt,
and that answer belongs in a plan, not in an exception. When nothing can do the job the
registry throws `SenseUnavailableError` naming every provider it tried and why each said
no, which is the difference between "no eye here" and "the eye crashed".

## Policy sits above the providers

Two rules are code, in `src/providers/senses/policy.ts`, and no provider may make them:

- **Stay silent when the speech was not addressed to it.** The address signal travels on
  the observation (`AudioPayload.addressed`), set by whatever can know - a wake-word
  matcher, a push-to-talk button, a call the user started. Absent means nobody decided,
  and silence is the default, because a wrong answer here is heard by someone else.
- **Ask the owner, outside the model, before money, publishing, deletion or sending.**
  `decideAction` refuses anything outside the allowed apps first and then confirms those
  four kinds; a model asked to police itself will sometimes agree with itself.

Both came from Muse's senses trial, which reached them independently; the record is in
`docs/research/senses-trial-muse.md`, copied unaltered from PR #1783 and credited there.

`scope`, `privacyClass` and `escalationReason` also came from Muse's frame, and Ansy
decided on 1 January 2027 that they go into this contract rather than a second shape
beside it. What reads them today, said plainly:

- `scope` is read by `decideActionFor`: an observation that never declared `act` cannot
  authorize an action, and one taken in an app cannot authorize acting in another.
- `privacyClass` is read by `mayShare`, which refuses `secret`. Nothing in the registry
  enforces it yet - it is a helper for the callers that hand observations to a model, and
  its absence from that path is a gap rather than a guarantee.
- `escalationReason` has no reader yet. It is recorded so that an observation that was
  escalated says why, and a report that shows it is the first reader when one exists.

## What is behind it today

| provider         | sense                         | how it is reached            | platforms      | licence    |
| ---------------- | ----------------------------- | ---------------------------- | -------------- | ---------- |
| `eyra`           | screen: window tree + OCR     | MCP over stdio               | Windows        | Apache-2.0 |
| `redshot`        | image: screen or window frame | CLI                          | Windows, Linux | MIT        |
| `bloodasr`       | text: a recording's words     | CLI, one binary per language | Windows, Linux | Apache-2.0 |
| `bloodasr-audio` | audio + its transcript        | CLI                          | Windows, Linux | Apache-2.0 |
| `file`           | text from a file              | in process                   | any            | -          |
| `file-image`     | a picture from a file         | in process                   | any            | -          |

None of them covers a phone's screen or camera. That is a gap, not an omission: Mute
Phone needs its own eye, and the contract is the shape it should arrive in. `producer.device`
exists for exactly that case.

## The numbers, measured

All measured on 1 January 2027 on one Linux container with one usable CPU, so they are a
slow-hardware floor. Sizes are exact bytes from the published release assets. Time and
memory are medians of three runs, one process per run, peak memory read from the
process's own high-water mark.

| provider             | on disk                                    | one ordinary task        | time                                              | peak memory              |
| -------------------- | ------------------------------------------ | ------------------------ | ------------------------------------------------- | ------------------------ |
| `eyra` 0.4.0         | 2,190,848 B (2.09 MiB)                     | read one window          | 22 ms (publisher's figure, **not measured here**) | not measured             |
| `redshot` 0.4.3      | 1,211,904 B exe / 2,071,000 B Linux        | one screen capture       | not measured (needs a display)                    | not measured             |
| `bloodasr` (Arabic)  | 30,343,756 B packed, 37,256,790 B expanded | 12.03 s of Arabic speech | 1,130 ms warm, 1,765 ms cold                      | 132 MB warm, 208 MB cold |
| `bloodasr` (English) | 30,389,548 B packed                        | 6.42 s of English speech | 727 ms warm                                       | 132 MB                   |
| `file`               | -                                          | a 2 KB text file         | under 1 ms                                        | -                        |

The eye and the screen frame are Windows programs and this container is Linux, so those
two rows have no measured time. Saying so is the point: a number from a README is the
publisher's number, not ours. `scripts/senses-footprint.mts` prints this table for
whatever is present on the machine it runs on, and the Windows workflow in
`.github/workflows/senses-measure.yml` exists to fill the two empty rows on a real
Windows machine.

The `bloodasr` rows are its own engine built for wasm and driven from node, because its
Linux binary needs glibc 2.36 and this container has 2.35. Same model, same code,
single-threaded: a floor, not the product's speed.

## Why the ear is BloodASR and not what we had

Our speech path was Whisper tiny int8 through `sherpa-onnx-node`
(`src/providers/local-voice/jarvis/stt.ts`). Measured on the same clips, same method:

|                                       | Whisper tiny int8 (ours)      | BloodASR   |
| ------------------------------------- | ----------------------------- | ---------- |
| Arabic 12.03 s, decode                | **630 ms**                    | 1,010 ms   |
| Arabic 12.03 s, process start to text | **1,025 ms**                  | 1,130 ms   |
| Arabic, words wrong                   | 17 of 21, including non-words | 0          |
| English 6.42 s, decode                | **245 ms**                    | 597 ms     |
| English, word error                   | 29.4%                         | **0%**     |
| peak memory                           | 326 MB                        | **132 MB** |
| on disk                               | 99 MB                         | **30 MB**  |

The incumbent is faster and the replacement is right. On Arabic the incumbent's output is
not readable text - التعالل, البرنامي, الصابعات are not words - so the speed is the speed
of producing something unusable. That is why the swap is in `stt-worker.mjs` behind the
same message protocol: the rest of the app does not know it changed, and the fallback is
one field.

The one number worth chasing later is the 380 ms decode gap, and it is not worth chasing
on this evidence: the wasm build single-threaded is a floor, and the native binary on a
real machine has not been measured yet.

## What this layer does not do

- It does not decide what an observation means. No model runs here.
- It does not store observations beyond the trace. Persisting them is the caller's job.
- It does not redact by itself. A provider that masks something records it in
  `redactions`; a provider that does not mask is visible as one that does not.
- It does not capture from a phone. Nothing here runs on Android or iOS.
- `probe()` asks the loader as well as the filesystem, because a Linux binary built
  against a newer glibc exists, is executable, and still refuses to start - which is
  exactly what both Linux binaries did on the machine this was written on. The answer
  is the loader's own words ("needs GLIBC_ABI_DT_RELR, which this system does not
  have") rather than a failure at the first real request.
