//! Original multi-pattern text sweep counter, written from scratch for
//! detach verification waves: count how many times a small set of literal
//! patterns occurs across a file tree, repeatedly and deterministically.
//!
//! Semantics (deliberately explicit, because counts are used as evidence):
//! - ASCII case-insensitive literal matching. Patterns must be non-empty
//!   ASCII; anything else is rejected instead of guessed at.
//! - Each pattern is counted independently: occurrences of different
//!   patterns may overlap and both count.
//! - Within one pattern, counting is greedy left-to-right non-overlapping
//!   (the same convention as a global regex scan): "aa" in "aaa" counts 1.
//! - A `word` pattern additionally requires a non-word byte (anything
//!   outside `[A-Za-z0-9_]`) or the edge of the data on both sides.
//! - A rejected word-boundary occurrence does not block a later one.
//!
//! Implementation: a hand-written Aho-Corasick automaton (no external
//! crates), so one pass over the bytes serves every pattern at once.

use std::collections::{HashMap, VecDeque};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pattern {
    bytes: Vec<u8>, // ASCII-lowercased
    pub word: bool,
}

impl Pattern {
    pub fn new(text: &str, word: bool) -> Result<Self, String> {
        if text.is_empty() {
            return Err("pattern must not be empty".to_string());
        }
        if !text.is_ascii() {
            return Err(format!("pattern must be ASCII: {text:?}"));
        }
        Ok(Self {
            bytes: text.bytes().map(|b| b.to_ascii_lowercase()).collect(),
            word,
        })
    }

    pub fn len(&self) -> usize {
        self.bytes.len()
    }

    pub fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }
}

/// Binary heuristic used by the sweep: a NUL byte in the first 8,000 bytes.
pub fn is_binary(data: &[u8]) -> bool {
    data.iter().take(8000).any(|&b| b == 0)
}

fn is_word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

#[derive(Default)]
struct Node {
    next: HashMap<u8, usize>,
    fail: usize,
    out: Vec<usize>, // pattern indices ending at or (via fail links) below here
}

pub struct Counter {
    /// Dense completed transition table: `trans[state][byte] -> state`.
    /// A HashMap lookup per input byte measured *slower* than Python's
    /// C `bytes.find` on the synthetic benchmark, so the automaton is
    /// compiled to a DFA table instead (states are few: total pattern
    /// length bounds them).
    trans: Vec<Vec<u32>>,
    outs: Vec<Vec<usize>>,
    patterns: Vec<Pattern>,
}

impl Counter {
    pub fn new(patterns: Vec<Pattern>) -> Self {
        let mut nodes: Vec<Node> = vec![Node::default()];
        for (idx, pat) in patterns.iter().enumerate() {
            let mut state = 0usize;
            for &b in &pat.bytes {
                let next = match nodes[state].next.get(&b) {
                    Some(&n) => n,
                    None => {
                        let n = nodes.len();
                        nodes.push(Node::default());
                        nodes[state].next.insert(b, n);
                        n
                    }
                };
                state = next;
            }
            nodes[state].out.push(idx);
        }
        // Build failure links breadth-first, inheriting outputs so the scan
        // never has to walk fail chains per byte.
        let mut queue: VecDeque<usize> = VecDeque::new();
        let mut bfs_order: Vec<usize> = vec![0];
        let root_children: Vec<usize> = nodes[0].next.values().copied().collect();
        for child in root_children {
            nodes[child].fail = 0;
            queue.push_back(child);
            bfs_order.push(child);
        }
        while let Some(state) = queue.pop_front() {
            let edges: Vec<(u8, usize)> =
                nodes[state].next.iter().map(|(&b, &n)| (b, n)).collect();
            for (b, child) in edges {
                let mut f = nodes[state].fail;
                let fail_target = loop {
                    if let Some(&n) = nodes[f].next.get(&b) {
                        break n;
                    }
                    if f == 0 {
                        break 0;
                    }
                    f = nodes[f].fail;
                };
                nodes[child].fail = fail_target;
                let inherited = nodes[fail_target].out.clone();
                nodes[child].out.extend(inherited);
                queue.push_back(child);
                bfs_order.push(child);
            }
        }
        // Complete the DFA: missing transitions follow failure links.
        // BFS order guarantees a state's fail target is already complete.
        let mut trans: Vec<Vec<u32>> = vec![vec![0u32; 256]; nodes.len()];
        for &state in &bfs_order {
            for b in 0..=255u8 {
                trans[state][b as usize] = match nodes[state].next.get(&b) {
                    Some(&child) => child as u32,
                    None if state == 0 => 0,
                    None => trans[nodes[state].fail][b as usize],
                };
            }
        }
        let outs: Vec<Vec<usize>> = nodes.into_iter().map(|n| n.out).collect();
        Self {
            trans,
            outs,
            patterns,
        }
    }

