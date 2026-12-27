//! Synthetic-data tests only; no text from any repository or user data.

use mute_context::{count_terms, normalize_token, term_hash, TermCounts};
use std::collections::HashMap;

#[test]
fn arabic_variants_fold_to_one_term() {
    // Alef variants, ta marbuta, alef maksura, hamza carriers.
    let c = count_terms("أحمد احمد إحمد آحمد مدرسة مدرسه على علي سؤال سوال");
    assert_eq!(c.total, 10);
    assert_eq!(c.distinct(), 4);
    assert_eq!(c.terms[&term_hash("احمد")], 4);
    assert_eq!(c.terms[&term_hash("مدرسه")], 2);
    assert_eq!(c.terms[&term_hash("علي")], 2);
    assert_eq!(c.terms[&term_hash("سوال")], 2);
}

#[test]
fn diacritics_and_tatweel_do_not_split_or_change_terms() {
    let plain = count_terms("مدرسة كتاب سلام");
    let decorated = count_terms("مَدْرَسَةٌ كِتَــاب سَلَام");
    assert_eq!(plain, decorated);
}

#[test]
fn arabic_indic_digits_fold_to_ascii() {
    let c = count_terms("عام ٢٠٢٦ و ۲۰۲۶ و 2026");
    assert_eq!(c.terms[&term_hash("2026")], 3);
}

#[test]
fn latin_case_and_separators() {
    let c = count_terms("Mute, MUTE! mute-context  context42 42context");
    assert_eq!(c.total, 6);
    assert_eq!(c.terms[&term_hash("mute")], 3);
    assert_eq!(c.terms[&term_hash("context")], 1);
    assert_eq!(c.terms[&term_hash("context42")], 1);
    assert_eq!(c.terms[&term_hash("42context")], 1);
}

#[test]
fn empty_and_separator_only_input() {
    for s in ["", "   ", "— … ، ؟ !", "\n\t"] {
        let c = count_terms(s);
        assert_eq!(c.total, 0, "{s:?}");
        assert_eq!(c.distinct(), 0, "{s:?}");
        assert_eq!(c.checksum(), 0, "{s:?}");
    }
}

#[test]
fn normalize_token_matches_documented_table() {
    assert_eq!(normalize_token("أَلمَدْرَسَةُ"), "المدرسه");
    assert_eq!(normalize_token("MuTe"), "mute");
    assert_eq!(normalize_token("٢٠٢٦"), "2026");
}

#[test]
fn batch_merge_equals_whole_text() {
    let docs = ["ذاكرة أنسي سريعة", "ذاكرة خفيفة سريعة", "Mute memory fast"];
    let mut merged = TermCounts::new();
    for d in docs {
        merged.merge(&count_terms(d));
    }
    let whole = count_terms(&docs.join(" "));
    assert_eq!(merged, whole);
    assert_eq!(merged.checksum(), whole.checksum());
}

#[test]
fn add_text_reuses_accumulator() {
    let mut c = TermCounts::new();
    c.add_text("سلام سلام");
    c.add_text("سلام");
    assert_eq!(c.total, 3);
    assert_eq!(c.distinct(), 1);
}

/// Cross-check the allocation-free counter against a naive reference that
/// materializes normalized token strings, on deterministic synthetic text.
#[test]
fn matches_naive_reference_on_synthetic_text() {
    let vocab = [
        "أحمد", "مدرسة", "ذَاكِرَة", "على", "سؤال", "Mute", "context", "٢٠٢٦",
        "سرعة", "خفيف", "index42", "سلام",
    ];
    // Deterministic LCG, fixed seed: same text on every run.
    let mut state: u64 = 0x5eed_2026_1226;
    let mut next = move || {
        state = state
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (state >> 33) as usize
    };
    let separators = [" ", "، ", ". ", "\n", " — ", " / "];
    let mut text = String::new();
    for _ in 0..5_000 {
        text.push_str(vocab[next() % vocab.len()]);
        text.push_str(separators[next() % separators.len()]);
    }

    let fast = count_terms(&text);

    let mut naive: HashMap<String, u64> = HashMap::new();
    let mut total = 0u64;
    for raw in text.split(|c: char| !c.is_alphanumeric() && !('\u{064b}'..='\u{0652}').contains(&c))
    {
        if raw.is_empty() {
            continue;
        }
        *naive.entry(normalize_token(raw)).or_insert(0) += 1;
        total += 1;
    }
    assert_eq!(fast.total, total);
    assert_eq!(fast.distinct(), naive.len());
    for (term, n) in &naive {
        assert_eq!(fast.terms[&term_hash(term)], *n, "term {term}");
    }
}
