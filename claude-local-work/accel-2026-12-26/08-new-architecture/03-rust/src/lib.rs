//! mute-pack: batch memory retrieval + context packing for the new Mute.
//!
//! One batch boundary: a query plus many candidate chunks (memory notes,
//! file excerpts) go in; a ranked, de-duplicated selection that fits an
//! approximate token budget comes out. TS keeps the policy (what the
//! budget is, what may be read, approvals); this crate only does the
//! CPU-dense part: Arabic-normalized term hashing, integer scoring,
//! near-duplicate suppression, and greedy packing.
//!
//! Scoring is integer-only so results are bit-identical across
//! implementations (no float rounding drift):
//!   tf_sat = tf * 1000 / (tf + 2)          (saturating term frequency)
//!   idf    = (n_docs + 1) * 1000 / (df + 1)
//!   score  = sum over distinct query terms of tf_sat * idf / 1000
//! Token estimate per term: max(1, ceil(normalized_chars / 4)).
//! That is an approximation for budgeting, NOT a model tokenizer.
//!
//! The term hash is FNV-1a 64 over normalized UTF-8 bytes. It is a
//! counting/indexing hash only, never a security hash.

/// Fold one char for matching. Returns `None` for dropped marks
/// (diacritics, tatweel) which do not break a term.
fn fold(c: char) -> Option<char> {
    match c {
        // tatweel, harakat, superscript alef: dropped, term continues
        '\u{0640}' | '\u{064b}'..='\u{0652}' | '\u{0670}' => None,
        'آ' | 'أ' | 'إ' | 'ٱ' => Some('ا'),
        'ى' | 'ئ' => Some('ي'),
        'ة' => Some('ه'),
        'ؤ' => Some('و'),
        '٠'..='٩' => Some((b'0' + (c as u32 - 0x0660) as u8) as char),
        '۰'..='۹' => Some((b'0' + (c as u32 - 0x06f0) as u8) as char),
        // Fast path: Arabic block letters have no case; skip to_lowercase.
        '\u{0600}'..='\u{06ff}' => Some(c),
        _ => {
            // Single-char lowercase for the common case; multi-char
            // expansions (rare) take the first char, a declared limit.
            let mut it = c.to_lowercase();
            match (it.next(), it.next()) {
                (Some(one), None) => Some(one),
                (Some(first), Some(_)) => Some(first),
                _ => Some(c),
            }
        }
    }
}

const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

/// Hash of one normalized term, plus its normalized char count.
/// No string is allocated per term.
pub fn term_hash(text: &str) -> (u64, u32) {
    let mut h = FNV_OFFSET;
    let mut chars = 0u32;
    let mut buf = [0u8; 4];
    for c in text.chars() {
        if let Some(f) = fold(c) {
            chars += 1;
            for &b in f.encode_utf8(&mut buf).as_bytes() {
                h = (h ^ b as u64).wrapping_mul(FNV_PRIME);
            }
        }
    }
    (h, chars)
}

/// Visit every term in `text`: (hash, normalized char count).
/// Terms are maximal alphanumeric runs; dropped marks continue a term.
fn for_each_term(text: &str, mut visit: impl FnMut(u64, u32)) {
    let mut h = FNV_OFFSET;
    let mut chars = 0u32;
    let mut in_term = false;
    let mut buf = [0u8; 4];
    for c in text.chars() {
        // Fast path for ASCII and Arabic letters/digits; the Unicode
        // table lookup in is_alphanumeric dominates otherwise.
        let term_char = match c {
            'a'..='z' | 'A'..='Z' | '0'..='9' => true,
            '\u{0621}'..='\u{064a}'
            | '\u{0660}'..='\u{0669}'
            | '\u{066e}'..='\u{06d3}'
            | '\u{06f0}'..='\u{06f9}' => true,
            _ if (c as u32) < 0x0590 => false,
            _ => c.is_alphanumeric(),
        };
        if term_char {
            in_term = true;
            if let Some(f) = fold(c) {
                chars += 1;
                for &b in f.encode_utf8(&mut buf).as_bytes() {
                    h = (h ^ b as u64).wrapping_mul(FNV_PRIME);
                }
            }
        } else if fold(c).is_none() && in_term {
            // diacritic/tatweel inside a term: dropped, term continues
            continue;
        } else if in_term {
            visit(h, chars);
            h = FNV_OFFSET;
            chars = 0;
            in_term = false;
        }
    }
    if in_term {
        visit(h, chars);
    }
}

/// Approximate token cost of one term: max(1, ceil(chars / 4)).
pub fn term_tokens(chars: u32) -> u64 {
    ((chars as u64 + 3) / 4).max(1)
}

