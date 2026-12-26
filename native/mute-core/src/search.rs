//! Arabic-first BM25 index (all languages, Arabic one locale among many;
//! LTR layout is a UI concern and untouched here).
//!
//! Why: history/episodic search in Mute today is Postgres
//! `to_tsvector('english', ...)` + `ts_rank_cd` (src/server/history.ts,
//! src/server/episodic-memory.ts, read on the local snapshot). The English
//! configuration stems/stopwords English and treats Arabic text as opaque
//! lexemes, so Arabic queries match only exact surface forms. The standing
//! decision recorded for Arabic history search is `simple` + letter
//! normalisation. This module is that normalisation plus a small BM25
//! ranker, usable in-process for note/episode-sized corpora and as the
//! reference implementation for what a Postgres `simple` configuration
//! would need to match. It does not replace Postgres search for the full
//! message history; see README for the wiring boundary.
//!
//! Normalisation (applied identically to documents and queries):
//! - strip tatweel (U+0640), harakat/tanwin/shadda (U+064B..U+0652),
//!   superscript alef (U+0670), and Latin combining marks (U+0300..U+036F)
//! - fold alef variants (إ أ آ ٱ) to ا, ة to ه, ى to ي, ؤ to و, ئ to ي
//! - Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) digits to ASCII
//! - Latin lowercase; precomposed Latin-1 accents folded to base letters
//!   (a small explicit table — std has no Unicode normalisation, and no
//!   crate is taken for it; scripts outside Arabic/Latin pass through
//!   lowercased only where std knows how)
//! No stemming, no stopword list, no synonyms: recall limits are stated,
//! not hidden. `المدرسة` and `مدرسة` are different tokens.

use std::collections::HashMap;

pub const MAX_DOCS: usize = 100_000;
pub const MAX_TOKENS_PER_DOC: usize = 4_096;
pub const MAX_QUERY_TERMS: usize = 32;
pub const MAX_TOKEN_CHARS: usize = 64;

fn fold_char(c: char, out: &mut String) {
    match c {
        // Stripped entirely.
        '\u{0640}' | '\u{064b}'..='\u{0652}' | '\u{0670}' | '\u{0300}'..='\u{036f}' => {}
        // Arabic letter folds.
        'إ' | 'أ' | 'آ' | 'ٱ' => out.push('ا'),
        'ة' => out.push('ه'),
        'ى' | 'ئ' => out.push('ي'),
        'ؤ' => out.push('و'),
        // Digits.
        '٠'..='٩' => out.push((b'0' + (c as u32 - 0x0660) as u8) as char),
        '۰'..='۹' => out.push((b'0' + (c as u32 - 0x06f0) as u8) as char),
        // Precomposed Latin-1 accents -> base letter.
        'à'..='å' | 'À'..='Å' => out.push('a'),
        'è'..='ë' | 'È'..='Ë' => out.push('e'),
        'ì'..='ï' | 'Ì'..='Ï' => out.push('i'),
        'ò'..='ö' | 'Ò'..='Ö' => out.push('o'),
        'ù'..='ü' | 'Ù'..='Ü' => out.push('u'),
        'ý' | 'ÿ' | 'Ý' => out.push('y'),
        'ñ' | 'Ñ' => out.push('n'),
        'ç' | 'Ç' => out.push('c'),
        _ => out.extend(c.to_lowercase()),
    }
}

/// Normalise and tokenise: tokens are maximal alphanumeric runs of the
/// folded text, truncated at MAX_TOKEN_CHARS, at most `limit` tokens.
pub fn tokenize(text: &str, limit: usize) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut folded = String::new();
    let flush = |current: &mut String, tokens: &mut Vec<String>| {
        if !current.is_empty() && tokens.len() < limit {
            tokens.push(std::mem::take(current));
        } else {
            current.clear();
        }
    };
    for c in text.chars() {
        folded.clear();
        fold_char(c, &mut folded);
        if folded.is_empty() {
            // Stripped mark: does not break the token (shadda sits inside
            // a word), so `مُحَمَّد` stays one token.
            continue;
        }
        for f in folded.chars() {
            if f.is_alphanumeric() {
                if current.chars().count() < MAX_TOKEN_CHARS {
                    current.push(f);
                }
            } else {
                flush(&mut current, &mut tokens);
                if tokens.len() >= limit {
                    return tokens;
                }
            }
        }
    }
    flush(&mut current, &mut tokens);
    tokens
}