    /// Count occurrences of every pattern in `data`, one count per pattern,
    /// in the order the patterns were supplied.
    pub fn count(&self, data: &[u8]) -> Vec<u64> {
        let mut counts = vec![0u64; self.patterns.len()];
        // End position (exclusive) of the last accepted occurrence, per
        // pattern; enforces greedy non-overlap within a pattern.
        let mut last_end = vec![0usize; self.patterns.len()];
        let mut state = 0usize;
        for (i, &raw) in data.iter().enumerate() {
            state = self.trans[state][raw.to_ascii_lowercase() as usize] as usize;
            if self.outs[state].is_empty() {
                continue;
            }
            let end = i + 1;
            for &idx in &self.outs[state] {
                let pat = &self.patterns[idx];
                let start = end - pat.len();
                if start < last_end[idx] {
                    continue; // overlaps the accepted occurrence
                }
                if pat.word {
                    let before_ok = start == 0 || !is_word_byte(data[start - 1]);
                    let after_ok = end == data.len() || !is_word_byte(data[end]);
                    if !before_ok || !after_ok {
                        continue;
                    }
                }
                counts[idx] += 1;
                last_end[idx] = end;
            }
        }
        counts
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn counter(specs: &[(&str, bool)]) -> Counter {
        Counter::new(
            specs
                .iter()
                .map(|(t, w)| Pattern::new(t, *w).unwrap())
                .collect(),
        )
    }

    #[test]
    fn case_insensitive_literal() {
        let c = counter(&[("Mute", false)]);
        assert_eq!(c.count(b"mute MUTE MuTe other"), vec![3]);
    }

    #[test]
    fn non_overlapping_within_pattern() {
        let c = counter(&[("aa", false)]);
        assert_eq!(c.count(b"aaa"), vec![1]);
        assert_eq!(c.count(b"aaaa"), vec![2]);
    }

    #[test]
    fn patterns_count_independently_and_may_overlap() {
        // "old-name" contains the word "old" only if bounded; here the
        // hyphen is a boundary, so both patterns count the same span.
        let c = counter(&[("old-name", false), ("old", true), ("name", true)]);
        assert_eq!(c.count(b"see old-name here"), vec![1, 1, 1]);
    }

    #[test]
    fn word_boundaries() {
        let c = counter(&[("nod", true)]);
        // bounded: start, space, slash, hyphen, end. Not bounded: xnod, nodx, _nod, nod_1
        assert_eq!(
            c.count(b"nod xnod nodx a/nod a-nod _nod nod_1 nod"),
            vec![4]
        );
    }

    #[test]
    fn rejected_word_match_does_not_block_later() {
        let c = counter(&[("ab", true)]);
        assert_eq!(c.count(b"xab ab"), vec![1]);
    }

    #[test]
    fn suffix_patterns_via_fail_links() {
        let c = counter(&[("abcd", false), ("bcd", false), ("cd", false), ("d", false)]);
        assert_eq!(c.count(b"xabcdabcd"), vec![2, 2, 2, 2]);
    }

    #[test]
    fn empty_and_non_ascii_patterns_rejected() {
        assert!(Pattern::new("", false).is_err());
        assert!(Pattern::new("ميوت", false).is_err());
    }

    #[test]
    fn binary_heuristic() {
        assert!(!is_binary(b"plain text"));
        assert!(is_binary(b"a\0b"));
        let mut late = vec![b'a'; 8000];
        late.push(0);
        assert!(!is_binary(&late)); // NUL past the probe window
    }

    /// Brute-force reference implementing the documented semantics naively;
    /// the automaton must agree with it on deterministic pseudo-random data.
    fn brute(data: &[u8], specs: &[(&str, bool)]) -> Vec<u64> {
        let lower: Vec<u8> = data.iter().map(|b| b.to_ascii_lowercase()).collect();
        specs
            .iter()
            .map(|(text, word)| {
                let pat: Vec<u8> =
                    text.bytes().map(|b| b.to_ascii_lowercase()).collect();
                let mut count = 0u64;
                let mut i = 0usize;
                while i + pat.len() <= lower.len() {
                    if lower[i..i + pat.len()] == pat[..] {
                        let before_ok = i == 0 || !is_word_byte(data[i - 1]);
                        let after = i + pat.len();
                        let after_ok =
                            after == data.len() || !is_word_byte(data[after]);
                        if !word || (before_ok && after_ok) {
                            count += 1;
                            i += pat.len();
                            continue;
                        }
                    }
                    i += 1;
                }
                count
            })
            .collect()
    }

    #[test]
    fn agrees_with_brute_force_on_synthetic_data() {
        let specs: &[(&str, bool)] = &[
            ("mute", true),
            ("old-name", false),
            ("aa", false),
            ("aab", false),
            ("x_", false),
        ];
        let c = counter(specs);
        // Deterministic LCG over a small alphabet so matches are dense.
        let alphabet = b"abmutex_-/OLDNAME ";
        let mut seed: u64 = 0x1234_5678_9abc_def0;
        for round in 0..40 {
            let len = 200 + round * 37;
            let mut data = Vec::with_capacity(len);
            for _ in 0..len {
                seed = seed
                    .wrapping_mul(6364136223846793005)
                    .wrapping_add(1442695040888963407);
                data.push(alphabet[(seed >> 33) as usize % alphabet.len()]);
            }
            // Plant known fragments so word matches actually occur.
            data.extend_from_slice(b" mute old-name aab aa x_ MUTE ");
            assert_eq!(c.count(&data), brute(&data, specs), "round {round}");
        }
    }
}
