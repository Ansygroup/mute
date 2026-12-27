//! Mute: clean original architecture, assembled locally.
//! Kernel = router + cache + reference index/memory + swarm +
//! quiet-evolution gate, behind a WhatsApp/Telegram channel adapter. Stand-in model; no production wiring yet.

pub mod cache;
pub mod channel;
pub mod evolve;
pub mod http_driver;
pub mod hybrid;
pub mod index;
pub mod ledger;
pub mod local_free;
pub mod model;
pub mod providers;
pub mod router;
pub mod scout;
pub mod swarm;
pub mod update;
