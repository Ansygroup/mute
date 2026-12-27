//! Batch term counting with Arabic normalization — original, std-only.
//!
//! Purpose in the Mute clean base: the memory/context slice needs lexical
//! retrieval over many stored texts (Arabic normalization + term counts).
//! That is pure CPU work over batches, which is exactly where a small Rust
//! sidecar earns its process boundary. It is *not* used for per-call logic
//! (approvals, budget, DAG decisions stay in-process in the base), and the
//! 64-bit term hash here is a counting key only — never a security or
//! approval hash (those stay SHA-256 in the base store).
//!
//! Single user, no backward compatibility: the normalization table and the
//! hash are free to change; an index built with an older table is simply
//! rebuilt. Nothing here reads files, the network, or the environment.

use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// Identity hasher for keys that are already FNV-1a hashes: re-hashing
/// them with the default SipHash would burn most of the counting time.
/// Safe here because keys are hashes of the user's own local text, not
/// attacker-controlled map keys in a network service.
#[derive(Default)]
pub struct IdentityHasher(u64);

impl Hasher for IdentityHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0 ^ b as u64).wrapping_mul(FNV_PRIME);
        }
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = n;
    }
}

/// Term-count map keyed by term hash.
pub type TermMap = HashMap<u64, u64, BuildHasherDefault<IdentityHasher>>;

/// FNV-1a 64-bit offset basis / prime. A fast non-cryptographic hash;
/// collisions are possible in principle and only merge two terms' counts.
const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

/// Map one already-lowercased char to its normalized form.
/// `None` means the char is dropped (diacritics, tatweel).
fn normalize_char(c: char) -> Option<char> {
    Some(match c {
        // Arabic vowel marks / shadda / superscript alef, and tatweel.
        '\u{0640}' | '\u{064b}'..='\u{0652}' | '\u{0670}' => return None,
        // Alef variants -> bare alef.
        '\u{0622}' | '\u{0623}' | '\u{0625}' | '\u{0671}' => '\u{0627}',
        // Alef maksura -> ya, ta marbuta -> ha, hamza carriers folded.
        '\u{0649}' | '\u{0626}' => '\u{064a}',
        '\u{0629}' => '\u{0647}',
        '\u{0624}' => '\u{0648}',
        // Arabic-Indic and Eastern Arabic-Indic digits -> ASCII digits.
        '\u{0660}'..='\u{0669}' => (b'0' + (c as u32 - 0x0660) as u8) as char,
        '\u{06f0}'..='\u{06f9}' => (b'0' + (c as u32 - 0x06f0) as u8) as char,
        _ => c,
    })
}

/// Normalized form of a single token (lowercase, Arabic folding above).
/// Exposed for tests and debugging; the hot path never allocates it.
pub fn normalize_token(token: &str) -> String {
    let mut out = String::with_capacity(token.len());
    for c in token.chars() {
        for lc in c.to_lowercase() {
            if let Some(n) = normalize_char(lc) {
                out.push(n);
            }
        }
    }
    out
}

/// FNV-1a 64 over the UTF-8 bytes of an already-normalized token.
pub fn term_hash(normalized: &str) -> u64 {
    let mut h = FNV_OFFSET;
    for &b in normalized.as_bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(FNV_PRIME);
    }
    h
}

/// Term counts for a batch of text: total tokens plus per-term counts
/// keyed by [`term_hash`] of the normalized token. No token strings are
/// allocated while counting.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct TermCounts {
    pub total: u64,
    pub terms: TermMap,
}

impl TermCounts {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn distinct(&self) -> usize {
        self.terms.len()
    }

    /// Deterministic digest of the counts (order-independent wrapping
    /// sum). For equality checks and benchmarks only, not security.
    pub fn checksum(&self) -> u64 {
        self.terms
            .iter()
            .fold(0u64, |acc, (h, n)| acc.wrapping_add(h.wrapping_mul(*n)))
    }

    /// Fold another batch into this one (e.g. one document at a time
    /// into a whole-memory index).
    pub fn merge(&mut self, other: &TermCounts) {
        self.total += other.total;
        for (h, n) in &other.terms {
            *self.terms.entry(*h).or_insert(0) += n;
        }
    }

    /// Count one text into this accumulator, reusing the map.
    pub fn add_text(&mut self, text: &str) {
        let mut hash: Option<u64> = None;
        let mut buf = [0u8; 4];
        for c in text.chars() {
            // Fast path: ASCII letters/digits need no lowercase iterator.
            if c.is_ascii_alphanumeric() {
                let lc = c.to_ascii_lowercase();
                let h = hash.get_or_insert(FNV_OFFSET);
                *h ^= lc as u64;
                *h = h.wrapping_mul(FNV_PRIME);
                continue;
            }
            if c.is_ascii() {
                self.flush(&mut hash);
                continue;
            }
            // Fast path: Arabic block has no case, so skip the lowercase
            // iterator; classify common Arabic letters without a Unicode
            // table lookup, falling back to it for rarer codepoints.
            if ('\u{0600}'..='\u{06ff}').contains(&c) {
                match normalize_char(c) {
                    None => {}
                    Some(n)
                        if n.is_ascii_digit()
                            || ('\u{0621}'..='\u{064a}').contains(&n)
                            || n.is_alphanumeric() =>
                    {
                        let h = hash.get_or_insert(FNV_OFFSET);
                        for &b in n.encode_utf8(&mut buf).as_bytes() {
                            *h ^= b as u64;
                            *h = h.wrapping_mul(FNV_PRIME);
                        }
                    }
                    Some(_) => self.flush(&mut hash),
                }
                continue;
            }
            for lc in c.to_lowercase() {
                match normalize_char(lc) {
                    // Dropped marks do not split a token: "مَدْرَسَة"
                    // stays one token, same as its undiacritized form.
                    None => {}
                    Some(n) if n.is_alphanumeric() => {
                        let h = hash.get_or_insert(FNV_OFFSET);
                        for &b in n.encode_utf8(&mut buf).as_bytes() {
                            *h ^= b as u64;
                            *h = h.wrapping_mul(FNV_PRIME);
                        }
                    }
                    Some(_) => self.flush(&mut hash),
                }
            }
        }
        self.flush(&mut hash);
    }

    fn flush(&mut self, hash: &mut Option<u64>) {
        if let Some(h) = hash.take() {
            self.total += 1;
            *self.terms.entry(h).or_insert(0) += 1;
        }
    }
}

/// Count all terms in one text.
pub fn count_terms(text: &str) -> TermCounts {
    let mut counts = TermCounts::new();
    counts.add_text(text);
    counts
}
