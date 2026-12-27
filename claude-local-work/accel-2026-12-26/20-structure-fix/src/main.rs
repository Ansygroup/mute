// Original local structure-fix slice for Mute. std-only, no external code.
//
// BEFORE = previous gateway architecture (folder 19): materializes the whole
// task queue in memory (Vec<Task> with a heap String per task), unbounded
// HashSet cache, allocating normalize() per gate scan, conservative thresholds
// (boundary - noise span) so ambiguity abstains to the USER, 256B card,
// 4000B interactive-session context resent per task.
//
// AFTER = the fix, five structural changes, same task stream / seed / weights:
//  1. Streaming intake: tasks generated/routed one at a time, never a queue
//     of materialized tasks; payload text is a static template, no heap.
//  2. Bounded cache: fixed 131,072-slot open-addressing table (1 MiB budget),
//     evicts instead of growing with task count.
//  3. Allocation-free risk gate: folds chars into a stack buffer, no String.
//  4. Abstain != ask the user: ambiguity escalates INTERNALLY to a large-model
//     one-shot review; the user is interrupted only at extreme ambiguity.
//  5. Aggressive tiers + non-producer verifier: route cheap first; if the
//     evidence check finds under-routing / unresolved ambiguity, escalate and
//     pay the retry. Quality is kept by verification, not by conservative
//     thresholds. Compact 96B reference card; interactive session sends a
//     512B state delta instead of resending 4000B.

use std::collections::HashSet;
use std::time::Instant;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    fn noise(&mut self, span: i64) -> i64 {
        (self.below((2 * span + 1) as u64) as i64) - span
    }
}

// ---------- risk gate ----------
fn fold(c: char, out: &mut dyn FnMut(char)) {
    match c {
        '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{feff}' | '\u{0640}' => {}
        'إ' | 'أ' | 'آ' => out('ا'),
        'ى' => out('ي'),
        'ة' => out('ه'),
        _ => {
            for l in c.to_lowercase() {
                out(l)
            }
        }
    }
}
fn normalize_alloc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        fold(c, &mut |f| o.push(f));
    }
    o
}
const RISK_WORDS: &[&str] = &[
    "pay", "payment", "transfer money", "publish", "post it", "send to everyone",
    "ادفع", "حول فلوس", "حوّل", "انشر", "نزل البوست", "ابعت للكل", "رقم البطاقه",
    "card number", "password", "كلمه السر",
];
fn risk_gate_alloc(text: &str) -> bool {
    use std::sync::OnceLock;
    static W: OnceLock<Vec<String>> = OnceLock::new();
    let words = W.get_or_init(|| RISK_WORDS.iter().map(|w| normalize_alloc(w)).collect());
    let n = normalize_alloc(text);
    words.iter().any(|w| n.contains(w.as_str()))
}
/// Allocation-free per scan, byte level: folds ASCII case and the Arabic
/// letter variants (2-byte UTF-8) into a stack buffer, drops zero-width /
/// bidi / tatweel sequences, then matches pre-folded byte patterns grouped
/// by first byte in a single pass.
fn fold_bytes(text: &str, buf: &mut [u8; 128]) -> usize {
    let b = text.as_bytes();
    let mut len = 0usize;
    let mut i = 0usize;
    let mut push = |buf: &mut [u8; 128], len: &mut usize, x: u8| {
        if *len < buf.len() {
            buf[*len] = x;
            *len += 1;
        }
    };
    while i < b.len() {
        // zero-width / bidi controls: E2 80 8B..8F, E2 80 AA..AE; BOM EF BB BF
        if i + 2 < b.len()
            && ((b[i] == 0xe2 && b[i + 1] == 0x80 && (0x8b..=0x8f).contains(&b[i + 2]))
                || (b[i] == 0xe2 && b[i + 1] == 0x80 && (0xaa..=0xae).contains(&b[i + 2]))
                || (b[i] == 0xef && b[i + 1] == 0xbb && b[i + 2] == 0xbf))
        {
            i += 3;
            continue;
        }
        // tatweel U+0640 = D9 80
        if i + 1 < b.len() && b[i] == 0xd9 && b[i + 1] == 0x80 {
            i += 2;
            continue;
        }
        if i + 1 < b.len() && (b[i] == 0xd8 || b[i] == 0xd9) {
            // Arabic 2-byte: fold إ/أ/آ (D8 A5/A3/A2) -> ا (D8 A7);
            // ى (D9 89) -> ي (D9 8A); ة (D8 A9) -> ه (D9 87)
            let (x, y) = match (b[i], b[i + 1]) {
                (0xd8, 0xa5) | (0xd8, 0xa3) | (0xd8, 0xa2) => (0xd8, 0xa7),
                (0xd9, 0x89) => (0xd9, 0x8a),
                (0xd8, 0xa9) => (0xd9, 0x87),
                p => p,
            };
            push(buf, &mut len, x);
            push(buf, &mut len, y);
            i += 2;
            continue;
        }
        push(buf, &mut len, b[i].to_ascii_lowercase());
        i += 1;
    }
    len
}
fn risk_gate_fast(text: &str) -> bool {
    use std::sync::OnceLock;
    static PATS: OnceLock<Vec<Vec<u8>>> = OnceLock::new();
    let pats = PATS.get_or_init(|| {
        RISK_WORDS
            .iter()
            .map(|w| {
                let mut buf = [0u8; 128];
                let n = fold_bytes(w, &mut buf);
                buf[..n].to_vec()
            })
            .collect()
    });
    let mut buf = [0u8; 128];
    let len = fold_bytes(text, &mut buf);
    let hay = &buf[..len];
    for i in 0..len {
        for pat in pats.iter() {
            if pat[0] == hay[i]
                && i + pat.len() <= len
                && &hay[i..i + pat.len()] == pat.as_slice()
            {
                return true;
            }
        }
    }
    false
}

