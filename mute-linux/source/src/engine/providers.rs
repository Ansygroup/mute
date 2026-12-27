//! Provider registry: Mute's own light aggregator over free tiers,
//! using only Ansy's own keys, one key per provider. The catalog is
//! local and reviewed by hand; there is no automatic sync, no key
//! value stored here (only a key-slot name and a present flag), and
//! no network in this module: real HTTP drivers plug into
//! `RegistryDriver` later, tests/bench use a declared stand-in.
//!
//! Safety is inherited from `hybrid`: private or unknown work is
//! local only (fail closed), simple work is local, and only strong
//! explicitly-public work may reach a provider, with a redacted
//! prompt and the smallest redacted context card. Any provider
//! failure (429, error, timeout, cap, cooldown) falls through the
//! explicit priority order and finally to the local model; the
//! request never stops and never silently changes model: the
//! actual answering provider/model is named in the result.
//!
//! Limits below are configured/declared inputs, dated readings to
//! re-check before real use, never facts baked into logic: every
//! cap is an `Option` the operator can change or clear.

use crate::engine::hybrid::{classify, minimal_context, redact, Sensitivity};
use crate::engine::model::{Model, ModelReply, Usage};
use crate::engine::router::Route;
use std::collections::HashMap;

/// Data policy declared for a provider. Both still only ever see
/// strong public work through this registry; the distinction is
/// recorded so stricter routing can be added without a rewrite.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DataPolicy {
    /// Declared no-training / no-retention lane: non-private only.
    NoPrivate,
    /// May train on or retain free-tier content: public only.
    PublicOnly,
}

/// One catalog entry. `model` and the caps are configured/declared
/// values reviewed locally; `key_slot` names where the operator
/// keeps the single key (vault/env), the value never lives here.
#[derive(Clone, Debug)]
pub struct CatalogEntry {
    pub id: &'static str,
    pub display: &'static str,
    pub model: &'static str,
    pub priority: u8,
    pub policy: DataPolicy,
    pub key_slot: &'static str,
    /// Operator flag: a key exists in the slot. No value stored.
    pub key_present: bool,
    /// Configured caps (declared readings, re-check before use).
    pub daily_requests: Option<u64>,
    pub per_minute_requests: Option<u64>,
    /// Declared daily unit cap that is not requests (e.g. neurons).
    pub daily_units_note: Option<&'static str>,
    pub limits_note: &'static str,
}

/// The reviewed local catalog. Order = explicit fallback order:
/// Cloudflare, Groq, NVIDIA NIM, OpenRouter free. Models/caps are
/// declared placeholders from dated readings (2026-12-26 reports);
/// the operator confirms the exact model and caps when adding a
/// real key. Nothing here syncs from anywhere.
pub fn default_catalog() -> Vec<CatalogEntry> {
    vec![
        CatalogEntry {
            id: "cloudflare-workers-ai",
            display: "Cloudflare Workers AI",
            model: "configured-model",
            priority: 1,
            policy: DataPolicy::NoPrivate,
            key_slot: "MUTE_CLOUDFLARE_WORKERS_AI_TOKEN",
            key_present: false,
            daily_requests: None,
            per_minute_requests: None,
            daily_units_note: Some("declared 10000 neurons/day, resets 00:00 UTC"),
            limits_note: "configured/declared 2026-12-26; re-check before use",
        },
        CatalogEntry {
            id: "groq",
            display: "Groq",
            model: "configured-model",
            priority: 2,
            policy: DataPolicy::NoPrivate,
            key_slot: "MUTE_GROQ_API_KEY",
            key_present: false,
            // Conservative declared reading (Dec 2026: 10/min,
            // 100/day); earlier readings were higher. Configured.
            daily_requests: Some(100),
            per_minute_requests: Some(10),
            daily_units_note: None,
            limits_note: "configured/declared 2026-12-26; re-check before use",
        },
        CatalogEntry {
            id: "nvidia-nim",
            display: "NVIDIA NIM",
            model: "configured-model",
            priority: 3,
            policy: DataPolicy::NoPrivate,
            key_slot: "MUTE_NVIDIA_NIM_API_KEY",
            key_present: false,
            daily_requests: None,
            per_minute_requests: None,
            daily_units_note: None,
            limits_note: "limits unmeasured; operator configures caps with the key",
        },
        CatalogEntry {
            id: "openrouter-free",
            display: "OpenRouter free",
            model: "configured-model:free",
            priority: 4,
            policy: DataPolicy::PublicOnly,
            key_slot: "MUTE_OPENROUTER_API_KEY",
            key_present: false,
            daily_requests: Some(50),
            per_minute_requests: Some(20),
            daily_units_note: None,
            limits_note: "configured/declared 2026-12-26; block training backends",
        },
    ]
}

