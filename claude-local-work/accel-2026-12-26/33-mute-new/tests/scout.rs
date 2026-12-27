use mute_new::scout::*;
#[test]
fn map_centrality_and_budget() {
    let items = vec![
        MapItem {
            id: "hub".into(),
            text: "core".into(),
            refs: vec![],
        },
        MapItem {
            id: "a".into(),
            text: "x".repeat(500),
            refs: vec!["hub".into()],
        },
        MapItem {
            id: "b".into(),
            text: "y".into(),
            refs: vec!["hub".into()],
        },
        MapItem {
            id: "lonely".into(),
            text: "z".into(),
            refs: vec![],
        },
    ];
    let m = ContextMap::build(items);
    let ranked = m.ranked(&["a"]);
    let pos = |id: &str| ranked.iter().position(|(x, _)| x == id).unwrap();
    assert!(
        pos("hub") < pos("lonely"),
        "central hub must outrank lonely: {ranked:?}"
    );
    assert!(m.pack(&["a"], 200).len() <= 200);
}
#[test]
fn calibration_monotonic_and_thresholds() {
    let samples: Vec<(f64, bool)> = (-20..=20).map(|i| (i as f64 / 4.0, i > 2)).collect();
    let cal = Calibrator::fit(&samples);
    assert!(cal.probability(3.0) > cal.probability(0.0));
    assert!(cal.probability(0.0) > cal.probability(-3.0));
    assert_eq!(
        calibrated_route(&cal, 5.0, 0.8, 0.3).0,
        CalibratedRoute::Cheap
    );
    // Confident not-cheap (low p) is Strong, never Abstain: the old
    // inverted tail abstained on 67.6% of real-line tasks.
    assert_eq!(
        calibrated_route(&cal, -5.0, 0.8, 0.3).0,
        CalibratedRoute::Strong
    );
    // Threshold selection respects the abstention budget.
    let t = Thresholds::select(&cal, &samples, 0.05);
    let abstains = samples
        .iter()
        .filter(|(s, _)| t.route(cal.probability(*s)) == CalibratedRoute::Abstain)
        .count();
    assert!(abstains as f64 / samples.len() as f64 <= 0.05 + 1e-9);
    assert!(cal.brier(&samples) < 0.25);
    assert!(cal.ece(&samples) <= 1.0);
}
#[test]
fn namespace_isolation() {
    let mut mem = NamespaceMemory::default();
    let ns = NamespaceMemory::resolve(
        "memories/{user}/{project}",
        &[("user", "ansy"), ("project", "mute")],
    )
    .unwrap();
    assert_eq!(ns, "memories/ansy/mute");
    assert!(NamespaceMemory::resolve("memories/{user}", &[]).is_none());
    mem.put(
        &ns,
        NsClaim {
            text: "likes lime".into(),
            source: "chat".into(),
            confidence: 0.9,
        },
    );
    mem.put(
        "memories/other/mute",
        NsClaim {
            text: "likes lime".into(),
            source: "x".into(),
            confidence: 0.9,
        },
    );
    assert_eq!(mem.search(&ns, "lime", 0.5).len(), 1);
    assert_eq!(mem.search("memories/nobody/mute", "lime", 0.0).len(), 0);
}
#[test]
fn progressive_discovery_saves_context() {
    let mut reg = ToolRegistry::default();
    for i in 0..20 {
        reg.register(ToolSpec {
            name: format!("tool{i}"),
            summary: "does a thing".into(),
            schema: "{\"type\":\"object\",\"properties\":{}}".repeat(10),
            behavior: Behavior::ReadOnly,
        });
    }
    let described = reg.describe();
    let one = reg.inspect("tool3").unwrap();
    assert!(described.len() + one.len() < reg.all_schemas_bytes() / 4);
    assert!(reg.inspect("missing").is_none());
}
#[test]
fn packer_splits_never_truncates() {
    let items = vec![
        PackItem {
            id: "big".into(),
            text: "كلمة ".repeat(2000),
        },
        PackItem {
            id: "small".into(),
            text: "hi".into(),
        },
    ];
    let packs = pack_split(&items, 1024);
    assert!(packs.len() > 1);
    assert!(packs.iter().all(|p| p.bytes <= 1024 && p.est_tokens > 0));
    let joined: String = packs.iter().map(|p| p.text.as_str()).collect();
    assert_eq!(joined.matches("كلمة").count(), 2000);
    assert!(pack_ids(&joined).contains("small"));
}
