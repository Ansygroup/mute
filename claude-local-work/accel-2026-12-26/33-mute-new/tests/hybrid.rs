use mute_new::hybrid::{
    classify, minimal_context, redact, HybridModel, Sensitivity, StandInMode, StandInProvider,
};
use mute_new::model::{Model, StandInModel};
use mute_new::router::Route;

fn hybrid(mode: StandInMode) -> HybridModel<StandInModel, StandInProvider> {
    HybridModel::new(StandInModel::default(), StandInProvider::new(mode))
}

#[test]
fn private_and_unknown_stay_local_even_when_strong() {
    let mut h = hybrid(StandInMode::Success);
    let r = h.complete(Route::Strong, "قارن ملفاتي ورقمي 01012345678", "");
    assert_eq!(r.usage.lane, "local");
    let r = h.complete(Route::Strong, "خطط لشيء غامض تماما بلا سياق", "");
    assert_eq!(r.usage.lane, "local");
    assert_eq!(h.provider.calls, 0);
    assert_eq!(h.stats.private_kept_local, 1);
    assert_eq!(h.stats.unknown_kept_local, 1);
}

#[test]
fn simple_public_stays_local() {
    let mut h = hybrid(StandInMode::Success);
    let r = h.complete(Route::Cheap, "ما الفرق العام بين Rust و Python", "");
    assert_eq!(r.usage.lane, "local");
    assert_eq!(h.provider.calls, 0);
}

#[test]
fn strong_public_uses_provider_with_redacted_minimal_context() {
    let mut h = hybrid(StandInMode::Success);
    let card_owned =
        "Groq سريع ومجاني بحدود يومية\nCloudflare بديل قوي بحدود يومية\nkey=abc123xyz\n".repeat(30);
    let card = card_owned.as_str();
    let r = h.complete(
        Route::Strong,
        "قارن بين مزود Groq و Cloudflare شرح عام",
        card,
    );
    assert_eq!(r.usage.lane, "provider");
    assert_eq!(h.provider.calls, 1);
    let (prompt, sent) = &h.provider.payloads[0];
    for forbidden in ["abc123xyz"] {
        assert!(!prompt.contains(forbidden), "leak in prompt: {forbidden}");
        assert!(!sent.contains(forbidden), "leak in context: {forbidden}");
    }
    assert!(sent.len() < card.len());
    assert!(sent.len() <= 1024);
}

#[test]
fn private_context_keeps_public_prompt_local() {
    let mut h = hybrid(StandInMode::Success);
    let r = h.complete(
        Route::Strong,
        "قارن بين مزود Groq و Cloudflare شرح عام",
        "ملفاتي في /home/user/project و Mute داخلي",
    );
    assert_eq!(r.usage.lane, "local");
    assert_eq!(h.provider.calls, 0);
}

#[test]
fn rate_limit_and_failure_fall_back_to_local() {
    for mode in [StandInMode::RateLimited, StandInMode::Failed] {
        let mut h = hybrid(mode);
        let r = h.complete(Route::Strong, "قارن بين مزود Groq و Gemini شرح عام", "");
        assert_eq!(r.usage.lane, "local-fallback");
        assert!(r.usage.fallback);
        assert!(!r.text.is_empty());
        assert_eq!(h.stats.fallbacks, 1);
    }
    let mut h = hybrid(StandInMode::RateLimited);
    h.complete(Route::Strong, "قارن بين مزود Groq و Gemini شرح عام", "");
    assert_eq!(h.stats.fallbacks_429, 1);
}

#[test]
fn approval_and_abstain_never_reach_provider() {
    let mut h = hybrid(StandInMode::Success);
    for route in [Route::ApprovalHold, Route::Abstain, Route::Local] {
        h.complete(route, "قارن بين مزود Groq و Gemini شرح عام", "");
    }
    assert_eq!(h.provider.calls, 0);
}

#[test]
fn classify_and_redact_units() {
    assert_eq!(
        classify("قارن بين Rust و Python شرح عام", ""),
        Sensitivity::Public
    );
    assert_eq!(classify("خطط ليومي", ""), Sensitivity::Unknown);
    assert_eq!(classify("ايش كلمة المرور", ""), Sensitivity::Private);
    let r = redact("mail a@b.com phone 01012345678 token=xyz /home/u/f sk-abc");
    for f in ["a@b.com", "01012345678", "xyz", "/home/u/f", "sk-abc"] {
        assert!(!r.contains(f), "redact leaked {f}: {r}");
    }
    let m = minimal_context(&"سطر عام عن Rust\n".repeat(200), 256);
    assert!(m.len() <= 256);
}
