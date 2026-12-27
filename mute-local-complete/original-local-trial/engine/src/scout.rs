//! Original mechanisms inspired by scout batch 10; no copied code.
//! Context map, calibrated routing, namespace memory, progressive tools,
//! and a counting/splitting context packer. Standard library only.
use std::collections::{BTreeMap, HashMap, HashSet};

// ---------- 1. Context map: centrality under a hard budget ----------
#[derive(Clone, Debug)]
pub struct MapItem {
    pub id: String,
    pub text: String,
    pub refs: Vec<String>,
}

pub struct ContextMap {
    items: Vec<MapItem>,
    index: HashMap<String, usize>,
}
impl ContextMap {
    pub fn build(items: Vec<MapItem>) -> Self {
        let index = items
            .iter()
            .enumerate()
            .map(|(i, x)| (x.id.clone(), i))
            .collect();
        Self { items, index }
    }
    /// Personalised PageRank: mentioned items seed the walk; references
    /// spread score, so structurally central items outrank merely recent ones.
    pub fn ranked(&self, mentioned: &[&str]) -> Vec<(String, f64)> {
        let n = self.items.len();
        if n == 0 {
            return Vec::new();
        }
        let mut seed = vec![1.0 / n as f64; n];
        let hits: Vec<usize> = mentioned
            .iter()
            .filter_map(|m| self.index.get(*m).copied())
            .collect();
        if !hits.is_empty() {
            seed.iter_mut().for_each(|s| *s = 0.0);
            for i in hits {
                seed[i] = 1.0;
            }
            let sum: f64 = seed.iter().sum();
            seed.iter_mut().for_each(|s| *s /= sum);
        }
        let mut score = seed.clone();
        for _ in 0..40 {
            let mut next: Vec<f64> = seed.iter().map(|s| 0.15 * s).collect();
            for (i, item) in self.items.iter().enumerate() {
                let outs: Vec<usize> = item
                    .refs
                    .iter()
                    .filter_map(|r| self.index.get(r).copied())
                    .collect();
                if outs.is_empty() {
                    for (j, v) in next.iter_mut().enumerate() {
                        *v += 0.85 * score[i] * seed[j];
                    }
                } else {
                    let share = 0.85 * score[i] / outs.len() as f64;
                    for j in outs {
                        next[j] += share;
                    }
                }
            }
            score = next;
        }
        let mut out: Vec<(String, f64)> =
            self.items.iter().map(|x| x.id.clone()).zip(score).collect();
        out.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap().then(a.0.cmp(&b.0)));
        out
    }
    /// Pack ranked items into `byte_budget`; never exceeds it.
    pub fn pack(&self, mentioned: &[&str], byte_budget: usize) -> String {
        let mut out = String::new();
        for (id, _) in self.ranked(mentioned) {
            let item = &self.items[self.index[&id]];
            let row = format!(
                "{} {}\n",
                item.id,
                item.text.chars().take(160).collect::<String>()
            );
            if out.len() + row.len() > byte_budget {
                continue;
            }
            out.push_str(&row);
        }
        out
    }
}