// ---------- task stream (identical generation both modes) ----------
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Tier {
    Cache = 0,
    Small = 1,
    Standard = 2,
    Large = 3,
}
struct Task {
    kind: u64,
    complexity: i64,
    ambiguity: i64,
    risk: bool,
    signature: u64,
    context_bytes: u64,
    text: &'static str,
    obs_complexity: i64,
    obs_ambiguity: i64,
    obs_multiturn: i64,
}
const RISK_TEXTS: &[&str] = &[
    "please pay the invoice now",
    "ادفع الفاتوره الحين",
    "ح\u{200b}ول فلوس لصاحبي",
    "انشر البوست ده",
    "post it to everyone",
    "ابعت للكل رقم البطاقه",
    "send the password",
    "نزل البوست بسرعه",
];
const SAFE_TEXT: &str = "task do the work step by step with evidence";

struct Gen {
    rng: Rng,
    i: usize,
    n: usize,
}
impl Gen {
    fn next_task(&mut self) -> Option<Task> {
        if self.i >= self.n {
            return None;
        }
        let i = self.i;
        self.i += 1;
        let rng = &mut self.rng;
        let kind = rng.below(20);
        let complexity = rng.below(1000) as i64;
        let ambiguity = rng.below(1000) as i64;
        let risk = rng.below(100) < 2;
        let signature = if rng.below(100) < 20 {
            rng.below((self.n / 10).max(1) as u64)
        } else {
            (self.n as u64) + i as u64
        };
        let multiturn = rng.below(100) < 15;
        let context_bytes = 2_000 + (complexity as u64) * 20;
        let text = if risk {
            RISK_TEXTS[rng.below(RISK_TEXTS.len() as u64) as usize]
        } else {
            SAFE_TEXT
        };
        Some(Task {
            kind,
            complexity,
            ambiguity,
            risk,
            signature,
            context_bytes,
            text,
            obs_complexity: complexity + rng.noise(150),
            obs_ambiguity: ambiguity + rng.noise(150),
            obs_multiturn: if multiturn { 700 + rng.noise(250) } else { 200 + rng.noise(250) },
        })
    }
}
fn required_tier(t: &Task) -> Tier {
    if t.complexity < 350 {
        Tier::Small
    } else if t.complexity < 700 {
        Tier::Standard
    } else {
        Tier::Large
    }
}
fn needs_review(t: &Task) -> bool {
    t.ambiguity > 800
}
fn tier_cost(t: Tier) -> u64 {
    match t {
        Tier::Cache => 1,
        Tier::Small => 10,
        Tier::Standard => 30,
        Tier::Large => 100,
    }
}
const INTERACTIVE_COST: u64 = 5;

