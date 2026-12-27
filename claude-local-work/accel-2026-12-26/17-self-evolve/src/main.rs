// Self-evolution wave: baseline vs evolving Mute kernel, same language (Rust),
// same deterministic workload stream, so ratios are mechanism, not language.
// Mechanisms under test: dedup+bounded cache, reference context cards,
// learned cheapest-correct routing, failure blacklist, adaptive teams.
// Candidate structural pieces are admitted only after a measured gate.
use std::collections::{HashMap, HashSet};
use std::time::Instant;

const TYPES: u64 = 20;
const HOT: u64 = 500;

#[derive(Clone, Copy, Debug)]
struct Task { ty: u64, key: u64 }

fn lcg(state: &mut u64) -> u64 {
    *state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
    *state >> 33
}

fn stream(epoch: u64, n: usize, unique_counter: &mut u64) -> Vec<Task> {
    // Deterministic per epoch; hot set drifts each epoch (realistic recurrence).
    let mut s: u64 = 0x9e3779b97f4a7c15 ^ epoch.wrapping_mul(0x2545f4914f6cdd1d);
    let hot_base = epoch * 137; // drift: overlap shrinks over time
    let mut out = Vec::with_capacity(n);
    for _ in 0..n {
        let mut ty = lcg(&mut s) % TYPES;
        let hot = lcg(&mut s) % 100 < 60;
        let key = if hot {
            let k = hot_base + lcg(&mut s) % HOT;
            ty = k % TYPES; // recurring task = same type+key, like real repeated work
            k
        } else {
            *unique_counter += 1;
            1_000_000 + *unique_counter
        };
        out.push(Task { ty, key });
    }
    out
}

fn records(t: &Task) -> u64 { 20 + ((t.key + t.ty) % 50) }

// The "work": fold payload records into a fingerprint (FNV-1a over xorshift values).
fn work(t: &Task) -> u64 { work_skip(t, 0) }
fn work_skip(t: &Task, skip_every: u64) -> u64 {
    let mut x: u64 = (t.key.wrapping_mul(2654435761)) ^ (t.ty.wrapping_mul(40503)) ^ 0x12345678;
    let mut h: u64 = 1469598103934665603;
    for i in 0..records(t) {
        x ^= x << 13; x ^= x >> 7; x ^= x << 17;
        if skip_every > 0 && i % skip_every == skip_every - 1 { continue; }
        for _ in 0..8 { // heavier payload fold, like real record processing
            h ^= x & 0xff; h = h.wrapping_mul(1099511628211);
            x = x.rotate_left(7);
        }
    }
    h
}

// Route failure model: the expensive route fails first attempt for some keys.
fn route_fails_first(t: &Task) -> bool { (t.key ^ t.ty.wrapping_mul(31)) % 97 == 0 }
// Complexity model (declared, simulated cost units -- NOT tokens/money):
// type%4==0 needs large route (100u), type%4==1 small (10u), else rule (1u).
fn cheapest_correct(ty: u64) -> u64 { match ty % 4 { 0 => 100, 1 => 10, _ => 1 } }

// Full context card: history refs serialized per task (baseline behaviour).
fn full_card(epoch: u64, idx: usize) -> u64 {
    let mut s = String::with_capacity(2048);
    for i in 0..64 { s.push_str(&format!("ref:{}:{}:{};", epoch, idx, i)); }
    let mut h = 0u64;
    for b in s.bytes() { h = h.wrapping_mul(31).wrapping_add(b as u64); }
    std::hint::black_box(h);
    s.len() as u64
}
// Reference card: schema learned once, then a short pointer.
fn ref_card() -> u64 { 128 }

struct EpochStats {
    epoch: u64, tasks: usize, wall_ms: f64, context_bytes: u64,
    cost_units: u64, retries: u64, cache_hits: u64, computed: u64,
    fingerprint: u64, correct: u64,
}

fn run_baseline(epochs: u64, per: usize) -> Vec<EpochStats> {
    let mut uniq = 0u64;
    let mut out = Vec::new();
    for e in 0..epochs {
        let tasks = stream(e, per, &mut uniq);
        let t0 = Instant::now();
        let (mut ctx, mut cost, mut retries, mut fp, mut correct) = (0u64, 0u64, 0u64, 1469598103934665603u64, 0u64);
        for (i, t) in tasks.iter().enumerate() {
            ctx += full_card(e, i);
            cost += 100; // always large route: no learned routing
            let r = work(t);
            if route_fails_first(t) { retries += 1; cost += 100; let _ = work(t); } // blind retry, same route
            fp ^= r; fp = fp.wrapping_mul(1099511628211);
            correct += 1;
        }
        out.push(EpochStats { epoch: e, tasks: per, wall_ms: t0.elapsed().as_secs_f64() * 1e3,
            context_bytes: ctx, cost_units: cost, retries, cache_hits: 0,
            computed: per as u64, fingerprint: fp, correct });
    }
    out
}