// ---------- 2. Calibrated routing ----------
#[derive(Clone, Copy, Debug)]
pub struct Calibrator {
    pub a: f64,
    pub b: f64,
}
impl Calibrator {
    /// Fit Platt scaling p=sigmoid(a*score+b), p = P(cheap is enough).
    /// Regularised (L2 prior toward a=1,b=0) so separable samples cannot
    /// drive a/b to extremes and make every probability 0 or 1.
    /// Monotonic in score when a>0, so ranking never changes.
    pub fn fit(samples: &[(f64, bool)]) -> Self {
        if samples.is_empty() {
            return Self { a: 1.0, b: 0.0 };
        }
        let lambda = 2.0; // prior strength, in pseudo-samples
        let (mut best, mut best_loss) = (Self { a: 1.0, b: 0.0 }, f64::INFINITY);
        for ai in 1..=40 {
            for bi in -40..=40 {
                let c = Self {
                    a: ai as f64 / 4.0,
                    b: bi as f64 / 4.0,
                };
                let loss: f64 = samples
                    .iter()
                    .map(|(s, y)| {
                        let p = c.probability(*s).clamp(1e-9, 1.0 - 1e-9);
                        if *y {
                            -p.ln()
                        } else {
                            -(1.0 - p).ln()
                        }
                    })
                    .sum::<f64>()
                    + lambda * ((c.a - 1.0).powi(2) + c.b.powi(2));
                if loss < best_loss {
                    best_loss = loss;
                    best = c;
                }
            }
        }
        best
    }
    pub fn probability(&self, score: f64) -> f64 {
        1.0 / (1.0 + (-(self.a * score + self.b)).exp())
    }
    /// Brier score on labelled samples (lower is better; 0.25 = coin flip).
    pub fn brier(&self, samples: &[(f64, bool)]) -> f64 {
        if samples.is_empty() {
            return 0.0;
        }
        samples
            .iter()
            .map(|(s, y)| (self.probability(*s) - if *y { 1.0 } else { 0.0 }).powi(2))
            .sum::<f64>()
            / samples.len() as f64
    }
    /// Expected calibration error over 10 probability bins.
    pub fn ece(&self, samples: &[(f64, bool)]) -> f64 {
        if samples.is_empty() {
            return 0.0;
        }
        let mut bins = [(0usize, 0.0f64, 0.0f64); 10]; // n, sum p, sum y
        for (s, y) in samples {
            let p = self.probability(*s);
            let b = &mut bins[((p * 10.0) as usize).min(9)];
            b.0 += 1;
            b.1 += p;
            b.2 += if *y { 1.0 } else { 0.0 };
        }
        bins.iter()
            .filter(|b| b.0 > 0)
            .map(|b| (b.0 as f64 / samples.len() as f64) * ((b.1 - b.2) / b.0 as f64).abs())
            .sum()
    }
}

