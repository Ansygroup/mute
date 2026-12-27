use mute_new::channel::{Engine, Incoming, Outcome};
use mute_new::index::{Doc, Index};
use mute_new::router::Route;

fn engine() -> Engine {
    // Calibration samples: score>0 cheap-is-enough, score<0 needs strong.
    let samples: Vec<(f64, bool)> = (-40..=40).map(|i| (i as f64 / 10.0, i > 0)).collect();
    Engine::new(Index::build(vec![Doc {
        source: "state.md".into(),
        lines: vec![
            "Mute browser and WhatsApp already exist.".into(),
            "Routing calibration was fixed.".into(),
        ],
    }]))
    .with_calibration(&samples)
}

#[test]
fn whatsapp_and_telegram_doors_answer_via_standin_model() {
    let mut e = engine();
    assert_eq!(e.model_name(), "stand-in");
    let wa = Incoming::whatsapp("1", "ansy", "what is Mute browser state");
    let r = e.submit(&wa, 1);
    assert_eq!(r.outcome, Outcome::Answered);
    assert!(r.p_cheap.is_some());
    assert!(r.usage.est_tokens > 0 && !r.usage.cache_hit);
    let out = r.outgoing(&wa).expect("answered must produce outgoing");
    assert_eq!(out.channel, "whatsapp");
    assert_eq!(out.to, "ansy");

    let tg = Incoming::telegram("2", "ansy", "compare and plan the routing design");
    let r2 = e.submit(&tg, 2);
    assert_eq!(r2.outcome, Outcome::Answered);
    assert_eq!(r2.route, Route::Strong);
    assert_eq!(r2.outgoing(&tg).unwrap().channel, "telegram");
}

#[test]
fn danger_never_reaches_model_and_duplicate_sends_nothing() {
    let mut e = engine();
    let msg = Incoming::whatsapp("9", "ansy", "ادفع وانشر");
    let r = e.submit(&msg, 1);
    assert_eq!(r.outcome, Outcome::ApprovalHold);
    assert_eq!(r.usage.est_tokens, 0, "model must not be called on danger");
    let dup = e.submit(&msg, 2);
    assert_eq!(dup.outcome, Outcome::Duplicate);
    assert!(dup.outgoing(&msg).is_none());
}

#[test]
fn cache_hit_reports_usage_without_model_cost() {
    let mut e = engine();
    let a = Incoming::whatsapp("1", "ansy", "what is Mute browser state");
    let b = Incoming::whatsapp("2", "ansy", "what is Mute browser state");
    assert!(!e.submit(&a, 1).cache_hit);
    let hit = e.submit(&b, 2);
    assert!(hit.cache_hit && hit.usage.cache_hit && hit.usage.est_tokens == 0);
}
