# Zero — smart turn detection / barge-in (original, synthetic)

Ideas only. No copied code or text, no vendor model, no audio, no network.
Everything measured here is invented frames/partials run through our own
decision rules on this machine. It proves the *contract and its failure
modes*, not real speech accuracy.

## The local loop contract
States: `idle -> listening -> thinking -> speaking`, plus `interrupted`.
Only whitelisted `(state, event)` transitions are accepted
(`turn_detector.TRANSITIONS`), so a late TTS callback cannot resurrect a
turn the user already interrupted. Backchannel is a self-loop: Zero keeps
talking. Barge-in from `speaking` goes to `interrupted`, then
`tts_stopped -> listening`, and the user's partial words are kept, never
discarded.

Our own latency *targets* (not vendor claims, not measured end-to-end):
VAD frame 5 ms, turn decision 10 ms, stop TTS after barge-in 120 ms,
first audio after end-of-turn 700 ms, UI-tree shaping 5 ms. A stage over
budget degrades (shorter reply, tree-only) instead of stalling silently.

## Decisions
- **VAD**: energy gate with separate on/off thresholds + 240 ms hangover,
  so a breath does not chop a word. Real device needs echo cancellation
  first, or Zero will barge in on itself.
- **End-of-turn**: silence is capped at 0.55 of the score — text can veto
  it. Open endings ("…and", "…لأن") and fillers subtract; terminal
  punctuation and falling pitch add. After 750 ms silence a
  complete-looking clause ends the turn even without punctuation
  (partials often have none).
- **Barge-in vs backchannel**: short quiet acknowledgements
  ("uh-huh", "تمام") and repeated-ack-only speech never stop TTS.
  Sustained content-bearing speech, or one urgent word ("stop", "وقف"),
  stops TTS. Sub-180 ms blips (cough, click, echo) are ignored.
- **Response shaping**: default payload is a compact UI tree
  (role/label/action). An image reference is attached only when the user
  asked to see something; never inline pixels by default.

## Measured (synthetic, seed 20261229, `python3 benchmark.py`)
- Clean end-of-turn: 540/540. Clean overlap: 450/450.
  **These are trivially perfect** — the cases were generated to match the
  rules. They only prove the code does what it says.
- Adversarial end-of-turn: **70/100** (v1 was 0/100 before the
  long-silence rule). Remaining 30 failures: a user silently thinking
  after a finished-looking clause gets cut in on. That ambiguity is
  inherent; only prosody/semantics/per-user pause habits can shrink it.
- Adversarial overlap: **60/90** (v1 was 30/90). Remaining 30 failures:
  an acknowledgement in a dialect our small lexicon does not know
  ("ايوا") is treated as "wait", so Zero neither stops nor acknowledges.
  A hand lexicon will always lose to real dialect variety.
- Decision latency on this machine: p50 ≈ 0.002–0.005 ms, p95 < 0.01 ms
  per decision. VAD: 3,000 synthetic 20 ms frames (60 s) in ≈1.7 ms.
  The decision code is not the bottleneck; real STT/TTS/network will be.
- Response shaping: tree-only 251 B; tree + image ref on demand 285 B;
  tree + synthetic 180,000-char inline image placeholder 180,268 B
  (99.86% larger). The placeholder size is invented, the ratio logic is
  the point: pixels on demand, tree by default.
- Loop contract: 4/4 valid transitions accepted, 3/3 invalid rejected.

## Critique of "legendary" realtime voice (vendor/research claims — NOT ours)
Vendor and research claims about realtime voice are theirs, not measured
here, and demo conditions are usually theirs too. Judge any such claim by:
1. **First sound ≠ correct action.** A fast "mm-hm" hides slow thinking.
   Measure time to the correct completed action, with denominator.
2. **Interruption demos rarely include echo.** Without acoustic echo
   cancellation the assistant interrupts itself; with aggressive AEC it
   may swallow the user's first words — the exact words that matter.
3. **Backchannel is the hard part**, not barge-in. Stopping on every
   "yeah" feels broken; never stopping feels deaf. Dialect
   acknowledgements break fixed lexicons (measured above).
4. **Silence thresholds are personal.** One fixed pause length cuts off
   slow speakers and makes fast speakers wait. Per-user adaptation is
   required, and it must be inspectable/resettable.
5. **Cloud demos hide the bill and the privacy cost**: always-streaming
   audio, per-minute pricing, and failure when the network drops.
   Zero's bar: local VAD/turn decision, audio leaves the device only
   after a local decision that it is speech for Zero.
6. **Screenshot-everything is token/latency bloat.** A compact UI tree
   answers most "what's on screen" turns; image only on demand.

## Plug-in points for real Zero
- Replace synthetic `Frame.energy` with the real VAD + AEC output;
  keep the hangover and the state machine unchanged.
- Feed real STT partials into `end_of_turn_score` /
  `classify_overlap`; log score + reasons per turn for calibration.
- Wire `barge_in` to the TTS stop callback and measure stop latency
  on device against the 120 ms target.
- Calibrate silence/lexicon per user and dialect from their own
  corrections, stored locally.
- Keep `shape_response` as the only exit: tree by default, image ref
  only on explicit visual request.

## Limits
No real audio, voices, noise, echo, Arabic dialect speech, STT errors,
or TTS were tested. Accuracy numbers are synthetic denominators only.
Nothing here is a complete voice model.