#[derive(Clone, Debug)]
pub struct DriverReply {
    pub text: String,
    /// The model that actually answered, as reported by the driver.
    pub actual_model: String,
    /// Provider-reported tokens when available; `None` = estimate.
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DriverError {
    RateLimited { retry_after_ms: Option<u64> },
    Failed,
    Timeout,
}

/// Seam for a real HTTP driver per provider. Implementations must
/// use exactly the one key in the entry's slot and report the
/// actual model and actual `model_usage` tokens when returned.
pub trait RegistryDriver {
    fn call(
        &mut self,
        entry: &CatalogEntry,
        prompt: &str,
        context_card: &str,
    ) -> Result<DriverReply, DriverError>;
}

/// Declared stand-in driver: no network, no key. Scripted per
/// provider id; records every payload so leakage is measurable.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Script {
    Success,
    RateLimited,
    Failed,
    /// Succeed the first N calls to this provider, then 429.
    SuccessThenRateLimit(usize),
}

#[derive(Default)]
pub struct StandInDriver {
    pub scripts: HashMap<&'static str, Script>,
    pub calls: HashMap<&'static str, usize>,
    pub payloads: Vec<(&'static str, String, String)>,
}

impl StandInDriver {
    pub fn new(scripts: &[(&'static str, Script)]) -> Self {
        Self {
            scripts: scripts.iter().copied().collect(),
            calls: HashMap::new(),
            payloads: Vec::new(),
        }
    }
    pub fn calls_to(&self, id: &str) -> usize {
        self.calls.get(id).copied().unwrap_or(0)
    }
}

impl RegistryDriver for StandInDriver {
    fn call(
        &mut self,
        entry: &CatalogEntry,
        prompt: &str,
        context_card: &str,
    ) -> Result<DriverReply, DriverError> {
        let n = {
            let c = self.calls.entry(entry.id).or_insert(0);
            *c += 1;
            *c
        };
        self.payloads
            .push((entry.id, prompt.to_string(), context_card.to_string()));
        match self
            .scripts
            .get(entry.id)
            .copied()
            .unwrap_or(Script::Success)
        {
            Script::RateLimited => Err(DriverError::RateLimited {
                retry_after_ms: Some(60_000),
            }),
            Script::Failed => Err(DriverError::Failed),
            Script::SuccessThenRateLimit(ok) if n > ok => Err(DriverError::RateLimited {
                retry_after_ms: Some(60_000),
            }),
            _ => Ok(DriverReply {
                text: format!("[{} stand-in] answered", entry.id),
                actual_model: entry.model.to_string(),
                prompt_tokens: None,
                completion_tokens: None,
            }),
        }
    }
}

/// Per-provider `model_usage` counters. Tokens are provider-reported
/// when the driver returns them, otherwise a labelled byte/4
/// estimate counted separately, never presented as actual.
#[derive(Clone, Debug, Default)]
pub struct ProviderUsage {
    pub requests: u64,
    pub successes: u64,
    pub failures: u64,
    pub rate_limited: u64,
    pub timeouts: u64,
    /// Times this provider was passed over (cooldown or cap).
    pub skipped_cooldown: u64,
    pub skipped_cap: u64,
    /// Times work fell through this provider to the next/local.
    pub fallthroughs: u64,
    pub prompt_tokens_actual: u64,
    pub completion_tokens_actual: u64,
    pub est_tokens: u64,
    pub cooldown_until_ms: u64,
    minute_window: u64,
    minute_count: u64,
    day_window: u64,
    day_count: u64,
}

#[derive(Clone, Debug)]
pub struct Attempt {
    pub provider: &'static str,
    pub outcome: &'static str, // success|rate_limited|failed|timeout|cooldown|cap|no_key
}

#[derive(Clone, Debug)]
pub struct RegistryReply {
    pub reply: ModelReply,
    /// Provider id that answered; `None` = local.
    pub provider: Option<&'static str>,
    /// Actual model that answered; `None` = local.
    pub actual_model: Option<String>,
    pub attempts: Vec<Attempt>,
    /// Clear machine-readable reason when no provider could serve,
    /// e.g. `no_providers_configured`, `all_providers_unavailable`.
    pub provider_error: Option<&'static str>,
}

pub struct ProviderRegistry<L: Model, D: RegistryDriver> {
    pub local: L,
    pub driver: D,
    entries: Vec<CatalogEntry>,
    usage: HashMap<&'static str, ProviderUsage>,
    pub context_cap: usize,
    pub default_cooldown_ms: u64,
    pub local_calls: u64,
    pub fallbacks_to_local: u64,
    pub private_kept_local: u64,
    pub unknown_kept_local: u64,
    pub simple_kept_local: u64,
}

impl<L: Model, D: RegistryDriver> ProviderRegistry<L, D> {
    pub fn new(local: L, driver: D, entries: Vec<CatalogEntry>) -> Result<Self, &'static str> {
        let mut reg = Self {
            local,
            driver,
            entries: Vec::new(),
            usage: HashMap::new(),
            context_cap: 1024,
            default_cooldown_ms: 60_000,
            local_calls: 0,
            fallbacks_to_local: 0,
            private_kept_local: 0,
            unknown_kept_local: 0,
            simple_kept_local: 0,
        };
        for e in entries {
            reg.register(e)?;
        }
        Ok(reg)
    }

    /// One entry (one key) per provider: duplicates are refused,
    /// so multiple accounts cannot be used to evade limits.
    pub fn register(&mut self, entry: CatalogEntry) -> Result<(), &'static str> {
        if self.entries.iter().any(|e| e.id == entry.id) {
            return Err("duplicate_provider_one_key_only");
        }
        self.usage.insert(entry.id, ProviderUsage::default());
        self.entries.push(entry);
        self.entries.sort_by_key(|e| e.priority);
        Ok(())
    }