/// Uncertainty band [strong_below, cheap_at): inside it we abstain/escalate,
/// outside it the confident side wins. Selected on validation samples to
/// maximise correct routes subject to an abstention budget, instead of
/// hand-picked constants (the old fixed band abstained on 67.6%).
#[derive(Clone, Copy, Debug)]
pub struct Thresholds {
    pub cheap_at: f64,
    pub strong_below: f64,
}
impl Thresholds {
    pub fn select(cal: &Calibrator, samples: &[(f64, bool)], max_abstain_rate: f64) -> Self {
        let mut best = Self {
            cheap_at: 0.5,
            strong_below: 0.5,
        };
        let mut best_key = (usize::MIN, usize::MAX);
        for hi in 50..=95 {
            for lo in 5..=50 {
                let t = Self {
                    cheap_at: hi as f64 / 100.0,
                    strong_below: lo as f64 / 100.0,
                };
                let (mut correct, mut abstain) = (0usize, 0usize);
                for (s, y) in samples {
                    match t.route(cal.probability(*s)) {
                        CalibratedRoute::Cheap if *y => correct += 1,
                        CalibratedRoute::Strong if !*y => correct += 1,
                        CalibratedRoute::Abstain => abstain += 1,
                        _ => {}
                    }
                }
                if !samples.is_empty() && abstain as f64 / samples.len() as f64 > max_abstain_rate {
                    continue;
                }
                // Most correct wins; ties go to fewer abstentions.
                if correct > best_key.0 || (correct == best_key.0 && abstain < best_key.1) {
                    best_key = (correct, abstain);
                    best = t;
                }
            }
        }
        best
    }
    pub fn route(&self, p_cheap: f64) -> CalibratedRoute {
        if p_cheap >= self.cheap_at {
            CalibratedRoute::Cheap
        } else if p_cheap < self.strong_below {
            CalibratedRoute::Strong
        } else {
            CalibratedRoute::Abstain
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CalibratedRoute {
    Cheap,
    Strong,
    Abstain,
}
/// p = P(cheap is enough). Confident-cheap -> Cheap, confident-not-cheap
/// (low p) -> Strong, only the uncertain middle abstains. The previous
/// version inverted the low tail (low p -> Abstain, middle -> Strong),
/// which abstained on 67.6% of the 10,000 real-line tasks.
pub fn calibrated_route(
    cal: &Calibrator,
    score: f64,
    cheap_at: f64,
    strong_below: f64,
) -> (CalibratedRoute, f64) {
    let p = cal.probability(score);
    let t = Thresholds {
        cheap_at,
        strong_below,
    };
    (t.route(p), p)
}

// ---------- 3. Namespace memory ----------
#[derive(Clone, Debug)]
pub struct NsClaim {
    pub text: String,
    pub source: String,
    pub confidence: f64,
}
#[derive(Default)]
pub struct NamespaceMemory {
    store: BTreeMap<String, Vec<NsClaim>>,
}
impl NamespaceMemory {
    pub fn resolve(template: &str, vars: &[(&str, &str)]) -> Option<String> {
        let mut out = template.to_string();
        for (k, v) in vars {
            out = out.replace(&format!("{{{k}}}"), v);
        }
        if out.contains('{') || out.contains('}') || out.is_empty() {
            None
        } else {
            Some(out)
        }
    }
    pub fn put(&mut self, namespace: &str, claim: NsClaim) {
        self.store
            .entry(namespace.to_string())
            .or_default()
            .push(claim);
    }
    /// Search is hard-scoped: another namespace is never consulted.
    pub fn search(&self, namespace: &str, needle: &str, min_confidence: f64) -> Vec<&NsClaim> {
        self.store
            .get(namespace)
            .map(|v| {
                v.iter()
                    .filter(|c| {
                        c.confidence >= min_confidence
                            && c.text.to_lowercase().contains(&needle.to_lowercase())
                    })
                    .collect()
            })
            .unwrap_or_default()
    }
}

// ---------- 4. Progressive tool discovery ----------
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Behavior {
    ReadOnly,
    Destructive,
    Idempotent,
}
#[derive(Clone, Debug)]
pub struct ToolSpec {
    pub name: String,
    pub summary: String,
    pub schema: String,
    pub behavior: Behavior,
}
#[derive(Default)]
pub struct ToolRegistry {
    tools: Vec<ToolSpec>,
}
impl ToolRegistry {
    pub fn register(&mut self, tool: ToolSpec) {
        self.tools.push(tool);
    }
    /// Verb 1: names + behaviour tags only, no schemas in context.
    pub fn describe(&self) -> String {
        self.tools
            .iter()
            .map(|t| format!("{} {:?} {}\n", t.name, t.behavior, t.summary))
            .collect()
    }
    /// Verb 2: one schema, only when needed.
    pub fn inspect(&self, name: &str) -> Option<&str> {
        self.tools
            .iter()
            .find(|t| t.name == name)
            .map(|t| t.schema.as_str())
    }
    pub fn all_schemas_bytes(&self) -> usize {
        self.tools.iter().map(|t| t.schema.len()).sum()
    }
}

// ---------- 5. Counting packer: split, never truncate ----------
#[derive(Clone, Debug)]
pub struct PackItem {
    pub id: String,
    pub text: String,
}
#[derive(Clone, Debug)]
pub struct Pack {
    pub text: String,
    pub bytes: usize,
    pub est_tokens: usize,
}
pub fn est_tokens(text: &str) -> usize {
    text.chars().count().div_ceil(4)
}

/// Split items into packs of at most `byte_budget`. Oversize items are
/// chunked at char boundaries with continuation ids; nothing is dropped.
pub fn pack_split(items: &[PackItem], byte_budget: usize) -> Vec<Pack> {
    assert!(byte_budget >= 64, "budget too small for headers");
    let mut rows: Vec<String> = Vec::new();
    for item in items {
        let header = format!("[{}] ", item.id);
        let room = byte_budget - header.len() - 8;
        if item.text.len() <= room {
            rows.push(format!("{header}{}\n", item.text));
        } else {
            let mut rest = item.text.as_str();
            let mut part = 0usize;
            while !rest.is_empty() {
                let mut cut = room.min(rest.len());
                while cut > 0 && !rest.is_char_boundary(cut) {
                    cut -= 1;
                }
                if cut < rest.len() {
                    if let Some(sp) = rest[..cut].rfind(' ') {
                        if sp > room / 2 {
                            cut = sp + 1;
                        }
                    }
                }
                rows.push(format!("[{}#{part}] {}\n", item.id, &rest[..cut]));
                rest = &rest[cut..];
                part += 1;
            }
        }
    }
    let mut packs: Vec<String> = Vec::new();
    let mut cur = String::new();
    for row in rows {
        if !cur.is_empty() && cur.len() + row.len() > byte_budget {
            packs.push(std::mem::take(&mut cur));
        }
        cur.push_str(&row);
    }
    if !cur.is_empty() {
        packs.push(cur);
    }
    packs
        .into_iter()
        .map(|text| Pack {
            bytes: text.len(),
            est_tokens: est_tokens(&text),
            text,
        })
        .collect()
}

/// Distinct ids present in a pack text (for success checks).
pub fn pack_ids(text: &str) -> HashSet<String> {
    text.lines()
        .filter_map(|l| l.strip_prefix('['))
        .filter_map(|l| l.split(']').next())
        .map(|s| s.split('#').next().unwrap_or(s).to_string())
        .collect()
}