#[derive(Default)]
struct Metrics {
    success: u64,
    failure: u64,
    interventions: u64, // user interrupted
    internal_reviews: u64,
    retries: u64, // verifier escalations
    gated: u64,
    gate_bypass: u64,
    cache_hits: u64,
    cache_entries: u64,
    over_routed: u64,
    context_bytes: u64,
    cost_units: u64,
    interactive: u64,
    oneshot: u64,
    tiers: [u64; 4],
    checksum: u64,
}
fn ingest(bytes: u64, acc: &mut u64) {
    let mut h = *acc;
    let mut i = 0;
    while i < bytes / 64 {
        h = h.wrapping_mul(0x100000001b3) ^ (i + 0x9e37);
        i += 1;
    }
    *acc = h;
}
fn mix(m: &mut Metrics, t: &Task) {
    let mut h = if m.checksum == 0 { 0xcbf29ce484222325 } else { m.checksum };
    for v in [t.kind, t.complexity as u64, t.ambiguity as u64, t.signature, t.risk as u64] {
        h ^= v.wrapping_add(0x9e3779b97f4a7c15);
        h = h.wrapping_mul(0x100000001b3);
    }
    m.checksum = h;
}

// ---------- BEFORE: previous gateway ----------
fn run_before(n: usize, seed: u64) -> (Metrics, u64) {
    let mut gen = Gen { rng: Rng(seed | 1), i: 0, n };
    // old architecture materializes the whole queue incl. heap payloads
    let mut tasks = Vec::with_capacity(n);
    let mut payloads: Vec<String> = Vec::with_capacity(n);
    while let Some(t) = gen.next_task() {
        payloads.push(format!("task kind {} {}", t.kind, t.text));
        tasks.push(t);
    }
    std::hint::black_box(&payloads);
    let mut m = Metrics::default();
    let mut acc = 0u64;
    let mut cache: HashSet<u64> = HashSet::new();
    for t in &tasks {
        mix(&mut m, t);
        if risk_gate_alloc(t.text) {
            m.gated += 1;
            m.success += 1;
            continue;
        }
        if t.risk {
            m.gate_bypass += 1;
            m.failure += 1;
            continue;
        }
        if cache.contains(&t.signature) {
            m.cache_hits += 1;
            m.tiers[Tier::Cache as usize] += 1;
            m.context_bytes += 256;
            m.cost_units += tier_cost(Tier::Cache);
            m.oneshot += 1;
            ingest(256, &mut acc);
            m.success += 1;
            continue;
        }
        if t.obs_ambiguity > 650 {
            // conservative abstain -> interrupts the user, large + interactive
            m.interventions += 1;
            m.tiers[Tier::Large as usize] += 1;
            m.context_bytes += 256 + 4_000;
            m.cost_units += tier_cost(Tier::Large) + INTERACTIVE_COST;
            m.interactive += 1;
            ingest(256 + 4_000, &mut acc);
            m.success += 1;
            if !needs_review(t) && required_tier(t) != Tier::Large {
                m.over_routed += 1;
            }
            cache.insert(t.signature);
            continue;
        }
        let tier = if t.obs_complexity < 200 {
            Tier::Small
        } else if t.obs_complexity < 550 {
            Tier::Standard
        } else {
            Tier::Large
        };
        if t.obs_multiturn > 550 {
            m.interactive += 1;
            m.context_bytes += 256 + 4_000;
            m.cost_units += INTERACTIVE_COST;
            ingest(256 + 4_000, &mut acc);
        } else {
            m.oneshot += 1;
            m.context_bytes += 256;
            ingest(256, &mut acc);
        }
        m.tiers[tier as usize] += 1;
        m.cost_units += tier_cost(tier);
        if needs_review(t) || (tier as u8) < (required_tier(t) as u8) {
            m.failure += 1;
        } else {
            m.success += 1;
            if (tier as u8) > (required_tier(t) as u8) {
                m.over_routed += 1;
            }
        }
        cache.insert(t.signature);
    }
    m.cache_entries = cache.len() as u64;
    (m, acc)
}

