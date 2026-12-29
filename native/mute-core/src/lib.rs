//! mute-core: Mute's native core, original code, zero external
//! dependencies (std only), Linux-first.
//!
//! Three components behind stable interfaces, integrated as a seam, not a
//! rewrite. Nothing in the existing TypeScript is replaced by this crate:
//! - `update`: manifest/policy verifier for the desktop updater
//!   (desktop/main/updates.mjs keeps transport and the pinned release).
//! - `ledger`: append-only hash chain + provenance policy
//!   (Postgres ledger and Ed25519 receipts stay; this anchors them).
//! - `search`: Arabic-normalising BM25 index
//!   (Postgres history search stays for the full history).
//!
//! The binary (`mute-core`) exposes the same surface over argv/stdin/
//! stdout with a versioned, line-based protocol so TypeScript can call it
//! without FFI, napi, or a new dependency. Protocol: `mute-core/1`.

pub mod ledger;
pub mod search;
pub mod sha256;
pub mod update;

pub const PROTOCOL: &str = "mute-core/1";