    pub fn entries(&self) -> &[CatalogEntry] {
        &self.entries
    }
    pub fn usage(&self, id: &str) -> Option<&ProviderUsage> {
        self.usage.get(id)
    }
    pub fn mark_key_present(&mut self, id: &str, present: bool) {
        if let Some(e) = self.entries.iter_mut().find(|e| e.id == id) {
            e.key_present = present;
        }
    }

    fn local_reply(
        &mut self,
        route: Route,
        prompt: &str,
        card: &str,
        lane: &'static str,
        attempts: Vec<Attempt>,
        provider_error: Option<&'static str>,
    ) -> RegistryReply {
        self.local_calls += 1;
        let mut r = self.local.complete(route, prompt, card);
        r.usage.lane = lane;
        r.usage.fallback = lane == "local-fallback";
        RegistryReply {
            reply: r,
            provider: None,
            actual_model: None,
            attempts,
            provider_error,
        }
    }

    /// `now_ms` is injected so cooldown/caps are testable and the
    /// caller owns the clock (day boundary = UTC day of now_ms).
    pub fn complete(
        &mut self,
        route: Route,
        prompt: &str,
        context_card: &str,
        now_ms: u64,
    ) -> RegistryReply {
        if route != Route::Strong {
            self.simple_kept_local += 1;
            return self.local_reply(route, prompt, context_card, "local", Vec::new(), None);
        }
        match classify(prompt, context_card) {
            Sensitivity::Private => {
                self.private_kept_local += 1;
                self.local_reply(route, prompt, context_card, "local", Vec::new(), None)
            }
            Sensitivity::Unknown => {
                self.unknown_kept_local += 1;
                self.local_reply(route, prompt, context_card, "local", Vec::new(), None)
            }
            Sensitivity::Public => self.provider_lane(route, prompt, context_card, now_ms),
        }
    }

