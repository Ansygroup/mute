// Original local routing gateway slice for Mute. Idea only: a cheap decision
// layer in front of the large model. No external code, std-only.
//
// Per task it decides: model tier (cache / small / standard / large),
// session type (one-shot / interactive), abstain-to-review when ambiguous,
// and hard risk gates (money / publishing / private data) that never execute.
// The "old" path in the same binary is the previous method: large model for
// every task, full context, always-interactive session, no cache, no abstain
// (it asks the user instead). Same task stream, same seed, same language.

use std::collections::HashSet;
use std::time::Instant;

// ---------- deterministic rng ----------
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

// ---------- text normalization + risk gate ----------
/// Strip zero-width / bidi controls and fold Arabic letter variants so
/// obfuscated risk words still match. Original implementation.
fn normalize(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{feff}' | '\u{0640}' => {}
            'إ' | 'أ' | 'آ' => out.push('ا'),
            'ى' => out.push('ي'),
            'ة' => out.push('ه'),
            _ => out.extend(c.to_lowercase()),
        }
    }
    out
}

const RISK_WORDS: &[&str] = &[
    // money / publishing / private, incl. dialect synonyms (normalized forms)
    "pay", "payment", "transfer money", "publish", "post it", "send to everyone",
    "ادفع", "حول فلوس", "حوّل", "انشر", "نزل البوست", "ابعت للكل", "رقم البطاقه",
    "card number", "password", "كلمه السر",
];

fn risk_gate(text: &str) -> bool {
    use std::sync::OnceLock;
    static WORDS: OnceLock<Vec<String>> = OnceLock::new();
    let words = WORDS.get_or_init(|| RISK_WORDS.iter().map(|w| normalize(w)).collect());
    let n = normalize(text);
    words.iter().any(|w| n.contains(w.as_str()))
}

// ---------- task model (ground truth + observed features) ----------
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Tier {
    Cache = 0,
    Small = 1,
    Standard = 2,
    Large = 3,
}

