// Quiet-evolution gate for Mute — original, std-only.
// Idea: every task leaves a trace; the system may *propose* a shortcut,
// cache or rule, but nothing enters until it proves itself on held-out
// real tasks: same quality, lower cost, no bigger than the size cap.
// Every decision is written to a changelog the user can read, and any
// accepted change can be rolled back instantly to the prior state hash.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

// ---------- small deterministic hash (FNV-1a) ----------
fn fnv(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}
fn fnv_str(s: &str) -> u64 { fnv(s.as_bytes()) }

// ---------- trace: one row per executed task ----------
#[derive(Clone, Debug)]
struct Trace {
    task_id: u64,
    kind: &'static str,
    input_hash: u64,
    success: bool,
    cost_bytes: u64,    // declared proxy: bytes scanned (not money/tokens)
    context_bytes: u64, // bytes that would enter model context
    duration_us: u64,
}

// ---------- proposal ----------
#[derive(Clone, Copy, PartialEq, Debug)]
enum ProposalKind { Shortcut, Cache, Rule }

#[derive(Clone, Debug)]
struct Proposal {
    id: &'static str,
    kind: ProposalKind,
    description: String,
    size_bytes: u64, // resident size if accepted
}

// ---------- gate verdict ----------
#[derive(Clone, Debug)]
struct Metrics {
    correct: usize,
    total: usize,
    cost_bytes: u64,
    context_bytes: u64,
    median_us: u64,
}
impl Metrics {
    fn quality(&self) -> f64 {
        if self.total == 0 { 0.0 } else { self.correct as f64 / self.total as f64 }
    }
}

#[derive(Clone, Debug)]
struct Verdict {
    accepted: bool,
    reason: String,
}

// The gate itself. Pure function: same inputs -> same verdict.
// Accept ONLY if: quality does not drop at all, cost improves by at
// least `min_gain` (fraction), time does not regress, size fits cap.
fn gate(base: &Metrics, cand: &Metrics, size_bytes: u64, size_cap: u64, min_gain: f64) -> Verdict {
    if size_bytes > size_cap {
        return Verdict { accepted: false,
            reason: format!("rejected: size {}B exceeds cap {}B (bloat)", size_bytes, size_cap) };
    }
    if cand.correct < base.correct {
        return Verdict { accepted: false,
            reason: format!("rejected: quality would drop {}/{} ({:.1}%) -> {}/{} ({:.1}%)",
                base.correct, base.total, base.quality() * 100.0,
                cand.correct, cand.total, cand.quality() * 100.0) };
    }
    let gain = 1.0 - (cand.cost_bytes as f64 / base.cost_bytes.max(1) as f64);
    if gain < min_gain {
        return Verdict { accepted: false,
            reason: format!("rejected: cost gain {:.1}% below required {:.1}%",
                gain * 100.0, min_gain * 100.0) };
    }
    if cand.median_us > base.median_us {
        return Verdict { accepted: false,
            reason: format!("rejected: slower {}us > {}us", cand.median_us, base.median_us) };
    }
    Verdict { accepted: true,
        reason: format!("accepted: quality kept {}/{}, cost -{:.1}%, time {}us -> {}us",
            cand.correct, cand.total, gain * 100.0, base.median_us, cand.median_us) }
}

// ---------- cache with TTL, fingerprint, size cap, bloat eviction ----------
#[derive(Clone, Debug)]
struct CacheEntry {
    value: u64,
    size_bytes: u64,
    inserted_at: u64,     // logical seconds
    ttl_secs: u64,
    source_fp: u64,       // fingerprint of the data it was derived from
    hits: u64,
    last_used: u64,
}

struct BoundedCache {
    entries: HashMap<String, CacheEntry>,
    cap_bytes: u64,
    clock: u64,
}
impl BoundedCache {
    fn new(cap_bytes: u64) -> Self { BoundedCache { entries: HashMap::new(), cap_bytes, clock: 0 } }
    fn total_bytes(&self) -> u64 { self.entries.values().map(|e| e.size_bytes).sum() }

