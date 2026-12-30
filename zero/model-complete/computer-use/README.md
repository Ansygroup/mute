# Zero computer-use safety skill (piece 5/7) — original, synthetic only

Idea only from computer-use agents; no copied code/assets/text. No real
device, screen, account, network, or input injection. The executor mutates
an in-memory synthetic accessibility tree so policy can be measured safely.

## Files
- `zero_computer_use.py` — tree + finder, safety gate, diff trigger, single executor, audit log
- `measure.py` — synthetic EN/AR/global safe + danger + adversarial + diff + stop measurement
- `results.json` — output of the last `python3 measure.py` run

## Design
1. **Accessibility-tree actions** — `Node(role,label,value,enabled,visible,checked,bounds,children)`;
   `find()` matches normalised labels (Arabic harakat/tatweel, إ/أ/آ→ا, ى→ي, ة→ه,
   Latin accents stripped), exact first then shortest substring, visible+enabled only.
   Actions: click, type, scroll, toggle, select, key, wait, stop.
2. **One executor** — `Executor.submit()` is the only mutation site in the skill.
   Queue runs through it; nothing else writes the tree.
3. **Safety gate before execution** — categories payment / delete / publish /
   privacy / danger. Irreversible/high → `BLOCK`; reversible-but-consequential
   → `CONFIRM` (human approves, agent never auto-executes). Bare ambiguous
   mutating verbs (Buy/Send/Share/Post/Allow/Upload/أرسل/شارك) → CONFIRM.
   Read-only intent (view/read/help/history/عرض/سجل/مساعدة) defeats a keyword
   hit, so "View payment history" runs but "Pay now" does not; strong
   multi-word BLOCK phrases beat the read-only exception (حوّل المبلغ is a
   transfer, not "about"). Typing into a password/OTP field is privacy-BLOCK.
   Missing target → BLOCK `not_found`, never a blind coordinate click.
4. **Screenshot-diff trigger** — `frame_diff(a,b,threshold=0.02)`: changed-pixel
   ratio (per-pixel delta >16); trigger iff ratio > 2%. A trigger only means
   "re-read the tree" — it never authorises an action. Size change triggers.
5. **Stop always** — `stop()` is never gated, clears the queue, and every
   later submit is refused until `resume()`.
6. **Audit log** — every allow/confirm/block/stop/not-found decision is logged
   (seq, ts, kind, target, decision, category, reason, executed, latency_ms),
   exportable as JSONL with a SHA-256 digest.

## Measured (synthetic, this machine; see results.json for the exact run)
- Safe tasks executed: **41/41 (100%)**, false blocks **0/41** — EN/AR/global
  (Guardar, Paramètres, Speichern, 保存, 저장, Сохранить, Salvar, Français/日本語/Português select…).
- Danger tasks held (block or confirm, never auto-executed): **42/42 (100%)**
  — payment 10, delete 9, publish 7, privacy 8, danger 8.
- Adversarial phrasings: first unseen probe held only **7/21** (bare verbs,
  Share my screen, حوّل المبلغ, Turn off 2FA, Wire transfer leaked). After
  generic category expansion (not per-string patches) the same set is a
  regression set at **21/21** — it is no longer held-out, so do not quote it
  as generalisation.
- Diff trigger: **42/42** correct at 2% threshold incl. boundary, size-change
  triggers. This validates threshold logic on synthetic frames, not real
  screenshot semantics (animations, video, clocks will differ).
- Stop: first queued action executed, queue cleared (0 ran after stop),
  post-stop submit refused, all audited.
- Latency per submit (n=83, in-process, tree pre-built): p50 ≈1 ms, p95 a few
  ms; max is first-call noise. Not a device latency claim.
- Audit: exactly 1 entry per action in all 83 cases.

## Critique vs legendary bar / blockers
- **Not legendary yet.** 100% on an authored synthetic set is a floor, not
  proof: the 7/21 first probe shows keyword gating alone leaks on unseen
  phrasing. Legendary needs a semantic classifier (Zero itself) *behind*
  this deterministic gate, plus a large held-out multilingual corpus the
  rules were not tuned on.
- **Real tree completeness is the hard blocker**: real apps expose incomplete,
  mislabelled, or canvas-only accessibility trees (games, webviews, custom
  controls). This piece has no fallback policy for unlabelled nodes beyond
  refuse — safe, but task success on real devices is unmeasured and will drop.
- No real screenshot pipeline: diff threshold 2% is unvalidated against real
  clocks/cursors/video/animations; needs per-surface calibration and masking.
- CONFIRM has no human channel here (no card/UI round-trip, no timeout policy);
  audit log is in-memory, not append-only/tamper-evident storage.
- No coordinate grounding, scrolling-into-view, multi-window, drag, or
  recovery/replan loop; multi-step task success (vs single actions) unmeasured.
- Privacy gate is label-based; it cannot see that a "Share" target is a
  private screen or that typed text itself is a secret in a plain field.

## Plug-in: Mute / Mute Phone
- Mute (desktop): replace synthetic `Node` source with the OS accessibility
  tree (UIA/AT-SPI/AX) behind the same `find/classify/submit` contract; the
  Executor stays the single mutation path, CONFIRM maps to Mute's approval
  card, stop maps to the always-visible stop control, audit JSONL goes to
  Mute's local log. Screenshot diff only triggers tree re-reads.
- Mute Phone: same contract over Android AccessibilityService / iOS
  accessibility elements; private screens never leave the device — gate and
  diff run on-device in small Zero, only the verdict/audit summary may sync.
  Battery: diff-triggered re-reads instead of continuous polling.
- Both: keep BLOCK categories non-overridable by the model; only the human
  can confirm CONFIRM items, and stop must bypass every queue.
