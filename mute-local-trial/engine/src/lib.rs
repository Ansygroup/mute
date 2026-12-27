//! Mute new engine kernel: original Rust, std only, zero dependencies.
//! Router + bounded cache + reference index + durable ledger + hybrid
//! local/provider lane, behind the existing WhatsApp/Telegram doors and
//! the existing browser step. The kernel never executes danger
//! (money/publishing/destructive): it holds it for the existing
//! approval path. Provenance: written from scratch for Mute; ideas
//! only from evaluated research, no third-party code copied.

pub mod cache;
pub mod channel;
pub mod http_driver;
pub mod hybrid;
pub mod instant;
pub mod index;
pub mod ledger;
pub mod local_free;
pub mod model;
pub mod providers;
pub mod router;
pub mod scout;
