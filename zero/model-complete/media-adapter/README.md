# Zero media adapter contract — piece 6/7

Original vision/speech adapter contract. Idea-level inspiration only
(a platform media abstraction); no code, assets, or text copied from
any project. Synthetic data only. Stdlib-only Python, no host probing:
the environment is an injected dict, so nothing here touches devices
or system paths.

## What it is

- **Platform abstraction** (`contract.py`): descriptors + probes for
  Apple (Vision/Speech services), Android, Windows, Linux (local
  runtime placeholder), and Web (browser speech/capture), plus an
  always-present text/file fallback that never pretends to see or hear.
- **Capability detection**: from the injected env; file intake/output
  always present, sensory capabilities only when explicitly declared,
  and distrusted entirely on an unknown platform.
- **Adapter selection**: scored (platform 100, required capability
  10 each / −25 missing, language 20/8, format in/out 5 each,
  on-device 3). Missing capabilities are named in `Selection.missing`;
  a degraded pick is flagged `fallback_used`, never silently upgraded.
- **All-formats intake/output** (`formats.py`): txt, json, csv, pdf,
  zip, docx, xlsx, pptx, png, jpg, mp3, wav, ogg, mp4, code — detected
  by magic bytes / container members / text parse, filename hint only
  as tiebreak. `plan_output` states honestly that 11 of 15 formats
  need a real encoder/renderer backend; only txt/json/csv/code are
  stdlib-writable.
- **Global language tags** (`languages.py`): any well-formed
  BCP-47-style tag (not an allow-list), normalization, fallback chains
  (`zh-Hant-TW → zh-Hant → zh → en`), RTL primary subtags, match
  scoring. Tag validity ≠ a model exists for that language; adapters
  declare their languages and undeclared ones degrade.
- **Consent gate** (`consent.py`): scoped (camera / mic /
  camera+mic), expiring, revocable, audited without storing media.
  Live capture without a live grant is refused; file input needs no
  consent; capability never implies permission.
- **No fabrication**: contract results carry `content: None` /
  `audio: None`. OCR text, labels, transcripts, and synthesized audio
  are the plugged-in backend's job, or the result is `degraded`.

## Measure

```sh
python3 -m unittest discover -s tests -v   # contract tests
python3 measure.py                          # writes RESULTS.json
```

`measure.py` reports the test denominator, per-format detection on
synthetic headers (with and without filename hint), adapter-selection
correctness over named scenarios, and contract-overhead latency
(p50/p95/max, this machine, this run).

## Plug-in

A real backend implements the same shape as `SyntheticAdapter`:
an `AdapterDescriptor` (platform, capabilities, declared languages,
formats in/out, backend label), a `probe()` returning live
capabilities, and run methods returning `MediaResult` with real
content. Register it in the adapter list passed to `select_adapter`;
selection, consent, language, and format routing need no changes.
Native bindings (Apple/Android/Windows/Web services, a Linux local
model) live behind that seam and are not in this piece.

## Critique vs the legendary bar (all-formats / realtime eye / voice)

This piece is the contract and routing layer only — by design, and
that is also its limit:

- **Not an eye or a voice yet.** No vision model, OCR, speech
  recognition, or synthesis is bundled or measured. "Realtime" here
  is a declared capability flag, not a measured frame/audio rate.
  Contract overhead (sub-0.1 ms p50) says nothing about inference
  latency, accuracy, or streaming behaviour.
- **All-formats means detected and routed, not understood.** A docx
  is recognised by container members; its text is not extracted.
  pdf/png/mp4 content, zip contents beyond member names, and code
  semantics are untouched. Output for 11/15 formats needs encoders
  that do not exist in this piece.
- **Detection edge cases remain:** extensionless code vs prose,
  single-column csv vs txt, json scalars, truncated/corrupt
  containers, polyglot files, and formats outside the 15 (heic, webp,
  mov, epub…) all degrade to `unknown`/hint rather than being solved.
- **Languages are tags, not coverage.** Any tag parses; only
  adapter-declared languages score. Dialect-level speech quality,
  code-switching, and RTL rendering are backend/product concerns.
- **Consent is in-memory and single-process.** No OS permission
  prompt integration, no persistence, no per-app identity; a real
  product must bind grants to the platform permission system and
  surface a visible capture indicator.
- **Blockers to legendary:** (1) real native bindings per platform
  with measured accuracy/latency on real devices; (2) streaming
  vision/speech with backpressure and interruption; (3) content
  extractors/encoders for the 11 binary formats; (4) language
  coverage matrix measured per adapter, Arabic first; (5) privacy
  review of where frames/audio go (on-device vs cloud) per adapter.