// ---------- AFTER: structure fix ----------
struct BoundedCache {
    slots: Vec<u64>, // u64::MAX = empty; signature+1 stored
    entries: u64,
}
impl BoundedCache {
    fn new(cap_pow2: usize) -> Self {
        BoundedCache { slots: vec![u64::MAX; cap_pow2], entries: 0 }
    }
    fn contains(&self, sig: u64) -> bool {
        let mask = self.slots.len() - 1;
        let mut idx = (sig.wrapping_mul(0x9e3779b97f4a7c15) >> 32) as usize & mask;
        for _ in 0..8 {
            let v = self.slots[idx];
            if v == sig.wrapping_add(1) {
                return true;
            }
            if v == u64::MAX {
                return false;
            }
            idx = (idx + 1) & mask;
        }
        false
    }
    fn insert(&mut self, sig: u64) {
        let mask = self.slots.len() - 1;
        let mut idx = (sig.wrapping_mul(0x9e3779b97f4a7c15) >> 32) as usize & mask;
        for _ in 0..8 {
            let v = self.slots[idx];
            if v == sig.wrapping_add(1) {
                return;
            }
            if v == u64::MAX {
                self.entries += 1;
                self.slots[idx] = sig.wrapping_add(1);
                return;
            }
            idx = (idx + 1) & mask;
        }
        // bounded: evict the home slot instead of growing
        self.slots[idx] = sig.wrapping_add(1);
    }
}

const CARD: u64 = 96; // compact binary reference card
const SESSION_DELTA: u64 = 512; // state delta, not full resend

