// Stand-in verification: instant layer + provider registry wiring.
use mute_engine::channel::{Engine, Incoming, Outcome};
use mute_engine::index::Index;
use mute_engine::instant::{classify, InstantRoute};
use mute_engine::model::StandInModel;
use mute_engine::providers::{default_catalog, ProviderRegistry, Script, StandInDriver};
use mute_engine::router::Route;

fn registry(scripts: &[(&'static str, Script)], keys: bool) -> ProviderRegistry<StandInModel, StandInDriver> {
    let mut cat = default_catalog();
    for e in &mut cat { e.key_present = keys; }
    ProviderRegistry::new(StandInModel::default(), StandInDriver::new(scripts), cat).unwrap()
}

#[test]
fn instant_ack_and_layers() {
    assert_eq!(classify("ادفع"), InstantRoute::ApprovalHold);
    let mut eng = Engine::new(Index::build(vec![]));
    let r = eng.submit(&Incoming::whatsapp("1", "s", "صباح الخير"), 1);
    assert!(!r.ack.is_empty());
    assert_eq!(r.instant_route, "simple_local");
    let known = eng.submit(&Incoming::whatsapp("2", "s", "كم ملف تقرير"), 2);
    assert_eq!(known.instant_route, "known_no_model");
    assert_eq!(known.outcome, Outcome::Abstained); // no model called
}

#[test]
fn hard_public_provider_private_local_429_fallback() {
    let mut reg = registry(&[], true);
    let pub_r = reg.complete(Route::Strong, "public: design a plan", "", 1_000);
    assert_eq!(pub_r.provider, Some("cloudflare-workers-ai"));
    let mut reg2 = registry(&[], true);
    let priv_r = reg2.complete(Route::Strong, "my password is x, design a plan", "", 1_000);
    assert_eq!(priv_r.provider, None);
    assert_eq!(reg2.driver.calls_to("cloudflare-workers-ai"), 0);
    let mut reg3 = registry(&[
        ("cloudflare-workers-ai", Script::RateLimited),
        ("groq", Script::RateLimited),
        ("nvidia-nim", Script::RateLimited),
        ("openrouter-free", Script::RateLimited),
    ], true);
    let fb = reg3.complete(Route::Strong, "public: design a plan", "", 1_000);
    assert_eq!(fb.provider, None);
    assert_eq!(fb.reply.usage.lane, "local-fallback");
}
