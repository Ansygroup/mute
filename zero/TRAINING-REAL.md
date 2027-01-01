# Zero real training plan

Date: 2026-12-29 09:21 Cairo. Status: plan only. Zero is NOT training on real
data today. Current evolution is synthetic with accept/reject gates and
rollback. No private data has been uploaded anywhere for training.

## Rule zero

No training run starts without: licensed data, explicit consent for any
device data, anonymisation before anything leaves the device, a before/after
eval gate, and a rollback path. Secrets, accounts, payment data, recovery
words, and private screens never enter training, in any form.

## 1. Data sources (licensed only)

- Public datasets with a licence that permits training and redistribution of
  derived weights; licence recorded per dataset before use.
- Ansy's own project text only where he approves it in writing per project;
  private code is not uploaded to third-party training services.
- Synthetic data generated locally, labelled synthetic, never mixed silently
  with real data.
- Teacher outputs only from models whose terms permit distillation; hidden
  teacher, never the visible product, never relabelled "Zero" while external.
- Every dataset entry: source, licence, date fetched, size, language mix,
  dedup and PII-filter result. Unknown licence = excluded.

## 2. Consent and anonymisation (device learning)

- Opt-in, off by default, per device, revocable in one tap.
- On-device first: patterns and small prototypes are computed locally; raw
  text, audio, images, and screens stay on the device.
- Only anonymised, aggregated signals may go to Big Zero: no names, contacts,
  tokens, locations, or verbatim private text. Anonymisation filter runs
  locally and fails closed; if it cannot prove removal, nothing leaves.
- User can see what would be sent before sending, and can delete local
  learning data at any time. Revoking consent stops future sends and queues
  deletion of that device's contributions where technically possible.
- Small Zero keeps learning locally even with consent off; nothing leaves.

## 3. Small / Big training loop

- Small Zero (on device): decision/routing/context skills, light adaptation
  from local patterns, hard size cap (base under 100 MB target, decision
  core under 1 MB). Updates must not grow it; growth means a new derivative.
- Big Zero (own cloud/server, 24h): trains on licensed data plus consented
  anonymised signals, routes to specialist derivatives (Security, Code,
  Media, Game, Research, Creative, Phone, Data). User sees one Zero.
- Distillation down: Big Zero produces small specialist updates; each update
  is a versioned package with size, hash, and eval report attached.
- Derivatives train gradually, one at a time, measured before adoption.
  Wrong routing is a training bug, not a user problem: confidence-based
  routing with abstain/escalate stays in the loop.
- Blood lane: decision/routing/global text in Blood with Rust safety shell.
  Training infrastructure never runs secrets through unaudited Blood crypto.

## 4. Eval gates (before / after, mandatory)

- Frozen held-out sets per pillar: context, lightness, speed, evolution,
  real-time; plus routing/danger/privacy/intent with denominators stated.
- A candidate update ships only if: held-out scores do not regress beyond
  the stated tolerance, speed/lightness targets still pass on real device
  measurement (Windows and iPhone, not only synthetic), and safety cases
  (payment/delete/password) still block or ask-confirm.
- Headline numbers are held-out numbers. Tuning-seed numbers are footnotes.
- Human spot-check in Arabic and English before any user-visible change.
- Failed gate = no ship, no exceptions, result recorded either way.

## 5. Rollback

- Every shipped update is versioned; previous version stays installable.
- Automatic rollback triggers: crash rate, latency regression, safety-case
  failure, or user report threshold. Manual rollback in one tap.
- Device learning data is separable from model weights, so rolling back a
  model never deletes the user's local memory without their say-so.
- Rollback itself is tested synthetic before it is trusted real.

## 6. Compute and free limits

- Free only until Ansy decides a specific paid item. No spending, no paid
  training runs, no accounts that are not his.
- Start where free compute honestly reaches: small specialists, distillation
  from licensed teachers, local adaptation. Say plainly when a goal needs
  compute we do not have for free; do not fake scale with synthetic numbers.
- Training jobs are queued, checkpointed, and resumable; a stopped machine
  loses at most one checkpoint interval.
- Energy/battery: heavy training never runs on the phone battery. Device
  learning is light and charges-first; Big Zero does the heavy work.

## 7. First real steps (in order)

1. Pick one derivative (Code routing) and one licensed dataset; record licence.
2. Freeze its held-out eval set; measure current Zero as the baseline.
3. Train the smallest possible update on free compute; measure after.
4. Gate: ship to Ansy's Windows hub workspace only if it passes; rollback ready.
5. Only then repeat per derivative. Device consent flow ships before any
   device signal is collected, never after.

## Honest limits

- No Big Zero cloud exists yet; no real training run has happened.
- Arabic/global voice and eye quality are unproven; training data for them
  must be licensed and measured, not scraped quietly.
- This plan does not promise a date or a score. It promises gates.