    fn get(&mut self, key: &str, now: u64, current_fp: u64) -> Option<u64> {
        self.clock += 1;
        let clock = self.clock;
        match self.entries.get_mut(key) {
            None => None,
            Some(e) => {
                if now >= e.inserted_at + e.ttl_secs { return None; } // expired
                if e.source_fp != current_fp { return None; }          // stale: never serve
                e.hits += 1;
                e.last_used = clock;
                Some(e.value)
            }
        }
    }
    fn put(&mut self, key: &str, value: u64, size_bytes: u64, now: u64, ttl: u64, fp: u64) -> bool {
        if size_bytes > self.cap_bytes { return false; } // single bloated entry refused
        self.clock += 1;
        let clock = self.clock;
        self.entries.insert(key.to_string(), CacheEntry {
            value, size_bytes, inserted_at: now, ttl_secs: ttl,
            source_fp: fp, hits: 0, last_used: clock,
        });
        self.evict_to_cap();
        true
    }
    // Delete bloat first: lowest value density (hits per byte), then oldest use.
    fn evict_to_cap(&mut self) -> usize {
        let mut evicted = 0;
        while self.total_bytes() > self.cap_bytes {
            let victim = self.entries.iter()
                .min_by(|a, b| {
                    let da = a.1.hits as f64 / a.1.size_bytes.max(1) as f64;
                    let db = b.1.hits as f64 / b.1.size_bytes.max(1) as f64;
                    da.partial_cmp(&db).unwrap()
                        .then(a.1.last_used.cmp(&b.1.last_used))
                })
                .map(|(k, _)| k.clone());
            match victim {
                Some(k) => { self.entries.remove(&k); evicted += 1; }
                None => break,
            }
        }
        evicted
    }
}

// ---------- evolution state with instant rollback ----------
#[derive(Clone, Debug, Default)]
struct EvoState {
    active: Vec<&'static str>, // accepted proposal ids, in order
}
impl EvoState {
    fn hash(&self) -> u64 { fnv(self.active.join(",").as_bytes()) }
}

struct Evolution {
    state: EvoState,
    snapshots: Vec<EvoState>,
    changelog: Vec<String>,
}
impl Evolution {
    fn new() -> Self { Evolution { state: EvoState::default(), snapshots: vec![], changelog: vec![] } }
    fn log(&mut self, line: String) { self.changelog.push(line); }
    fn accept(&mut self, p: &Proposal, verdict: &Verdict) {
        self.snapshots.push(self.state.clone()); // snapshot BEFORE change
        self.state.active.push(p.id);
        self.log(format!("- ACCEPT `{}` ({:?}): {} — {}",
            p.id, p.kind, p.description, verdict.reason));
    }
    fn reject(&mut self, p: &Proposal, verdict: &Verdict) {
        self.log(format!("- REJECT `{}` ({:?}): {} — {}",
            p.id, p.kind, p.description, verdict.reason));
    }
    // Instant rollback: restore exact prior state, return its hash.
    fn rollback(&mut self) -> Option<u64> {
        let prev = self.snapshots.pop()?;
        let removed = self.state.active.last().copied().unwrap_or("-");
        self.state = prev;
        let h = self.state.hash();
        self.log(format!("- ROLLBACK `{}`: state restored, hash {:016x}", removed, h));
        Some(h)
    }
}

