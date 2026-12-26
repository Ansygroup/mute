# mute-core — Mute's native core (Rust, zero dependencies, Linux-first)

Original code, MIT, std only: no crates, nothing to fetch, pin, or audit
beyond this folder. Three components behind stable interfaces, integrated
as a seam next to the existing TypeScript — nothing existing is replaced:

| Component                 | Module          | Existing code it sits beside                                                      |
| ------------------------- | --------------- | --------------------------------------------------------------------------------- |
| Update verifier           | `src/update.rs` | `desktop/main/updates.mjs` (transport, pinned release, digest root)               |
| Event ledger + provenance | `src/ledger.rs` | `src/server/ledger.ts`, `src/server/receipt.ts` (Ed25519), provenance-tags design |
| Arabic BM25 index         | `src/search.rs` | Postgres `english` tsvector history/episodic search                               |

TypeScript calls the `mute-core` binary through
`src/server/native-core.ts` (protocol `mute-core/1`, argv/stdin/stdout,
exit 0 accept / 2 reject / 3 usage-or-IO). No FFI, no napi, no new npm
dependency. The binary path is explicit (`MUTE_NATIVE_BIN`); nothing is
searched on PATH and nothing is downloaded.

## Honest limits (read before wiring)

- **Hashing is slower than OpenSSL.** The SHA-256 is hand-rolled FIPS
  180-4 without SHA-NI: measured ~117 MiB/s on 64 KiB records vs
  ~720–750 MiB/s for Node/Python+OpenSSL on the same VM (240 MiB hashed,
  medians of 5 interleaved runs; `bench/run_bench.py`). On 256 B records
  it beats Node per-call overhead and still loses to Python. The reason
  to have this code is safety shape — memory safety, append-only types,
  fail-closed policy, 2.5 ms startup, a ~0.4 MB binary — **not speed**.
- **Not a root of trust.** Until a vetted SHA-256 (e.g. the `sha2` crate
  with SHA-NI, or OS crypto — a supply-chain decision) replaces
  `src/sha256.rs`, the file-hash check is defence-in-depth beside the
  existing digest comparison. Metadata/policy checks (version
  monotonicity, platform/signing allowlists, replay detection) do not
  depend on the hash and can enforce as-is.
- **A hash chain is tamper-evidence, not identity.** It proves a
  sequence was not edited after its head was recorded somewhere trusted.
  Receipts (Ed25519) still prove who issued what; Postgres still stores.
- **Search is note/episode-sized.** Corpus over stdin, capped; no
  stemming, stopwords, or synonyms (ة folds to ه so `المدرسة` matches
  `المدرسه`, but `ال`-prefix variants like `مدرسة` vs `المدرسة` do not). Full message history stays in Postgres; the normalisation here
  is the reference for a future `simple` + letter-fold configuration.
- **Linux-first.** Developed and tested on Linux x86_64. The code is
  portable std Rust, but Windows/macOS packaging, signing, and the
  symlink/TOCTOU note in `update.rs` are unverified there. Windows
  updates are deferred by standing decision.

## Batch anchoring (`ledger-anchor-batch`, sprint-30)

Per-entry spawn measured p50 ~6.1 ms and capped cheap rule/cache
completions at ~120 tasks/s (sprint-29). `ledgerAnchorBatch` in
`src/server/native-core.ts` anchors up to 4,096 entries (≤64 KiB
payload each, ≤8 MiB total) in **one process**, returning one chained
hash per entry — byte-identical to sequential `ledger-hash`, so heads
stay valid and batches split/resume anywhere. Framing on stdin:
`<atMs> <kind> <source> <payloadLen>\n` + exactly `payloadLen` bytes,
repeated; stdout is `<seq> <hex>` per entry. All-or-nothing: any
malformed record, cap breach, or seq overflow rejects the whole batch
with no hash lines, and the TypeScript seam returns `undefined` for
anything short of a complete well-formed reply. Evidence-gated done:
an entry counts as anchored/done only when its hash came back from a
successful batch; a failed batch marks nothing and is safe to retry
with the same `prev`/`seq` (anchoring is pure).

## Build and test

```sh
cargo test --offline
cargo build --release --offline
MUTE_NATIVE_BIN=$PWD/target/release/mute-core # for tests/native-core.test.ts
python3 bench/run_bench.py                   # synthetic inputs, rewrites bench/results.json
```

## Wiring plan (separate batches, each with its own review)

1. CI: add the Rust job from the PR body (workflow files are owner-applied;
   the GitHub app cannot write them). It builds the binary, runs
   `cargo test`, then runs `tests/native-core.test.ts` with
   `MUTE_NATIVE_BIN` set so the native tests cannot skip there.
2. Update path: call `verifyUpdate` from the desktop updater after the
   existing metadata checks, log-only first, then enforce metadata;
   enforce file-hash only after the vetted-SHA decision.
3. Ledger: anchor receipt/approval issuance with `ledgerAnchorBatch`
   (one process per batch; `ledgerHash` only for singletons), persist
   `(seq, hash)` beside the row, record heads in receipts. Mark a task
   evidence-done only after its batch returns its hash.
4. Search: use `nativeSearch` for memory notes/episodes when the binary
   is present; Postgres remains the fallback and the history store.