    fn provider_lane(
        &mut self,
        route: Route,
        prompt: &str,
        context_card: &str,
        now_ms: u64,
    ) -> RegistryReply {
        let safe_prompt = redact(prompt);
        let safe_card = minimal_context(context_card, self.context_cap);
        let mut attempts: Vec<Attempt> = Vec::new();
        let mut any_configured = false;
        // Snapshot entries so the driver call does not borrow self.
        let entries = self.entries.clone();
        for entry in &entries {
            if !entry.key_present {
                attempts.push(Attempt {
                    provider: entry.id,
                    outcome: "no_key",
                });
                continue;
            }
            any_configured = true;
            {
                let u = self.usage.get_mut(entry.id).expect("usage per entry");
                if now_ms < u.cooldown_until_ms {
                    u.skipped_cooldown += 1;
                    u.fallthroughs += 1;
                    attempts.push(Attempt {
                        provider: entry.id,
                        outcome: "cooldown",
                    });
                    continue;
                }
                let minute = now_ms / 60_000;
                if u.minute_window != minute {
                    u.minute_window = minute;
                    u.minute_count = 0;
                }
                let day = now_ms / 86_400_000;
                if u.day_window != day {
                    u.day_window = day;
                    u.day_count = 0;
                }
                let over_minute = entry
                    .per_minute_requests
                    .is_some_and(|cap| u.minute_count >= cap);
                let over_day = entry.daily_requests.is_some_and(|cap| u.day_count >= cap);
                if over_minute || over_day {
                    u.skipped_cap += 1;
                    u.fallthroughs += 1;
                    attempts.push(Attempt {
                        provider: entry.id,
                        outcome: "cap",
                    });
                    continue;
                }
                u.requests += 1;
                u.minute_count += 1;
                u.day_count += 1;
            }
            match self.driver.call(entry, &safe_prompt, &safe_card) {
                Ok(dr) => {
                    let est = (safe_prompt.len() + safe_card.len() + dr.text.len()).div_ceil(4);
                    let u = self.usage.get_mut(entry.id).expect("usage per entry");
                    u.successes += 1;
                    match (dr.prompt_tokens, dr.completion_tokens) {
                        (Some(p), Some(c)) => {
                            u.prompt_tokens_actual += p;
                            u.completion_tokens_actual += c;
                        }
                        _ => u.est_tokens += est as u64,
                    }
                    attempts.push(Attempt {
                        provider: entry.id,
                        outcome: "success",
                    });
                    let reply = ModelReply {
                        usage: Usage {
                            route: Some(route),
                            prompt_bytes: safe_prompt.len(),
                            context_bytes: safe_card.len(),
                            reply_bytes: dr.text.len(),
                            est_tokens: est,
                            cache_hit: false,
                            lane: "provider",
                            fallback: false,
                        },
                        text: dr.text,
                    };
                    return RegistryReply {
                        reply,
                        provider: Some(entry.id),
                        actual_model: Some(dr.actual_model),
                        attempts,
                        provider_error: None,
                    };
                }
                Err(err) => {
                    let outcome = match err {
                        DriverError::RateLimited { .. } => "rate_limited",
                        DriverError::Failed => "failed",
                        DriverError::Timeout => "timeout",
                    };
                    let u = self.usage.get_mut(entry.id).expect("usage per entry");
                    u.fallthroughs += 1;
                    match err {
                        DriverError::RateLimited { retry_after_ms } => {
                            u.rate_limited += 1;
                            u.cooldown_until_ms =
                                now_ms + retry_after_ms.unwrap_or(self.default_cooldown_ms);
                        }
                        DriverError::Failed => u.failures += 1,
                        DriverError::Timeout => u.timeouts += 1,
                    }
                    attempts.push(Attempt {
                        provider: entry.id,
                        outcome,
                    });
                }
            }
        }
        self.fallbacks_to_local += 1;
        let provider_error = if any_configured {
            Some("all_providers_unavailable")
        } else {
            Some("no_providers_configured")
        };
        self.local_reply(
            route,
            prompt,
            context_card,
            "local-fallback",
            attempts,
            provider_error,
        )
    }
}
