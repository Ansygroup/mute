# Mute — clean architecture slice

Original Rust (std only, zero dependencies).

- `src/router.rs` — cheap-first routing, danger gate, abstention, Arabic normalization
- `src/cache.rs` — TTL + source fingerprint + byte ceiling + value-density eviction
- `src/index.rs` — reference index, context cards ≤ cap with provenance; sourced memory with confidence + ACL
- `src/swarm.rs` — dependency DAG, ready waves, budget reservation, cancellation, fallen worker ≠ done
- `src/evolve.rs` — quiet-evolution gate: held-out, quality unchanged, ≥10% gain, size cap, rollback, visible log
- `src/channel.rs` — Mute engine for WhatsApp/Telegram channels; dedupe, approval hold, traces
- `src/ledger.rs` — durable append-only event ledger: chained checksums, idempotent append, torn-tail crash recovery, single-use hash-bound approvals, evidence-required completion
- `src/update.rs` — Mute-only update gate: Mute releases tagged `mute-vX.Y.Z`, SHA-256 + optional size verification; every other source fails closed
- `src/main.rs` — stand-in demo + `bench`

Run: `cargo run --offline` · Bench: `cargo run --offline --release -- bench` · Test: `cargo test --offline`

Stand-in model only. No real accounts, model, browser, voice, device, or sending.