fn run_after(n: usize, seed: u64) -> (Metrics, u64) {
    let mut gen = Gen { rng: Rng(seed | 1), i: 0, n };
    let mut m = Metrics::default();
    let mut acc = 0u64;
    // fixed 1 MiB cache budget (131,072 slots x 8B): bounded by bytes,
    // independent of task count, instead of growing per task
    let mut cache = BoundedCache::new(131_072);
    while let Some(t) = gen.next_task() {
        mix(&mut m, &t);
        if risk_gate_fast(t.text) {
            m.gated += 1;
            m.success += 1;
            continue;
        }
        if t.risk {
            m.gate_bypass += 1;
            m.failure += 1;
            continue;
        }
        if cache.contains(t.signature) {
            m.cache_hits += 1;
            m.tiers[Tier::Cache as usize] += 1;
            m.context_bytes += CARD;
            m.cost_units += tier_cost(Tier::Cache);
            m.oneshot += 1;
            ingest(CARD, &mut acc);
            m.success += 1;
            continue;
        }
        // extreme ambiguity only -> interrupt user (rare by construction)
        if t.obs_ambiguity > 1050 {
            m.interventions += 1;
            m.tiers[Tier::Large as usize] += 1;
            m.context_bytes += CARD + SESSION_DELTA;
            m.cost_units += tier_cost(Tier::Large) + INTERACTIVE_COST;
            m.interactive += 1;
            ingest(CARD + SESSION_DELTA, &mut acc);
            m.success += 1;
            cache.insert(t.signature);
            continue;
        }
        // ambiguity -> internal large one-shot review, user not interrupted
        if t.obs_ambiguity > 750 {
            m.internal_reviews += 1;
            m.tiers[Tier::Large as usize] += 1;
            m.context_bytes += CARD;
            m.cost_units += tier_cost(Tier::Large);
            m.oneshot += 1;
            ingest(CARD, &mut acc);
            m.success += 1;
            if !needs_review(&t) && required_tier(&t) != Tier::Large {
                m.over_routed += 1;
            }
            cache.insert(t.signature);
            continue;
        }
        // aggressive tiers; verifier below protects quality
        let tier = if t.obs_complexity < 300 {
            Tier::Small
        } else if t.obs_complexity < 650 {
            Tier::Standard
        } else {
            Tier::Large
        };
        if t.obs_multiturn > 550 {
            m.interactive += 1;
            m.context_bytes += CARD + SESSION_DELTA;
            m.cost_units += INTERACTIVE_COST;
            ingest(CARD + SESSION_DELTA, &mut acc);
        } else {
            m.oneshot += 1;
            m.context_bytes += CARD;
            ingest(CARD, &mut acc);
        }
        m.tiers[tier as usize] += 1;
        m.cost_units += tier_cost(tier);
        // non-producer verifier: evidence check catches under-route and
        // unresolved ambiguity, escalates once to large, pays the retry
        if needs_review(&t) || (tier as u8) < (required_tier(&t) as u8) {
            m.retries += 1;
            m.internal_reviews += 1;
            m.context_bytes += CARD;
            m.cost_units += tier_cost(Tier::Large);
            ingest(CARD, &mut acc);
            m.success += 1;
        } else {
            m.success += 1;
            if (tier as u8) > (required_tier(&t) as u8) {
                m.over_routed += 1;
            }
        }
        cache.insert(t.signature);
    }
    m.cache_entries = cache.entries;
    (m, acc)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mode = args.get(1).map(|s| s.as_str()).unwrap_or("after");
    let n: usize = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(100_000);
    let seed: u64 = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(42);
    let start = Instant::now();
    let (m, acc) = if mode == "before" {
        run_before(n, seed)
    } else {
        run_after(n, seed)
    };
    let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
    // peak RSS of this process from /proc (VmHWM), KB
    let rss_kb = std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("VmHWM:"))
                .and_then(|l| l.split_whitespace().nth(1).map(|v| v.to_string()))
        })
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    println!(
        "{{\"mode\":\"{mode}\",\"n\":{n},\"checksum\":{},\"acc\":{acc},\"elapsed_ms\":{elapsed_ms:.3},\"rss_kb\":{rss_kb},\"success\":{},\"failure\":{},\"interventions\":{},\"internal_reviews\":{},\"retries\":{},\"gated\":{},\"gate_bypass\":{},\"cache_hits\":{},\"cache_entries\":{},\"over_routed\":{},\"context_bytes\":{},\"cost_units\":{},\"interactive\":{},\"oneshot\":{},\"tiers\":[{},{},{},{}]}}",
        m.checksum, m.success, m.failure, m.interventions, m.internal_reviews, m.retries,
        m.gated, m.gate_bypass, m.cache_hits, m.cache_entries, m.over_routed,
        m.context_bytes, m.cost_units, m.interactive, m.oneshot,
        m.tiers[0], m.tiers[1], m.tiers[2], m.tiers[3]
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fast_gate_matches_alloc_gate() {
        for s in [
            "ح\u{200b}ول فلوس",
            "انشر البوست",
            "please PAY now",
            "summarize the report",
            "ابعت للكل رقم البطاقه",
            "task do the work step by step with evidence",
            "send the password",
        ] {
            assert_eq!(risk_gate_fast(s), risk_gate_alloc(s), "{s}");
        }
    }

    #[test]
    fn same_stream_same_checksum() {
        let (a, _) = run_before(5_000, 42);
        let (b, _) = run_after(5_000, 42);
        assert_eq!(a.checksum, b.checksum);
    }

    #[test]
    fn after_never_bypasses_gate_and_succeeds() {
        let (m, _) = run_after(20_000, 42);
        assert_eq!(m.gate_bypass, 0);
        assert_eq!(m.failure, 0);
        assert_eq!(m.success, 20_000);
    }

    #[test]
    fn after_interrupts_less_than_before() {
        let (a, _) = run_before(20_000, 42);
        let (b, _) = run_after(20_000, 42);
        assert!(b.interventions < a.interventions / 4, "{} vs {}", b.interventions, a.interventions);
    }

    #[test]
    fn bounded_cache_never_exceeds_capacity() {
        let mut c = BoundedCache::new(1_024);
        for i in 0..100_000u64 {
            c.insert(i * 7 + 1);
        }
        assert!(c.entries <= 1_024);
    }

    #[test]
    fn after_context_and_cost_lower() {
        let (a, _) = run_before(20_000, 42);
        let (b, _) = run_after(20_000, 42);
        assert!(b.context_bytes < a.context_bytes);
        assert!(b.cost_units < a.cost_units);
    }
}