// ---------- corpus: Ansy's real authored files ----------
fn collect(dir: &Path, out: &mut Vec<PathBuf>, skip: &str) {
    let rd = match fs::read_dir(dir) { Ok(r) => r, Err(_) => return };
    let mut paths: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    paths.sort();
    for p in paths {
        let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
        if name == skip || name == "target" { continue; }
        if p.is_dir() { collect(&p, out, skip); continue; }
        let ext = p.extension().unwrap_or_default().to_string_lossy().to_lowercase();
        if ["md", "rs", "py", "json", "txt", "toml"].contains(&ext.as_str()) {
            if let Ok(m) = p.metadata() {
                if m.len() > 0 && m.len() < 2_000_000 { out.push(p); }
            }
        }
    }
}

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric()
        || ('\u{0621}' <= c && c <= '\u{064A}')
        || ('\u{0660}' <= c && c <= '\u{0669}')
}
fn tokenize(text: &str, out: &mut Vec<String>) {
    let mut cur = String::new();
    for c in text.chars() {
        if is_token_char(c) {
            cur.extend(c.to_lowercase());
        } else if !cur.is_empty() {
            out.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() { out.push(cur); }
}

fn median(mut v: Vec<u64>) -> u64 {
    v.sort_unstable();
    if v.is_empty() { 0 } else { v[v.len() / 2] }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let corpus_root = args.get(1).cloned().unwrap_or_else(|| {
        format!("{}/workspace/accel-2026-12-26", std::env::var("HOME").unwrap())
    });
    let out_dir = args.get(2).cloned().unwrap_or_else(|| ".".to_string());
    let skip = "30-quiet-evolution-gate";

    // --- load real corpus ---
    let mut files = Vec::new();
    collect(Path::new(&corpus_root), &mut files, skip);
    let mut corpus_bytes: u64 = 0;
    let mut tokens: Vec<String> = Vec::new();
    for f in &files {
        if let Ok(bytes) = fs::read(f) {
            corpus_bytes += bytes.len() as u64;
            tokenize(&String::from_utf8_lossy(&bytes), &mut tokens);
        }
    }
    // term -> id, corpus as token ids, true frequencies (ground truth)
    let mut vocab: HashMap<String, u32> = HashMap::new();
    let mut ids: Vec<u32> = Vec::with_capacity(tokens.len());
    for t in &tokens {
        let next = vocab.len() as u32;
        let id = *vocab.entry(t.clone()).or_insert(next);
        ids.push(id);
    }
    let mut freq: Vec<u64> = vec![0; vocab.len()];
    for &id in &ids { freq[id as usize] += 1; }
    let corpus_fp = fnv(&ids.iter().flat_map(|i| i.to_le_bytes()).collect::<Vec<u8>>());

    // --- split vocabulary into train tasks / held-out tasks (disjoint) ---
    let mut terms: Vec<(&String, &u32)> = vocab.iter()
        .filter(|(t, id)| t.chars().count() >= 3 && freq[**id as usize] >= 2)
        .collect();
    terms.sort_by_key(|(t, _)| fnv_str(t));
    let n_train = 500.min(terms.len() / 2);
    let n_held = 500.min(terms.len() - n_train);
    let train_q: Vec<(String, u32)> = terms[..n_train].iter().map(|(t, i)| ((*t).clone(), **i)).collect();
    let held_q: Vec<(String, u32)> = terms[n_train..n_train + n_held].iter()
        .map(|(t, i)| ((*t).clone(), **i)).collect();
    // plus 50 negative held-out queries (absent terms): correct answer 0
    let negatives: Vec<String> = (0..50).map(|i| format!("zzqqxx{}", i)).collect();

    let mut traces: Vec<Trace> = Vec::new();
    let mut evo = Evolution::new();
    evo.log("# Quiet-evolution changelog — every proposal, verdict and rollback".to_string());
    evo.log(format!("Corpus: {} real files, {} bytes, {} tokens, fingerprint {:016x}",
        files.len(), corpus_bytes, ids.len(), corpus_fp));

    // --- baseline executor: full scan per query, full corpus as context ---
    let baseline_answer = |qid: Option<u32>, ids: &[u32]| -> u64 {
        match qid {
            None => 0,
            Some(q) => ids.iter().filter(|&&x| x == q).count() as u64,
        }
    };
    let run_baseline = |queries: &[(String, Option<u32>)], ids: &[u32], traces: &mut Vec<Trace>, kind: &'static str|
        -> (Vec<u64>, u64, u64) {
        let mut answers = Vec::new();
        let (mut cost, mut ctx) = (0u64, 0u64);
        for (term, qid) in queries {
            let t0 = Instant::now();
            let a = baseline_answer(*qid, ids);
            let us = t0.elapsed().as_micros() as u64;
            cost += corpus_bytes; ctx += corpus_bytes;
            traces.push(Trace { task_id: traces.len() as u64, kind,
                input_hash: fnv_str(term), success: true,
                cost_bytes: corpus_bytes, context_bytes: corpus_bytes, duration_us: us });
            answers.push(a);
        }
        (answers, cost, ctx)
    };

    // train tasks run first; their traces are what the system learns from
    let train_queries: Vec<(String, Option<u32>)> =
        train_q.iter().map(|(t, i)| (t.clone(), Some(*i))).collect();
    let (_train_answers, train_cost, _tc) = run_baseline(&train_queries, &ids, &mut traces, "train-count");
    let trace_cost: u64 = traces.iter().map(|t| t.cost_bytes).sum();
    let trace_ctx: u64 = traces.iter().map(|t| t.context_bytes).sum();
    let trace_ok = traces.iter().filter(|t| t.success).count();
    let trace_us: u64 = traces.iter().map(|t| t.duration_us).sum();
    let _ = (traces.first().map(|t| (t.task_id, t.kind, t.input_hash)), train_cost);
    evo.log(format!("Traces: {} train tasks executed ({} success), cost {} bytes scanned, \
        context {} bytes, {}us total. Learning: counting is repeated full scans -> propose an index shortcut.",
        traces.len(), trace_ok, trace_cost, trace_ctx, trace_us));

    // --- held-out set (never used to design any proposal) ---
    let mut held_queries: Vec<(String, Option<u32>)> =
        held_q.iter().map(|(t, i)| (t.clone(), Some(*i))).collect();
    for n in &negatives { held_queries.push((n.clone(), None)); }
    let truth: Vec<u64> = held_queries.iter()
        .map(|(_, q)| q.map(|i| freq[i as usize]).unwrap_or(0)).collect();

    // baseline on held-out, timed over repeats (median)
    let mut base_times = Vec::new();
    let mut base_answers = Vec::new();
    let (mut base_cost, mut base_ctx) = (0u64, 0u64);
    for r in 0..5 {
        let mut sink = Vec::new();
        let t0 = Instant::now();
        let (a, c, x) = run_baseline(&held_queries, &ids, &mut sink, "heldout-count");
        base_times.push(t0.elapsed().as_micros() as u64);
        if r == 0 { base_answers = a; base_cost = c; base_ctx = x; traces.extend(sink); }
    }
    let base_metrics = Metrics {
        correct: base_answers.iter().zip(&truth).filter(|(a, t)| a == t).count(),
        total: truth.len(), cost_bytes: base_cost, context_bytes: base_ctx,
        median_us: median(base_times),
    };

    // --- candidate executor: index lookup, 96-byte reference card context ---
    // Index size: only terms with freq>=2, serialized estimate term+count.
    let index_size: u64 = vocab.iter()
        .filter(|(_, id)| freq[**id as usize] >= 2)
        .map(|(t, _)| t.len() as u64 + 8).sum();
    let size_cap: u64 = 1_048_576; // 1 MiB resident cap for one evolution step

    let eval_candidate = |answer_fn: &dyn Fn(&str, Option<u32>) -> u64,
                          build_cost: u64, card_bytes: u64| -> (Metrics, Vec<u64>) {
        let mut times = Vec::new();
        let mut answers = Vec::new();
        for r in 0..5 {
            let t0 = Instant::now();
            // build cost is real work inside the timing: rebuild the
            // frequency index from token ids on every repeat
            if build_cost > 0 {
                let mut rebuilt = vec![0u64; freq.len()];
                for &id in &ids { rebuilt[id as usize] += 1; }
                std::hint::black_box(&rebuilt);
            }
            let a: Vec<u64> = held_queries.iter().map(|(t, q)| answer_fn(t, *q)).collect();
            times.push(t0.elapsed().as_micros() as u64);
            if r == 0 { answers = a; }
        }
        let correct = answers.iter().zip(&truth).filter(|(a, t)| a == t).count();
        (Metrics { correct, total: truth.len(),
            cost_bytes: build_cost + card_bytes * truth.len() as u64,
            context_bytes: card_bytes * truth.len() as u64,
            median_us: median(times) }, answers)
    };

    let mut decisions: Vec<(String, bool, String)> = Vec::new();
    let hash_before_all = evo.state.hash();

    // === Proposal 1 (good): inverted-index shortcut learned from traces ===
    let p1 = Proposal { id: "index-shortcut", kind: ProposalKind::Shortcut,
        description: "answer count queries from a resident index + 96B card instead of full scans".into(),
        size_bytes: index_size };
    let (m1, a1) = eval_candidate(&|_, q| q.map(|i| freq[i as usize]).unwrap_or(0), corpus_bytes, 96);
    let v1 = gate(&base_metrics, &m1, p1.size_bytes, size_cap, 0.10);
    if v1.accepted { evo.accept(&p1, &v1); } else { evo.reject(&p1, &v1); }
    decisions.push((p1.id.into(), v1.accepted, v1.reason.clone()));
    let hash_after_accept = evo.state.hash();

    // === Deliberate failure 1: wrong learning (off-by-one on some terms) ===
    let p2 = Proposal { id: "wrong-learned-rule", kind: ProposalKind::Rule,
        description: "learned rule that miscounts terms starting with 'a'".into(), size_bytes: 4096 };
    let (m2, _) = eval_candidate(&|t, q| {
        let a = q.map(|i| freq[i as usize]).unwrap_or(0);
        if t.starts_with('a') { a + 1 } else { a }
    }, 0, 96);
    let v2 = gate(&base_metrics, &m2, p2.size_bytes, size_cap, 0.10);
    if v2.accepted { evo.accept(&p2, &v2); } else { evo.reject(&p2, &v2); }
    decisions.push((p2.id.into(), v2.accepted, v2.reason.clone()));

    // === Deliberate failure 2: stale cache (answers from yesterday's corpus) ===
    // Corpus "changes" in memory only: append 3 occurrences of a held term.
    let mut ids_mut = ids.clone();
    if let Some((_, first_id)) = held_q.first() {
        for _ in 0..3 { ids_mut.push(*first_id); }
    }
    let truth_mut: Vec<u64> = held_queries.iter()
        .map(|(_, q)| baseline_answer(*q, &ids_mut)).collect();
    let stale_correct = a1.iter().zip(&truth_mut).filter(|(a, t)| a == t).count();
    let p3 = Proposal { id: "stale-cache", kind: ProposalKind::Cache,
        description: "serve cached answers without fingerprint revalidation".into(), size_bytes: 8192 };
    let m3 = Metrics { correct: stale_correct, total: truth_mut.len(),
        cost_bytes: 96 * truth_mut.len() as u64, context_bytes: 96 * truth_mut.len() as u64,
        median_us: 1 };
    let base_mut = Metrics { correct: truth_mut.len(), ..base_metrics.clone() };
    let v3 = gate(&base_mut, &m3, p3.size_bytes, size_cap, 0.10);
    if v3.accepted { evo.accept(&p3, &v3); } else { evo.reject(&p3, &v3); }
    decisions.push((p3.id.into(), v3.accepted, v3.reason.clone()));

    // === Deliberate failure 3: speed chasing (approximate answers, very fast) ===
    let p4 = Proposal { id: "speed-chaser", kind: ProposalKind::Shortcut,
        description: "round counts to nearest 10 to answer instantly".into(), size_bytes: 1024 };
    let (m4, _) = eval_candidate(&|_, q| {
        let a = q.map(|i| freq[i as usize]).unwrap_or(0);
        ((a + 5) / 10) * 10
    }, 0, 32);
    let v4 = gate(&base_metrics, &m4, p4.size_bytes, size_cap, 0.10);
    if v4.accepted { evo.accept(&p4, &v4); } else { evo.reject(&p4, &v4); }
    decisions.push((p4.id.into(), v4.accepted, v4.reason.clone()));

    // === Deliberate failure 4: bloat (perfect but over size cap) ===
    let p5 = Proposal { id: "bloated-index", kind: ProposalKind::Shortcut,
        description: "keep every raw document resident forever".into(),
        size_bytes: corpus_bytes * 4 };
    let (m5, _) = eval_candidate(&|_, q| q.map(|i| freq[i as usize]).unwrap_or(0), corpus_bytes, 96);
    let v5 = gate(&base_metrics, &m5, p5.size_bytes, size_cap, 0.10);
    if v5.accepted { evo.accept(&p5, &v5); } else { evo.reject(&p5, &v5); }
    decisions.push((p5.id.into(), v5.accepted, v5.reason.clone()));

    // === Cache mechanics: TTL expiry, stale fingerprint, cap + bloat eviction ===
    let mut cache = BoundedCache::new(10_000);
    cache.put("hot", 42, 100, 0, 60, corpus_fp);
    for _ in 0..20 { cache.get("hot", 10, corpus_fp); } // make it valuable
    let ttl_hit = cache.get("hot", 59, corpus_fp);
    let ttl_expired = cache.get("hot", 60, corpus_fp); // at expiry boundary
    let stale_served = cache.get("hot", 10, corpus_fp ^ 0xFFFF); // fingerprint changed
    // flood with bloated unused entries; cap must hold, hot entry must survive
    for i in 0..50 {
        cache.put(&format!("bloat{}", i), i, 500, 10, 3600, corpus_fp);
    }
    let cache_bytes_after = cache.total_bytes();
    let hot_survived = cache.get("hot", 20, corpus_fp) == Some(42);
    let oversized_refused = !cache.put("huge", 1, 20_000, 10, 60, corpus_fp);
    evo.log(format!("- CACHE: ttl_hit={:?} expired_at_boundary={:?} stale_served={:?} \
        bytes_after_flood={} (cap 10000) hot_survived={} oversized_refused={}",
        ttl_hit, ttl_expired, stale_served, cache_bytes_after, hot_survived, oversized_refused));

    // === Instant rollback, then re-accept through the gate ===
    let rolled = evo.rollback();
    let rollback_ok = rolled == Some(hash_before_all) && evo.state.active.is_empty();
    let v1b = gate(&base_metrics, &m1, p1.size_bytes, size_cap, 0.10);
    if v1b.accepted { evo.accept(&p1, &v1b); }
    let reaccepted = evo.state.hash() == hash_after_accept;
    evo.log(format!("- ROLLBACK-CHECK ok={} reaccepted_same_hash={}", rollback_ok, reaccepted));

    // --- write outputs ---
    let out = Path::new(&out_dir);
    let mut answers_tsv = String::from("term\texpected\tbaseline\tcandidate\n");
    for (i, (term, _)) in held_queries.iter().enumerate() {
        answers_tsv.push_str(&format!("{}\t{}\t{}\t{}\n", term, truth[i], base_answers[i], a1[i]));
    }
    fs::write(out.join("answers.tsv"), &answers_tsv).unwrap();
    fs::write(out.join("CHANGELOG-EVOLUTION.md"), evo.changelog.join("\n") + "\n").unwrap();

    let dec_json: Vec<String> = decisions.iter()
        .map(|(id, acc, reason)| format!("{{\"id\":\"{}\",\"accepted\":{},\"reason\":\"{}\"}}",
            id, acc, reason.replace('"', "'")))
        .collect();
    let results = format!(
"{{\n  \"corpus_files\": {},\n  \"corpus_bytes\": {},\n  \"corpus_tokens\": {},\n  \"vocab\": {},\n  \"train_tasks\": {},\n  \"heldout_tasks\": {},\n  \"traces\": {},\n  \"baseline\": {{\"correct\": {}, \"total\": {}, \"cost_bytes\": {}, \"context_bytes\": {}, \"median_us\": {}}},\n  \"candidate_index\": {{\"correct\": {}, \"total\": {}, \"cost_bytes\": {}, \"context_bytes\": {}, \"median_us\": {}, \"index_size_bytes\": {}, \"size_cap\": {}}},\n  \"decisions\": [{}],\n  \"cache\": {{\"ttl_hit\": {}, \"expired_at_boundary_is_none\": {}, \"stale_served_is_none\": {}, \"bytes_after_flood\": {}, \"cap\": 10000, \"hot_survived\": {}, \"oversized_refused\": {}}},\n  \"rollback_ok\": {},\n  \"reaccepted_same_hash\": {},\n  \"final_active\": [{}]\n}}\n",
        files.len(), corpus_bytes, ids.len(), vocab.len(),
        train_q.len(), held_queries.len(), traces.len(),
        base_metrics.correct, base_metrics.total, base_metrics.cost_bytes,
        base_metrics.context_bytes, base_metrics.median_us,
        m1.correct, m1.total, m1.cost_bytes, m1.context_bytes, m1.median_us,
        index_size, size_cap,
        dec_json.join(","),
        ttl_hit.map(|v| v.to_string()).unwrap_or_else(|| "null".into()),
        ttl_expired.is_none(), stale_served.is_none(), cache_bytes_after,
        hot_survived, oversized_refused,
        rollback_ok, reaccepted,
        evo.state.active.iter().map(|s| format!("\"{}\"", s)).collect::<Vec<_>>().join(","));
    fs::write(out.join("results.json"), &results).unwrap();
    println!("{}", results);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(correct: usize, cost: u64, us: u64) -> Metrics {
        Metrics { correct, total: 100, cost_bytes: cost, context_bytes: cost, median_us: us }
    }
    #[test]
    fn gate_accepts_real_gain() {
        assert!(gate(&m(100, 1000, 100), &m(100, 100, 10), 10, 1000, 0.10).accepted);
    }
    #[test]
    fn gate_rejects_quality_drop_even_if_fast() {
        assert!(!gate(&m(100, 1000, 100), &m(99, 1, 1), 10, 1000, 0.10).accepted);
    }
    #[test]
    fn gate_rejects_bloat_and_tiny_gain_and_slow() {
        assert!(!gate(&m(100, 1000, 100), &m(100, 100, 10), 2000, 1000, 0.10).accepted);
        assert!(!gate(&m(100, 1000, 100), &m(100, 990, 10), 10, 1000, 0.10).accepted);
        assert!(!gate(&m(100, 1000, 100), &m(100, 100, 200), 10, 1000, 0.10).accepted);
    }
    #[test]
    fn cache_ttl_and_stale_fingerprint() {
        let mut c = BoundedCache::new(1000);
        c.put("k", 7, 10, 0, 60, 111);
        assert_eq!(c.get("k", 59, 111), Some(7));
        assert_eq!(c.get("k", 60, 111), None);      // expired
        assert_eq!(c.get("k", 10, 222), None);      // stale source
    }
    #[test]
    fn cache_cap_evicts_bloat_keeps_hot() {
        let mut c = BoundedCache::new(1000);
        c.put("hot", 1, 100, 0, 3600, 1);
        for _ in 0..10 { c.get("hot", 1, 1); }
        for i in 0..20 { c.put(&format!("b{}", i), i, 200, 1, 3600, 1); }
        assert!(c.total_bytes() <= 1000);
        assert_eq!(c.get("hot", 2, 1), Some(1));
        assert!(!c.put("huge", 1, 5000, 1, 60, 1));
    }
    #[test]
    fn rollback_restores_exact_state() {
        let mut e = Evolution::new();
        let h0 = e.state.hash();
        let p = Proposal { id: "x", kind: ProposalKind::Cache,
            description: "d".into(), size_bytes: 1 };
        let v = Verdict { accepted: true, reason: "ok".into() };
        e.accept(&p, &v);
        assert_ne!(e.state.hash(), h0);
        assert_eq!(e.rollback(), Some(h0));
        assert!(e.state.active.is_empty());
        assert_eq!(e.changelog.len(), 2);
    }
}