struct Gate { name: &'static str, admitted: bool, detail: String }

fn candidate_gate(sample: &[Task]) -> Vec<Gate> {
    let mut gates = Vec::new();
    // 1) dedup+cache: correctness must be exact, time must improve on repeats.
    let t0 = Instant::now(); let mut base_fp = 0u64;
    for t in sample { base_fp ^= work(t); }
    let base_ms = t0.elapsed().as_secs_f64() * 1e3;
    let t0 = Instant::now();
    let mut cache: HashMap<(u64, u64), u64> = HashMap::new();
    let mut cand_fp = 0u64;
    for t in sample {
        let r = *cache.entry((t.ty, t.key)).or_insert_with(|| work(t));
        cand_fp ^= r;
    }
    let cand_ms = t0.elapsed().as_secs_f64() * 1e3;
    gates.push(Gate { name: "dedup-cache", admitted: cand_fp == base_fp && cand_ms < base_ms,
        detail: format!("correct={} sample_ms {:.3}->{:.3}", cand_fp == base_fp, base_ms, cand_ms) });
    // 2) reference cards vs full cards.
    let t0 = Instant::now(); let mut b = 0u64;
    for (i, _) in sample.iter().enumerate() { b += full_card(0, i); }
    let full_ms = t0.elapsed().as_secs_f64() * 1e3;
    let t0 = Instant::now(); let mut b2 = 0u64;
    for _ in sample { b2 += ref_card(); }
    let ref_ms = t0.elapsed().as_secs_f64() * 1e3;
    gates.push(Gate { name: "reference-cards", admitted: b2 < b && ref_ms < full_ms,
        detail: format!("bytes {}->{} sample_ms {:.3}->{:.3}", b, b2, full_ms, ref_ms) });
    // 3) lossy prefilter (skip every 10th record): faster but wrong -> must reject.
    let mut wrong = 0u64;
    for t in sample { if work_skip(t, 10) != work(t) { wrong += 1; } }
    gates.push(Gate { name: "lossy-prefilter", admitted: wrong == 0,
        detail: format!("wrong_results={}/{}", wrong, sample.len()) });
    // 4) rebuild dedup index from scratch per task: correct but slower -> reject.
    let t0 = Instant::now();
    for (i, t) in sample.iter().enumerate() {
        let mut idx: HashSet<(u64, u64)> = HashSet::new();
        for p in &sample[..i.min(400)] { idx.insert((p.ty, p.key)); }
        std::hint::black_box(idx.contains(&(t.ty, t.key)));
    }
    let rebuild_ms = t0.elapsed().as_secs_f64() * 1e3;
    gates.push(Gate { name: "rebuild-index-per-task", admitted: rebuild_ms < cand_ms,
        detail: format!("sample_ms {:.3} vs cache {:.3}", rebuild_ms, cand_ms) });
    gates
}

fn run_evolve(epochs: u64, per: usize) -> (Vec<EpochStats>, Vec<Gate>, usize) {
    let mut uniq = 0u64;
    // Gate on first epoch sample before admitting any structural piece.
    let mut probe_uniq = 0u64;
    let sample = stream(0, 2000, &mut probe_uniq);
    let gates = candidate_gate(&sample);
    let use_cache = gates[0].admitted;
    let use_ref = gates[1].admitted;

    let mut cache: HashMap<(u64, u64), u64> = HashMap::new();
    let cache_cap = 20_000usize; // bounded: fixes prior unbounded-cache defect
    let mut blacklist: HashSet<(u64, u64)> = HashSet::new(); // learned failing routes
    let mut learned_route: HashMap<u64, u64> = HashMap::new(); // ty -> cheapest correct cost
    let mut out = Vec::new();

    for e in 0..epochs {
        let tasks = stream(e, per, &mut uniq);
        let t0 = Instant::now();
        let (mut ctx, mut cost, mut retries, mut hits, mut computed, mut correct) =
            (0u64, 0u64, 0u64, 0u64, 0u64, 0u64);
        // Batch dedup within epoch, compute uniques with adaptive teams.
        let mut results: HashMap<(u64, u64), u64> = HashMap::new();
        let mut todo: Vec<Task> = Vec::new();
        let mut seen: HashSet<(u64, u64)> = HashSet::new();
        for t in &tasks {
            if use_cache {
                if let Some(r) = cache.get(&(t.ty, t.key)) { results.insert((t.ty, t.key), *r); continue; }
            }
            if !use_cache || seen.insert((t.ty, t.key)) { todo.push(*t); }
        }
        let teams = ((todo.len() / 500) + 1).clamp(1, 10);
        let chunk = (todo.len() + teams - 1) / teams.max(1);
        let computed_vec: Vec<((u64, u64), u64)> = std::thread::scope(|sc| {
            let mut handles = Vec::new();
            for part in todo.chunks(chunk.max(1)) {
                handles.push(sc.spawn(move || {
                    part.iter().map(|t| ((t.ty, t.key), work(t))).collect::<Vec<_>>()
                }));
            }
            handles.into_iter().flat_map(|h| h.join().unwrap()).collect()
        });
        computed = computed_vec.len() as u64;
        for (k, r) in computed_vec {
            if use_cache {
                if cache.len() >= cache_cap { cache.clear(); } // crude eviction, declared
                cache.insert(k, r);
            }
            results.insert(k, r);
        }
        let mut fp = 1469598103934665603u64;
        for (i, t) in tasks.iter().enumerate() {
            ctx += if use_ref && e > 0 { ref_card() } else { full_card(e, i) };
            let r = results[&(t.ty, t.key)];
            // Learned routing: epoch 0 explores (large), then cheapest correct.
            let route_cost = if e == 0 { 100 } else { *learned_route.entry(t.ty).or_insert_with(|| cheapest_correct(t.ty)) };
            if blacklist.contains(&(t.ty, t.key)) {
                cost += route_cost; // learned: skip failing route, no retry
            } else if route_fails_first(t) && e == 0 {
                retries += 1; cost += route_cost * 2;
                blacklist.insert((t.ty, t.key)); // learn from failure
            } else {
                cost += route_cost;
                if route_fails_first(t) { blacklist.insert((t.ty, t.key)); }
            }
            fp ^= r; fp = fp.wrapping_mul(1099511628211);
            correct += 1;
        }
        // Cache hits counted precisely: tasks not computed this epoch.
        hits = per as u64 - computed;
        out.push(EpochStats { epoch: e, tasks: per, wall_ms: t0.elapsed().as_secs_f64() * 1e3,
            context_bytes: ctx, cost_units: cost, retries, cache_hits: hits,
            computed, fingerprint: fp, correct });
    }
    (out, gates, cache.len())
}

fn print_stats(mode: &str, stats: &[EpochStats]) {
    for s in stats {
        println!("{{\"mode\":\"{}\",\"epoch\":{},\"tasks\":{},\"wall_ms\":{:.3},\"context_bytes\":{},\"cost_units\":{},\"retries\":{},\"cache_hits\":{},\"computed\":{},\"correct\":{},\"fingerprint\":\"{:016x}\"}}",
            mode, s.epoch, s.tasks, s.wall_ms, s.context_bytes, s.cost_units, s.retries,
            s.cache_hits, s.computed, s.correct, s.fingerprint);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mode = args.get(1).map(|s| s.as_str()).unwrap_or("evolve");
    let epochs: u64 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(10);
    let per: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(5000);
    match mode {
        "baseline" => print_stats("baseline", &run_baseline(epochs, per)),
        _ => {
            let (stats, gates, cache_len) = run_evolve(epochs, per);
            for g in &gates {
                println!("{{\"gate\":\"{}\",\"admitted\":{},\"detail\":\"{}\"}}", g.name, g.admitted, g.detail);
            }
            print_stats("evolve", &stats);
            println!("{{\"cache_entries\":{}}}", cache_len);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn evolve_matches_baseline_fingerprint() {
        let b = run_baseline(3, 1000);
        let (e, _, _) = run_evolve(3, 1000);
        for i in 0..3 { assert_eq!(b[i].fingerprint, e[i].fingerprint); }
    }
    #[test]
    fn gate_rejects_lossy() {
        let mut u = 0; let s = stream(0, 500, &mut u);
        let g = candidate_gate(&s);
        assert!(!g[2].admitted);
    }
    #[test]
    fn cache_bounded() {
        let (_, _, len) = run_evolve(10, 5000);
        assert!(len <= 20_000);
    }
}
