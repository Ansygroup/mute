use mute_pack::{near_duplicate, pack_texts, query_terms, term_hash, term_tokens};

#[test]
fn arabic_spelling_variants_match() {
    // أحمد/احمد/إحمد, مدرسة/مدرسه, على/علي fold to one term each.
    assert_eq!(term_hash("أحمد"), term_hash("احمد"));
    assert_eq!(term_hash("إحمد"), term_hash("احمد"));
    assert_eq!(term_hash("مدرسة"), term_hash("مدرسه"));
    assert_eq!(term_hash("على"), term_hash("علي"));
    assert_eq!(term_hash("١٢٣"), term_hash("123"));
    assert_eq!(term_hash("Mute"), term_hash("mute"));
}

#[test]
fn diacritics_do_not_break_terms() {
    let picks = pack_texts("مدرسة", &["مَدْرَسَةٌ كبيرة", "بيت صغير"], 100);
    assert_eq!(picks.len(), 1);
    assert_eq!(picks[0].id, 0);
}

#[test]
fn token_estimate_is_declared_approximation() {
    assert_eq!(term_tokens(1), 1);
    assert_eq!(term_tokens(4), 1);
    assert_eq!(term_tokens(5), 2);
    assert_eq!(term_tokens(9), 3);
}

#[test]
fn ranking_prefers_relevant_and_breaks_ties_by_id() {
    let chunks = [
        "قطة تنام على السجادة",          // no query term
        "ذاكرة ذاكرة سياق ملف بحث خطة أداة سرعة", // both terms, tf 2+1, wider set
        "ذاكرة سياق",                    // both terms, tf 1+1
        "ذاكرة سياق",                    // identical: near-dup of previous
    ];
    let picks = pack_texts("ذاكرة سياق", &chunks, 1000);
    assert_eq!(picks.iter().map(|p| p.id).collect::<Vec<_>>(), vec![1, 2]);
    assert!(picks[0].score > picks[1].score);
}

#[test]
fn budget_skips_oversize_and_still_packs_smaller() {
    let big = "ذاكرة ".repeat(50);
    let chunks = [big.as_str(), "ذاكرة", "سياق ذاكرة"];
    let picks = pack_texts("ذاكرة سياق", &chunks, 4);
    let total: u64 = picks.iter().map(|p| p.tokens).sum();
    assert!(total <= 4);
    assert!(picks.iter().all(|p| p.id != 0), "oversize chunk must be skipped");
    assert!(!picks.is_empty());
}

#[test]
fn near_duplicate_threshold_is_integer_jaccard() {
    let a: Vec<u64> = (0..10).collect();
    let b: Vec<u64> = (0..9).collect(); // 9/10 >= 4/5
    let c: Vec<u64> = (5..15).collect(); // 5/15 < 4/5
    assert!(near_duplicate(&a, &b));
    assert!(!near_duplicate(&a, &c));
    assert!(!near_duplicate(&[], &a));
}

#[test]
fn zero_score_and_empty_inputs_pick_nothing() {
    assert!(pack_texts("ذاكرة", &["بيت", "شجرة"], 100).is_empty());
    assert!(pack_texts("", &["ذاكرة"], 100).is_empty());
    assert!(pack_texts("ذاكرة", &[], 100).is_empty());
    assert!(pack_texts("ذاكرة", &["ذاكرة"], 0).is_empty());
}

#[test]
fn query_terms_are_distinct() {
    assert_eq!(query_terms("ذاكرة ذاكرة سياق ذاكرة").len(), 2);
}

#[test]
fn deterministic_on_synthetic_corpus() {
    // Deterministic pseudo-random corpus (fixed seed, invented words):
    // packing twice gives identical picks, budget always respected.
    let vocab = ["ذاكرة", "سياق", "ملف", "بحث", "نموذج", "سرعة", "أداة", "خطة"];
    let mut state = 0x2026_1226u64;
    let mut next = move || {
        state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
        (state >> 33) as usize
    };
    let chunks: Vec<String> = (0..500)
        .map(|_| {
            (0..40)
                .map(|_| vocab[next() % vocab.len()])
                .collect::<Vec<_>>()
                .join(" ")
        })
        .collect();
    let refs: Vec<&str> = chunks.iter().map(String::as_str).collect();
    let a = pack_texts("ذاكرة سياق سرعة", &refs, 300);
    let b = pack_texts("ذاكرة سياق سرعة", &refs, 300);
    assert_eq!(a, b);
    assert!(a.iter().map(|p| p.tokens).sum::<u64>() <= 300);
    assert!(!a.is_empty());
}