#[derive(Debug, Clone, PartialEq)]
pub struct Hit {
    pub id: String,
    pub score: f64,
}

/// Inverted BM25 index over caller-supplied `(id, text)` documents.
/// Deterministic: equal scores order by id ascending, so results are
/// stable across runs and machines for the same corpus.
pub struct Index {
    ids: Vec<String>,
    doc_len: Vec<f64>,
    avg_len: f64,
    /// term -> Vec<(doc_index, term_frequency)>
    postings: HashMap<String, Vec<(u32, u32)>>,
    truncated_docs: usize,
}

impl Index {
    /// Build from documents. Duplicate ids: last wins is NOT applied —
    /// duplicates are kept as separate documents and both can hit; the
    /// caller owns id uniqueness. Documents beyond MAX_DOCS are ignored
    /// and counted in `truncated_docs` rather than silently dropped.
    pub fn build<'a, I>(docs: I) -> Index
    where
        I: IntoIterator<Item = (&'a str, &'a str)>,
    {
        let mut ids = Vec::new();
        let mut doc_len = Vec::new();
        let mut postings: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
        let mut truncated_docs = 0usize;
        let mut total_len = 0f64;
        for (id, text) in docs {
            if ids.len() >= MAX_DOCS {
                truncated_docs += 1;
                continue;
            }
            let doc_index = ids.len() as u32;
            let tokens = tokenize(text, MAX_TOKENS_PER_DOC);
            total_len += tokens.len() as f64;
            doc_len.push(tokens.len() as f64);
            ids.push(id.to_string());
            let mut counts: HashMap<&str, u32> = HashMap::new();
            for token in &tokens {
                *counts.entry(token.as_str()).or_insert(0) += 1;
            }
            for (term, tf) in counts {
                postings
                    .entry(term.to_string())
                    .or_default()
                    .push((doc_index, tf));
            }
        }
        let avg_len = if ids.is_empty() {
            0.0
        } else {
            total_len / ids.len() as f64
        };
        Index {
            ids,
            doc_len,
            avg_len,
            postings,
            truncated_docs,
        }
    }

    pub fn len(&self) -> usize {
        self.ids.len()
    }
    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }
    pub fn truncated_docs(&self) -> usize {
        self.truncated_docs
    }

    /// BM25 (k1=1.2, b=0.75), Robertson idf with +1 smoothing so a term
    /// in every document still scores positively but weakly. Query terms
    /// are deduplicated. Empty/unknown queries return no hits.
    pub fn search(&self, query: &str, top: usize) -> Vec<Hit> {
        if top == 0 || self.ids.is_empty() || self.avg_len == 0.0 {
            return Vec::new();
        }
        let mut terms = tokenize(query, MAX_QUERY_TERMS);
        terms.sort();
        terms.dedup();
        let n = self.ids.len() as f64;
        let (k1, b) = (1.2f64, 0.75f64);
        let mut scores: HashMap<u32, f64> = HashMap::new();
        for term in &terms {
            let Some(list) = self.postings.get(term) else {
                continue;
            };
            let df = list.len() as f64;
            let idf = ((n - df + 0.5) / (df + 0.5) + 1.0).ln();
            for &(doc, tf) in list {
                let tf = tf as f64;
                let norm = 1.0 - b + b * (self.doc_len[doc as usize] / self.avg_len);
                *scores.entry(doc).or_insert(0.0) += idf * (tf * (k1 + 1.0)) / (tf + k1 * norm);
            }
        }
        let mut hits: Vec<Hit> = scores
            .into_iter()
            .filter(|(_, score)| *score > 0.0)
            .map(|(doc, score)| Hit {
                id: self.ids[doc as usize].clone(),
                score,
            })
            .collect();
        hits.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.id.cmp(&b.id))
        });
        hits.truncate(top);
        hits
    }
}
