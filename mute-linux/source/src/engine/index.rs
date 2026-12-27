//! Reference index: workers get a small context card of pointers
//! (source + line + snippet), never the whole corpus.

use crate::engine::router::normalize;
use std::collections::HashMap;

#[derive(Clone, Debug)]
pub struct Doc {
    pub source: String,
    pub lines: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct Hit {
    pub source: String,
    pub line: usize, // 1-based
    pub snippet: String,
}

pub struct Index {
    docs: Vec<Doc>,
    postings: HashMap<String, Vec<(usize, usize)>>, // token -> (doc, line)
    pub corpus_bytes: usize,
}

fn tokens(s: &str) -> Vec<String> {
    normalize(s)
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| t.chars().count() >= 2)
        .map(|t| t.to_string())
        .collect()
}

impl Index {
    pub fn build(docs: Vec<Doc>) -> Self {
        let mut postings: HashMap<String, Vec<(usize, usize)>> = HashMap::new();
        let mut corpus_bytes = 0usize;
        for (di, doc) in docs.iter().enumerate() {
            for (li, line) in doc.lines.iter().enumerate() {
                corpus_bytes += line.len();
                for tok in tokens(line) {
                    postings.entry(tok).or_default().push((di, li));
                }
            }
        }
        Self {
            docs,
            postings,
            corpus_bytes,
        }
    }

    pub fn query(&self, q: &str, max_hits: usize) -> Vec<Hit> {
        let mut score: HashMap<(usize, usize), usize> = HashMap::new();
        for tok in tokens(q) {
            if let Some(list) = self.postings.get(&tok) {
                for &pos in list {
                    *score.entry(pos).or_insert(0) += 1;
                }
            }
        }
        let mut ranked: Vec<((usize, usize), usize)> = score.into_iter().collect();
        ranked.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        ranked
            .into_iter()
            .take(max_hits)
            .map(|((di, li), _)| Hit {
                source: self.docs[di].source.clone(),
                line: li + 1,
                // Short snippet: small local models pay prompt-processing
                // time per context byte, so cards carry pointers + a
                // brief excerpt, not whole lines.
                snippet: self.docs[di].lines[li].chars().take(80).collect(),
            })
            .collect()
    }

    /// Context card capped at `byte_cap`: pointers only, with provenance.
    pub fn context_card(&self, q: &str, byte_cap: usize) -> String {
        let mut card = String::new();
        for hit in self.query(q, 24) {
            let row = format!("{}:{} {}\n", hit.source, hit.line, hit.snippet);
            if card.len() + row.len() > byte_cap {
                break;
            }
            card.push_str(&row);
        }
        card
    }
}

/// Sourced memory: every claim carries source, confidence and scope (ACL).
/// Private-scope claims are never returned to a public-scope reader.
#[derive(Clone, Debug)]
pub struct Claim {
    pub text: String,
    pub source: String,
    pub confidence: f64,
    pub scope: &'static str, // "private" | "public"
}

#[derive(Default)]
pub struct Memory {
    claims: Vec<Claim>, // append-only log; indexes are derived
}

impl Memory {
    pub fn append(&mut self, claim: Claim) {
        self.claims.push(claim);
    }
    pub fn recall(&self, q: &str, reader_scope: &str, min_confidence: f64) -> Vec<&Claim> {
        let nq = normalize(q);
        self.claims
            .iter()
            .filter(|c| c.confidence >= min_confidence)
            .filter(|c| reader_scope == "private" || c.scope == "public")
            .filter(|c| {
                normalize(&c.text).contains(&nq)
                    || tokens(q).iter().any(|t| normalize(&c.text).contains(t))
            })
            .collect()
    }
    pub fn len(&self) -> usize {
        self.claims.len()
    }
}
