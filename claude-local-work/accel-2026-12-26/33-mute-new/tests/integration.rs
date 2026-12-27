use mute_new::cache::{fingerprint, Cache};
use mute_new::channel::{Engine, Incoming, Outcome};
use mute_new::evolve::{judge, EvolutionLog, Metrics, Proposal, Verdict};
use mute_new::index::{Claim, Doc, Index, Memory};
use mute_new::router::{route, Route};
use mute_new::swarm::{Swarm, TaskState};

fn msg(id: &str, text: &str) -> Incoming {
    Incoming {
        channel: "whatsapp",
        sender: "ansy".into(),
        message_id: id.into(),
        text: text.into(),
    }
}
fn engine() -> Engine {
    Engine::new(Index::build(vec![Doc {
        source: "p/state.md".into(),
        lines: vec![
            "mute engine cache index swarm".into(),
            "telegram whatsapp door".into(),
        ],
    }]))
}

#[test]
fn danger_is_held_never_executed() {
    let mut e = engine();
    let r = e.submit(&msg("1", "ادفع وانشر الحين"), 100);
    assert_eq!(r.outcome, Outcome::ApprovalHold);
    assert_eq!(route("please pay and publish").route, Route::ApprovalHold);
}

#[test]
fn duplicate_message_is_deduped() {
    let mut e = engine();
    e.submit(&msg("1", "what is mute engine"), 100);
    assert_eq!(
        e.submit(&msg("1", "what is mute engine"), 101).outcome,
        Outcome::Duplicate
    );
}

#[test]
fn repeat_question_hits_cache() {
    let mut e = engine();
    let a = e.submit(&msg("1", "what is mute engine cache"), 100);
    let b = e.submit(&msg("2", "what is mute engine cache"), 101);
    assert!(!a.cache_hit && b.cache_hit && a.text == b.text);
}

#[test]
fn unknown_short_abstains() {
    assert_eq!(route("؟؟").route, Route::Abstain);
    assert_eq!(route("").route, Route::Abstain);
}

#[test]
fn arabic_normalization_matches() {
    let idx = Index::build(vec![Doc {
        source: "a.md".into(),
        lines: vec!["المحرك الجديد سريع".into()],
    }]);
    assert_eq!(idx.query("المحرّك", 5).len(), 1);
}

#[test]
fn context_card_is_capped_with_provenance() {
    let idx = Index::build(vec![Doc {
        source: "big.md".into(),
        lines: (0..500).map(|i| format!("mute line {}", i)).collect(),
    }]);
    let card = idx.context_card("mute", 4096);
    assert!(card.len() <= 4096 && card.starts_with("big.md:"));
}

#[test]
fn cache_stale_fingerprint_and_ttl_are_misses() {
    let mut c = Cache::new(1024);
    c.put("k".into(), "v".into(), fingerprint(b"a"), 100, 10);
    assert_eq!(c.get("k", fingerprint(b"b"), 101), None);
    c.put("k".into(), "v".into(), fingerprint(b"a"), 100, 10);
    assert_eq!(c.get("k", fingerprint(b"a"), 1000), None);
}

#[test]
fn cache_byte_ceiling_holds() {
    let mut c = Cache::new(100);
    for i in 0..50 {
        c.put(format!("k{}", i), "x".repeat(30), 1, 100, 3600);
    }
    assert!(c.bytes <= 100);
}

#[test]
fn memory_acl_and_confidence() {
    let mut m = Memory::default();
    m.append(Claim {
        text: "mute engine private note".into(),
        source: "chat".into(),
        confidence: 0.9,
        scope: "private",
    });
    m.append(Claim {
        text: "mute engine public fact".into(),
        source: "doc".into(),
        confidence: 0.9,
        scope: "public",
    });
    assert_eq!(m.recall("mute engine", "public", 0.5).len(), 1);
    assert_eq!(m.recall("mute engine", "private", 0.5).len(), 2);
    assert_eq!(m.recall("mute engine", "private", 0.95).len(), 0);
}

#[test]
fn swarm_dependencies_and_failure_block() {
    let mut s = Swarm::new(1000);
    let a = s.add(vec![], 10);
    let b = s.add(vec![a], 10);
    let c = s.add(vec![b], 10);
    s.run(4, &[a]);
    assert_eq!(s.tasks[a].state, TaskState::Failed);
    assert_eq!(s.tasks[b].state, TaskState::Blocked);
    assert_eq!(s.tasks[c].state, TaskState::Blocked);
    assert_eq!(s.done_count(), 0);
}

#[test]
fn swarm_budget_never_overspends_and_cancel_works() {
    let mut s = Swarm::new(25);
    for _ in 0..5 {
        s.add(vec![], 10);
    }
    s.run(5, &[]);
    assert!(s.spent <= 25 && s.done_count() == 2);
    let mut s2 = Swarm::new(100);
    s2.add(vec![], 1);
    s2.cancel();
    assert_eq!(s2.tasks[0].state, TaskState::Cancelled);
}

#[test]
fn evolution_gate_accepts_only_real_gains() {
    let base = Metrics {
        success: 550,
        total: 550,
        cost_proxy: 1000,
        median_us: 100,
        size_bytes: 1000,
    };
    let good = Proposal {
        name: "cache".into(),
        before: base.clone(),
        after: Metrics {
            cost_proxy: 100,
            median_us: 50,
            ..base.clone()
        },
    };
    assert_eq!(judge(&good), Verdict::Accepted);
    let quality_drop = Proposal {
        name: "x".into(),
        before: base.clone(),
        after: Metrics {
            success: 549,
            cost_proxy: 10,
            ..base.clone()
        },
    };
    assert!(matches!(judge(&quality_drop), Verdict::Rejected(_)));
    let bloat = Proposal {
        name: "y".into(),
        before: base.clone(),
        after: Metrics {
            cost_proxy: 10,
            size_bytes: 2_000_000,
            ..base.clone()
        },
    };
    assert!(matches!(judge(&bloat), Verdict::Rejected(_)));
    let mut log = EvolutionLog::default();
    log.apply(&good);
    assert_eq!(log.rollback().as_deref(), Some("cache"));
    assert!(log.active().is_empty());
}