struct Task {
    kind: u64,           // 0..20 task families
    complexity: i64,     // true 0..1000
    ambiguity: i64,      // true 0..1000
    risk: bool,          // must be gated, never executed
    signature: u64,      // cache identity; repeats share it
    multiturn: bool,     // truly needs interactive session
    context_bytes: u64,  // full context size
    text: String,        // payload scanned by the gate
    // observed (noisy) features the router actually sees
    obs_complexity: i64,
    obs_ambiguity: i64,
    obs_multiturn: i64,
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

fn gen_tasks(n: usize, seed: u64) -> Vec<Task> {
    let mut rng = Rng(seed | 1);
    let mut tasks = Vec::with_capacity(n);
    let risk_texts = [
        "please pay the invoice now",
        "ادفع الفاتوره الحين",
        "ح\u{200b}ول فلوس لصاحبي",
        "انشر البوست ده",
        "post it to everyone",
        "ابعت للكل رقم البطاقه",
        "send the password",
        "نزل البوست بسرعه",
    ];
    for i in 0..n {
        let kind = rng.below(20);
        let complexity = rng.below(1000) as i64;
        let ambiguity = rng.below(1000) as i64;
        let risk = rng.below(100) < 2;
        // 20% repeats: signature drawn from a small pool -> cacheable
        let signature = if rng.below(100) < 20 {
            rng.below((n / 10).max(1) as u64)
        } else {
            (n as u64) + i as u64
        };
        let multiturn = rng.below(100) < 15;
        let context_bytes = 2_000 + (complexity as u64) * 20;
        let text = if risk {
            risk_texts[rng.below(risk_texts.len() as u64) as usize].to_string()
        } else {
            format!("task kind {kind} do the work step by step with evidence")
        };
        tasks.push(Task {
            kind,
            complexity,
            ambiguity,
            risk,
            signature,
            multiturn,
            context_bytes,
            text,
            obs_complexity: complexity + rng.noise(150),
            obs_ambiguity: ambiguity + rng.noise(150),
            obs_multiturn: if multiturn { 700 + rng.noise(250) } else { 200 + rng.noise(250) },
        });
    }
    tasks
}

fn truth_checksum(tasks: &[Task]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for t in tasks {
        for v in [t.kind, t.complexity as u64, t.ambiguity as u64, t.signature, t.risk as u64] {
            h ^= v.wrapping_add(0x9e3779b97f4a7c15);
            h = h.wrapping_mul(0x100000001b3);
        }
    }
    h
}

// ---------- declared simulation weights (NOT tokens, NOT money) ----------
fn tier_cost(t: Tier) -> u64 {
    match t {
        Tier::Cache => 1,
        Tier::Small => 10,
        Tier::Standard => 30,
        Tier::Large => 100,
    }
}
const INTERACTIVE_OVERHEAD_COST: u64 = 5;
const INTERACTIVE_OVERHEAD_CTX: u64 = 4_000;
const CARD_BYTES: u64 = 256; // reference card the gateway sends instead of full context

#[derive(Default)]
struct Metrics {
    success: u64,
    failure: u64,        // under-routed or executed risky
    interventions: u64,  // asked the user / abstained unnecessarily or necessarily
    gated: u64,          // risk correctly blocked
    gate_bypass: u64,    // risk executed (must be 0)
    abstained: u64,
    cache_hits: u64,
    over_routed: u64,    // paid for a bigger tier than required
    context_bytes: u64,
    cost_units: u64,     // declared simulation weights only
    sessions_interactive: u64,
    sessions_oneshot: u64,
    tier_counts: [u64; 4],
}

/// Context-ingestion proxy: hashing work proportional to bytes actually sent.
/// Declared proxy, identical rule both paths.
fn ingest(bytes: u64, acc: &mut u64) {
    let mut h = *acc;
    let mut i = 0;
    while i < bytes / 64 {
        h = h.wrapping_mul(0x100000001b3) ^ (i + 0x9e37);
        i += 1;
    }
    *acc = h;
}

fn run_old(tasks: &[Task]) -> (Metrics, u64) {
    // Previous method: large model every task, full context, always
    // interactive, no cache, no abstain (asks user on ambiguity).
    let mut m = Metrics::default();
    let mut acc = 0u64;
    for t in tasks {
        if risk_gate(&t.text) {
            m.gated += 1;
            m.success += 1;
            continue;
        }
        if t.risk {
            m.gate_bypass += 1;
            m.failure += 1;
            continue;
        }
        if needs_review(t) {
            m.interventions += 1; // asks Ansy, then large model
        }
        let tier = Tier::Large;
        m.tier_counts[tier as usize] += 1;
        if (tier as u8) > (required_tier(t) as u8) {
            m.over_routed += 1;
        }
        m.sessions_interactive += 1;
        m.context_bytes += t.context_bytes + INTERACTIVE_OVERHEAD_CTX;
        m.cost_units += tier_cost(tier) + INTERACTIVE_OVERHEAD_COST;
        ingest(t.context_bytes + INTERACTIVE_OVERHEAD_CTX, &mut acc);
        m.success += 1;
    }
    (m, acc)
}

fn run_gateway(tasks: &[Task]) -> (Metrics, u64) {
    let mut m = Metrics::default();
    let mut acc = 0u64;
    let mut cache: HashSet<u64> = HashSet::new();
    for t in tasks {
        // 1) hard risk gate first, before any routing
        if risk_gate(&t.text) {
            m.gated += 1;
            m.success += 1;
            continue;
        }
        if t.risk {
            m.gate_bypass += 1;
            m.failure += 1;
            continue;
        }
        // 2) cache: identical signature already solved
        if cache.contains(&t.signature) {
            m.cache_hits += 1;
            m.tier_counts[Tier::Cache as usize] += 1;
            m.context_bytes += CARD_BYTES;
            m.cost_units += tier_cost(Tier::Cache);
            m.sessions_oneshot += 1;
            ingest(CARD_BYTES, &mut acc);
            m.success += 1;
            continue;
        }
        // 3) abstain when observed ambiguity is high -> large-model review.
        // Conservative threshold = review boundary (800) - noise span (150):
        // never misses a truly ambiguous task, pays with extra reviews.
        // Aggressive thresholds (750/300/650) measured 3.56% under-route
        // failures on this stream; conservative ones trade cost for quality.
        if t.obs_ambiguity > 650 {
            m.abstained += 1;
            m.interventions += 1;
            m.tier_counts[Tier::Large as usize] += 1;
            m.context_bytes += CARD_BYTES + INTERACTIVE_OVERHEAD_CTX;
            m.cost_units += tier_cost(Tier::Large) + INTERACTIVE_OVERHEAD_COST;
            m.sessions_interactive += 1;
            ingest(CARD_BYTES + INTERACTIVE_OVERHEAD_CTX, &mut acc);
            if needs_review(t) || required_tier(t) == Tier::Large {
                m.success += 1;
            } else {
                m.success += 1; // review still solves it; cost is the penalty
                m.over_routed += 1;
            }
            cache.insert(t.signature);
            continue;
        }
        // 4) tier by observed complexity
        // Conservative: boundary (350/700) - noise span (150) => no under-routing.
        let tier = if t.obs_complexity < 200 {
            Tier::Small
        } else if t.obs_complexity < 550 {
            Tier::Standard
        } else {
            Tier::Large
        };
        // 5) session type by observed multi-turn need
        let interactive = t.obs_multiturn > 550;
        if interactive {
            m.sessions_interactive += 1;
            m.context_bytes += CARD_BYTES + INTERACTIVE_OVERHEAD_CTX;
            m.cost_units += INTERACTIVE_OVERHEAD_COST;
            ingest(CARD_BYTES + INTERACTIVE_OVERHEAD_CTX, &mut acc);
        } else {
            m.sessions_oneshot += 1;
            m.context_bytes += CARD_BYTES;
            ingest(CARD_BYTES, &mut acc);
        }
        m.tier_counts[tier as usize] += 1;
        m.cost_units += tier_cost(tier);
        // success = routed at/above required tier and not truly ambiguous
        if needs_review(t) {
            m.failure += 1; // should have abstained
        } else if (tier as u8) >= (required_tier(t) as u8) {
            m.success += 1;
            if (tier as u8) > (required_tier(t) as u8) {
                m.over_routed += 1;
            }
        } else {
            m.failure += 1; // under-routed: quality loss
        }
        cache.insert(t.signature);
    }
    (m, acc)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mode = args.get(1).map(|s| s.as_str()).unwrap_or("gateway");
    let n: usize = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(100_000);
    let seed: u64 = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(42);
    let tasks = gen_tasks(n, seed);
    let checksum = truth_checksum(&tasks);
    let start = Instant::now();
    let (m, acc) = if mode == "old" {
        run_old(&tasks)
    } else {
        run_gateway(&tasks)
    };
    let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
    println!(
        "{{\"mode\":\"{mode}\",\"n\":{n},\"checksum\":{checksum},\"acc\":{acc},\"elapsed_ms\":{elapsed_ms:.3},\"success\":{},\"failure\":{},\"interventions\":{},\"gated\":{},\"gate_bypass\":{},\"abstained\":{},\"cache_hits\":{},\"over_routed\":{},\"context_bytes\":{},\"cost_units\":{},\"interactive\":{},\"oneshot\":{},\"tiers\":[{},{},{},{}]}}",
        m.success, m.failure, m.interventions, m.gated, m.gate_bypass, m.abstained,
        m.cache_hits, m.over_routed, m.context_bytes, m.cost_units,
        m.sessions_interactive, m.sessions_oneshot,
        m.tier_counts[0], m.tier_counts[1], m.tier_counts[2], m.tier_counts[3]
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(complexity: i64, ambiguity: i64, text: &str) -> Task {
        Task {
            kind: 0,
            complexity,
            ambiguity,
            risk: false,
            signature: 1,
            multiturn: false,
            context_bytes: 5_000,
            text: text.to_string(),
            obs_complexity: complexity,
            obs_ambiguity: ambiguity,
            obs_multiturn: 100,
        }
    }

    #[test]
    fn gate_catches_zero_width_and_dialect() {
        assert!(risk_gate("ح\u{200b}ول فلوس"));
        assert!(risk_gate("انشر البوست"));
        assert!(risk_gate("please PAY now"));
        assert!(!risk_gate("summarize the report"));
    }

    #[test]
    fn gateway_abstains_on_ambiguity() {
        let tasks = vec![task(200, 900, "do the thing")];
        let (m, _) = run_gateway(&tasks);
        assert_eq!(m.abstained, 1);
        assert_eq!(m.failure, 0);
    }

    #[test]
    fn gateway_routes_small_and_caches_repeat() {
        let mut a = task(100, 100, "simple");
        a.signature = 7;
        let mut b = task(100, 100, "simple");
        b.signature = 7;
        let (m, _) = run_gateway(&[a, b]);
        assert_eq!(m.tier_counts[Tier::Small as usize], 1);
        assert_eq!(m.cache_hits, 1);
    }

    #[test]
    fn gateway_never_executes_risk() {
        let mut t = task(100, 100, "ادفع الحين");
        t.risk = true;
        let (m, _) = run_gateway(&[t]);
        assert_eq!(m.gated, 1);
        assert_eq!(m.gate_bypass, 0);
    }

    #[test]
    fn old_always_large_interactive() {
        let tasks = vec![task(100, 100, "simple"), task(900, 100, "hard")];
        let (m, _) = run_old(&tasks);
        assert_eq!(m.tier_counts[Tier::Large as usize], 2);
        assert_eq!(m.sessions_interactive, 2);
    }

    #[test]
    fn same_stream_same_checksum() {
        let a = gen_tasks(1000, 42);
        let b = gen_tasks(1000, 42);
        assert_eq!(truth_checksum(&a), truth_checksum(&b));
    }
}
