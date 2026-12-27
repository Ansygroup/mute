use mute_new::model::StandInModel;
use mute_new::providers::{
    default_catalog, CatalogEntry, DataPolicy, ProviderRegistry, Script, StandInDriver,
};
use mute_new::router::Route;

const PUBLIC: &str = "قارن بين مزود groq و cloudflare شرح عام";
const NOW: u64 = 1_700_000_000_000;

fn entry(id: &'static str, priority: u8) -> CatalogEntry {
    CatalogEntry {
        id,
        display: id,
        model: "configured-model",
        priority,
        policy: DataPolicy::NoPrivate,
        key_slot: "SLOT",
        key_present: true,
        daily_requests: None,
        per_minute_requests: None,
        daily_units_note: None,
        limits_note: "test",
    }
}

fn registry(scripts: &[(&'static str, Script)]) -> ProviderRegistry<StandInModel, StandInDriver> {
    ProviderRegistry::new(
        StandInModel::default(),
        StandInDriver::new(scripts),
        vec![entry("a", 1), entry("b", 2)],
    )
    .unwrap()
}

#[test]
fn success_uses_priority_and_names_actual_model() {
    let mut r = registry(&[]);
    let out = r.complete(Route::Strong, PUBLIC, "", NOW);
    assert_eq!(out.provider, Some("a"));
    assert_eq!(out.actual_model.as_deref(), Some("configured-model"));
    assert_eq!(out.reply.usage.lane, "provider");
    assert_eq!(r.driver.calls_to("a"), 1);
    assert_eq!(r.driver.calls_to("b"), 0);
}

#[test]
fn rate_limit_falls_through_and_cooldown_blocks_rehit() {
    let mut r = registry(&[("a", Script::RateLimited)]);
    let out = r.complete(Route::Strong, PUBLIC, "", NOW);
    assert_eq!(out.provider, Some("b"));
    assert_eq!(out.attempts[0].outcome, "rate_limited");
    // Inside the 60s cooldown, "a" must not be hit again.
    let out2 = r.complete(Route::Strong, PUBLIC, "", NOW + 1_000);
    assert_eq!(out2.provider, Some("b"));
    assert_eq!(out2.attempts[0].outcome, "cooldown");
    assert_eq!(r.driver.calls_to("a"), 1);
    assert_eq!(r.usage("a").unwrap().skipped_cooldown, 1);
    // After cooldown expiry it is tried again.
    let _ = r.complete(Route::Strong, PUBLIC, "", NOW + 61_000);
    assert_eq!(r.driver.calls_to("a"), 2);
}

#[test]
fn all_rate_limited_falls_back_to_local() {
    let mut r = registry(&[("a", Script::RateLimited), ("b", Script::RateLimited)]);
    let out = r.complete(Route::Strong, PUBLIC, "", NOW);
    assert_eq!(out.provider, None);
    assert_eq!(out.reply.usage.lane, "local-fallback");
    assert_eq!(out.provider_error, Some("all_providers_unavailable"));
    assert_eq!(r.fallbacks_to_local, 1);
}

#[test]
fn private_and_unknown_and_simple_never_reach_provider() {
    let mut r = registry(&[]);
    let private = r.complete(
        Route::Strong,
        "قارن بين مزود groq شرح عام، مفتاح حسابي sk-synthetic",
        "بريدي test@example.com",
        NOW,
    );
    assert_eq!(private.provider, None);
    let unknown = r.complete(Route::Strong, "وش رايك في ذا الشي", "", NOW);
    assert_eq!(unknown.provider, None);
    let simple = r.complete(Route::Cheap, PUBLIC, "", NOW);
    assert_eq!(simple.provider, None);
    assert!(r.driver.payloads.is_empty(), "leakage must be zero");
    assert_eq!(r.private_kept_local, 1);
    assert_eq!(r.unknown_kept_local, 1);
    assert_eq!(r.simple_kept_local, 1);
}

#[test]
fn counters_are_exact() {
    let mut r = registry(&[("a", Script::SuccessThenRateLimit(1))]);
    let _ = r.complete(Route::Strong, PUBLIC, "", NOW); // a ok
    let _ = r.complete(Route::Strong, PUBLIC, "", NOW); // a 429 -> b ok
    let _ = r.complete(Route::Strong, PUBLIC, "", NOW); // a cooldown -> b ok
    let a = r.usage("a").unwrap();
    assert_eq!((a.requests, a.successes, a.rate_limited), (2, 1, 1));
    assert_eq!((a.skipped_cooldown, a.fallthroughs), (1, 2));
    assert!(a.est_tokens > 0 && a.prompt_tokens_actual == 0);
    let b = r.usage("b").unwrap();
    assert_eq!((b.requests, b.successes, b.fallthroughs), (2, 2, 0));
}

#[test]
fn duplicate_provider_refused_one_key_only() {
    let mut r = registry(&[]);
    assert_eq!(
        r.register(entry("a", 9)).unwrap_err(),
        "duplicate_provider_one_key_only"
    );
}

#[test]
fn configured_cap_skips_without_hitting_provider() {
    let mut e = entry("a", 1);
    e.per_minute_requests = Some(1);
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        StandInDriver::new(&[]),
        vec![e, entry("b", 2)],
    )
    .unwrap();
    let _ = r.complete(Route::Strong, PUBLIC, "", NOW);
    let out = r.complete(Route::Strong, PUBLIC, "", NOW + 1_000);
    assert_eq!(out.provider, Some("b"));
    assert_eq!(out.attempts[0].outcome, "cap");
    assert_eq!(r.driver.calls_to("a"), 1);
}

#[test]
fn no_keys_is_clear_error_and_local_answers() {
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        StandInDriver::new(&[]),
        default_catalog(),
    )
    .unwrap();
    let out = r.complete(Route::Strong, PUBLIC, "", NOW);
    assert_eq!(out.provider, None);
    assert_eq!(out.provider_error, Some("no_providers_configured"));
    assert_eq!(out.attempts.len(), 4);
    assert!(out.attempts.iter().all(|a| a.outcome == "no_key"));
}

#[test]
fn default_catalog_shape() {
    let cat = default_catalog();
    let ids: Vec<&str> = cat.iter().map(|e| e.id).collect();
    assert_eq!(
        ids,
        [
            "cloudflare-workers-ai",
            "groq",
            "nvidia-nim",
            "openrouter-free"
        ]
    );
    assert!(cat.iter().all(|e| !e.key_present));
    assert!(cat
        .iter()
        .all(|e| e.limits_note.contains("configured") || e.limits_note.contains("unmeasured")));
}