/// One candidate chunk, reduced to what packing needs. The full text
/// stays on the TS side; only hashes and counts cross into scoring.
#[derive(Debug, Clone)]
pub struct Doc {
    pub id: u32,
    /// Sorted distinct term hashes (for near-duplicate Jaccard).
    pub terms: Vec<u64>,
    /// Term frequency per distinct query term, aligned with the query.
    pub query_tf: Vec<u32>,
    /// Approximate token cost of the whole chunk.
    pub tokens: u64,
}

/// Reduce one chunk against the distinct query term hashes.
/// Only query-term frequencies are kept, not a full term map:
/// scoring never needs anything else.
pub fn index_doc(id: u32, text: &str, query: &[u64]) -> Doc {
    let mut all: Vec<u64> = Vec::with_capacity(text.len() / 8 + 1);
    let mut tokens = 0u64;
    for_each_term(text, |h, chars| {
        all.push(h);
        tokens += term_tokens(chars);
    });
    let mut query_tf = vec![0u32; query.len()];
    for &h in &all {
        for (i, &q) in query.iter().enumerate() {
            if h == q {
                query_tf[i] += 1;
                break;
            }
        }
    }
    all.sort_unstable();
    all.dedup();
    Doc { id, terms: all, query_tf, tokens }
}

/// Distinct normalized query term hashes, in first-seen order.
pub fn query_terms(query: &str) -> Vec<u64> {
    let mut out: Vec<u64> = Vec::new();
    for_each_term(query, |h, _| {
        if !out.contains(&h) {
            out.push(h);
        }
    });
    out
}

/// Integer score of one doc given per-query-term document frequency.
pub fn score(doc: &Doc, df: &[u32], n_docs: u32) -> u64 {
    let mut total = 0u64;
    for (i, &tf) in doc.query_tf.iter().enumerate() {
        if tf == 0 {
            continue;
        }
        let tf_sat = tf as u64 * 1000 / (tf as u64 + 2);
        let idf = (n_docs as u64 + 1) * 1000 / (df[i] as u64 + 1);
        total += tf_sat * idf / 1000;
    }
    total
}

/// Jaccard similarity of two sorted distinct-term sets >= 4/5,
/// compared in integers: inter * 5 >= union * 4.
pub fn near_duplicate(a: &[u64], b: &[u64]) -> bool {
    if a.is_empty() || b.is_empty() {
        return false;
    }
    let (mut i, mut j, mut inter) = (0usize, 0usize, 0u64);
    while i < a.len() && j < b.len() {
        match a[i].cmp(&b[j]) {
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
            std::cmp::Ordering::Equal => {
                inter += 1;
                i += 1;
                j += 1;
            }
        }
    }
    let union = (a.len() + b.len()) as u64 - inter;
    inter * 5 >= union * 4
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pick {
    pub id: u32,
    pub score: u64,
    pub tokens: u64,
}

/// Rank docs by score (desc, id asc on ties), then greedily pack:
/// skip zero-score docs, skip near-duplicates of an already picked
/// doc, skip docs that do not fit the remaining budget (a smaller
/// later doc may still fit). Deterministic for identical input.
pub fn pack(docs: &[Doc], df: &[u32], budget: u64) -> Vec<Pick> {
    let n = docs.len() as u32;
    let mut ranked: Vec<(u64, &Doc)> = docs
        .iter()
        .map(|d| (score(d, df, n), d))
        .filter(|(s, _)| *s > 0)
        .collect();
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.id.cmp(&b.1.id)));

    let mut picks: Vec<Pick> = Vec::new();
    let mut picked_terms: Vec<&[u64]> = Vec::new();
    let mut used = 0u64;
    for (s, doc) in ranked {
        if used + doc.tokens > budget {
            continue;
        }
        if picked_terms.iter().any(|t| near_duplicate(t, &doc.terms)) {
            continue;
        }
        used += doc.tokens;
        picked_terms.push(&doc.terms);
        picks.push(Pick { id: doc.id, score: s, tokens: doc.tokens });
    }
    picks
}

/// Whole batch: query + chunk texts + budget -> picks.
/// This is the boundary TS would call once per context assembly.
pub fn pack_texts(query: &str, chunks: &[&str], budget: u64) -> Vec<Pick> {
    let q = query_terms(query);
    let docs: Vec<Doc> = chunks
        .iter()
        .enumerate()
        .map(|(i, t)| index_doc(i as u32, t, &q))
        .collect();
    let mut df = vec![0u32; q.len()];
    for d in &docs {
        for (i, &tf) in d.query_tf.iter().enumerate() {
            if tf > 0 {
                df[i] += 1;
            }
        }
    }
    pack(&docs, &df, budget)
}

/// Stable checksum over picks, for cross-implementation comparison.
/// Counting hash only, not a security hash.
pub fn picks_checksum(picks: &[Pick]) -> u64 {
    let mut h = FNV_OFFSET;
    for p in picks {
        for v in [p.id as u64, p.score, p.tokens] {
            for b in v.to_le_bytes() {
                h = (h ^ b as u64).wrapping_mul(FNV_PRIME);
            }
        }
    }
    h
}
