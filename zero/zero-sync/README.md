# zero-sync — persisted graph + small↔big Zero delta sync (prototype)

Standalone, original, stdlib-only. Built 2026-12-29 to close the
`zero_graph` gap (stateless per request, no persisted graph, no
small-Zero/big-Zero sync) **without editing** `mute-local-complete`
engine/skills files, so the ready push-batch diff is untouched.
Nothing here is pushed, published, or wired into Mute/Mute Phone yet.

## Files
- `zero_sync.py` — store + consent + delta prepare/apply + route/retrieve
- `test_zero_sync.py` — 20 unit tests (synthetic only; 9 are
  regression tests from the 2026-12-29 audit probes)
- `bench_zero_sync.py` / `bench_result.json` — measured synthetic bench

Run: `python3 -m unittest -v` · `python3 bench_zero_sync.py --out bench_result.json`

## Design
**Storage: stdlib sqlite3** (justified in module docstring): one
portable file, transactional upserts + indexes (no whole-graph
rewrite like JSON/JSONL, no torn lines), WAL + `synchronous=FULL`
crash safety, tombstones/watermarks/seen-ids as rows. Cost: opaque
binary file; `stats()` / `full_export_local()` (local only) inspect it.

**What may leave the device — only with consent, only:**
bucketed aggregate counts + bucketed mean confidence per allowlisted
tag/kind, prototype term weights over an allowlisted public
vocabulary, quantised confidence deltas vs the last acked baseline.
Groups with support < k (default 3) are suppressed; counts bucketed
(3/5/10/25/…), values quantised to 0.01, time coarsened to a day.
**Never:** node ids, labels, text, precise timestamps, device/user
ids, non-allowlist tags/terms/relations.

**Consent fail-closed:** default off; missing/malformed/expired/
wrong-scope ⇒ payload `b""`, **0 bytes**, watermark unmoved. Non-finite
expiry (`NaN`/`inf`, e.g. via JSON) and bool expiry fail closed, never
permanent. Scopes are separate (`aggregates` / `prototypes` /
`confidence`) with **per-scope watermarks**: a scope advances on ack
only if it was consented, fully sent (not trimmed) and nothing was
k-suppressed, so a partial-scope or trimmed ack never deletes unsent
data — held-back scopes re-send next delta (`report["held_back"]`,
`report["dropped"]`). `k` has a hard floor of 3 in code; a caller
passing `k=1` cannot emit a single-document delta. Preparing a delta
does not advance any watermark — only peer ack (`commit_export`,
which refuses forged/stale prepared deltas and never rewinds) does,
so a lost delta re-sends byte-identically.

**Size-bounded:** default ≤ 8192 B, hard cap 65536 B, deterministic
trimming (confidence kept first, then aggregates, then prototypes).

**Version/conflict:** persisted Lamport clock; versioned tombstones;
delta carries schema v, base watermark, lamport, content-hash id.
Receivers persist seen ids (re-apply = no-op), ignore stale per-key
versions, and resolve equal-version conflicts deterministically by
value-hash (same winner on every device, no wall-clock trust).
Inbound payloads are size-bounded and strictly re-validated whole:
exact key set (unknown fields rejected), bools rejected, bucket values
only, term rows shape-checked, and lamport bounded to local clock +
1,000,000 so a forged `10^18` cannot poison the clock. `apply_delta`
never raises on malformed input. Prototype nodes live in the reserved
`proto:` id namespace (user `add_node` there raises; apply never
overwrites a non-prototype row). Arabic is normalised for search/
routing/prototypes (diacritics/tatweel stripped, alef/ya/ta-marbuta
folded, definite article removed) and the allowlist vocabulary now
includes normalised Arabic domain terms. Note: the content-hash id is integrity/idempotency, **not**
authentication — transport auth/signing is still needed before any
real deployment (see Next).

## Measured results (synthetic data, this machine, 2026-12-29)
From `bench_result.json` (seed 20261229; re-run to reproduce):
- Persistence: 1,200 docs reload + full content-hash verify (hash now
  covers text + edges), p50 ≈ 11.2 ms (9 reps, hash matched).
  *Measured.*
- Delta vs full: first delta **1,986 B** vs full graph 511,562 B
  (**0.39%**); forced 1,024 B bound honoured exactly. *Measured.*
  (Numbers moved vs the earlier 1,278 B / 355,239 B because the
  bench corpus is drawn from `VOCAB`, which now also contains Arabic
  terms — not a regression in the protocol itself.)
- Incremental: +6 docs ⇒ 232 B delta (11.7% of first), incl. a
  quantised confidence delta. *Measured.*
- Consent-off leak: 0 B across none/default/revoked/expired/
  malformed consent; private marker absent from consented delta.
  *Measured (tests + bench).*
- Routing/recall before→after applying big-Zero prototypes to a
  300-doc small store: route 0.00→0.97, recall@5 0.00→0.97 over
  120 queries (Arabic terms in the bench corpus dilute the English
  prototypes slightly). **Synthetic mechanism test only** — small docs use a
  constructed synonym vocabulary disjoint from canonical queries, so
  this proves the plumbing moves useful prototype signal; it is
  *not* field accuracy and must not be quoted as such.
- Route latency after sync: ≈78 ms total for 20 queries
  (≈3.9 ms/query) on this machine, 300-doc store. *Measured;
  retrieve/route scan all nodes — an inverted index is future work
  before large on-device graphs.*

## Honest limits
- **Fixed 2026-12-29 (audit must-fixes, regression-tested):**
  finite-expiry consent, k floor, per-scope watermarks + trimmed
  re-send, strict inbound validation (lamport bounds, bool/term-row/
  unknown-field rejection, never-raises), prototype id namespace,
  Arabic normalisation + Arabic allowlist terms, content-hash covers
  text, forged-ack rewind refused, NaN confidence fails safe.
- Bucketing + k-suppression + allowlists are risk reduction, not a
  proof of anonymity: coarse activity ("lots of security work") can
  still be inferred, especially across many deltas. No differential
  privacy noise yet — that is a deliberate next decision, not a
  silent omission.
- **Exact `lamport`/`base` mutation counters and a coarse day bucket
  still leave the device** in every consented delta, defeating count
  bucketing for activity volume. Bucketing/coarsening them needs a
  receiver-versioning redesign — **open design decision for Ansy**,
  together with cross-device versioning (bare lamport is not
  comparable across devices; a busy device outranks a quiet one).
- Deletions do not sync as tombstone counts yet; aggregates are
  changed-since-watermark windows, not totals; edges do not sync.
  `retrieve` can still surface tag-boosted docs with no lexical
  overlap. Corrupt DB raises with no quarantine/rebuild path.
- No transport, auth, signing, encryption, or multi-device identity
  — protocol payloads only; `apply_delta` must only see payloads from
  a trusted local source until signing exists. No integration into
  Mute/Mute Phone, Rust engine, or `zero_graph.py` (by design).
- Confidence here is stored node confidence, not trained model
  calibration; derivative sizes elsewhere remain estimates. Nothing
  measured on a real device.

## Next (needs Ansy's word where noted)
1. Decide: DP noise on aggregates? k value? consent UX copy/scopes?
2. Transport + signing design (per-device key, replay window) —
   design first, no accounts/keys created without Ansy.
3. Wire behind a flag into small Zero only after the ready
   `zero_graph` batch lands; port the store to Rust engine later
   with the same schema-v1 payloads + shared test vectors.
4. Inverted index for retrieve/route; larger Arabic vocabulary;
   lamport-leakage + cross-device versioning design (above).
