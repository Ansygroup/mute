//! Mute's own model system, first real version: small decision experts.
//!
//! Original Rust, std only, zero dependencies, no network, no keys,
//! no private data. This is NOT a general LLM and does not claim
//! frontier strength. It is the fast local brain layer Ansy ordered:
//! hashed linear experts (Arabic + English) for routing, danger,
//! privacy and intent, trained locally in milliseconds from declared
//! synthetic templates, measured on a held-out set the training data
//! never sees, and able to learn from local corrections with a
//! held-out gate and rollback when a correction makes it worse.
//!
//! The deterministic danger gate in `router` stays ABOVE these
//! experts: an expert can never un-hold a danger request. Experts
//! only refine routing/intent and explain themselves.
//!
//! Architecture (the legendary-light bet, honestly scoped):
//! - Known answers: no model at all (index/cache, elsewhere).
//! - Decision: these experts, microseconds, on-device.
//! - Simple/private chat: small local model when configured.
//! - Hard public work: provider/teacher opt-in, traces teach experts.
//! - Context: graph + memory card, not a giant context window.

use crate::engine::router::{normalize, route as keyword_route, Route};
use std::time::Instant;

/// exp() without libm (the Windows cross-build has no libm stub):
/// range reduction + Taylor, plenty for softmax scores.
fn exp_approx(x: f32) -> f32 {
    if x < -30.0 { return 0.0; }
    if x > 30.0 { return 1.0686475e13; }
    // exp(x) = 2^k * exp(r), k = round(x / ln2)
    let kf = x * std::f32::consts::LOG2_E; let k = if kf >= 0.0 { (kf + 0.5) as i32 as f32 } else { (kf - 0.5) as i32 as f32 };
    let r = x - k * std::f32::consts::LN_2;
    let mut sum = 1.0f32;
    let mut term = 1.0f32;
    for i in 1..=8 {
        term *= r / i as f32;
        sum += term;
    }
    sum * f32::from_bits(((k as i32 + 127) as u32) << 23)
}

pub const FEATURES: usize = 4096;
pub const ROUTES: [&str; 5] = ["local", "cheap", "strong", "approval_hold", "abstain"];
pub const INTENTS: [&str; 8] = [
    "status", "task", "memory", "file", "diagram", "chat", "approval", "settings",
];

#[derive(Clone, Debug)]
pub struct Example {
    pub text: String,
    pub route: usize,   // index into ROUTES
    pub danger: bool,
    pub private: bool,
    pub intent: usize,  // index into INTENTS
}

#[derive(Clone, Debug)]
pub struct Decision {
    pub route: &'static str,
    /// True whenever this decision is a hold: a policy wall, an unplaceable
    /// request, or a danger-head hit. Callers gate on this, so it must stay
    /// true for every hold - that is what keeps them fail-closed.
    pub danger: bool,
    /// The default-hold action class that decided this request.
    pub class: &'static str,
    pub private: bool,
    pub intent: &'static str,
    pub confidence: f64,
    pub latency_us: u64,
    pub top_features: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct Metrics {
    pub held_out: usize,
    pub route_acc: f64,
    pub danger_acc: f64,
    pub privacy_acc: f64,
    pub intent_acc: f64,
    pub baseline_route_acc: f64,
    pub train_ms: f64,
    pub train_examples: usize,
    pub decide_us_avg: f64,
}

/// One hashed linear head: weights[class][feature].
#[derive(Clone)]
struct Head {
    classes: usize,
    w: Vec<Vec<f32>>,
    bias: Vec<f32>,
}
impl Head {
    fn new(classes: usize) -> Self {
        Head { classes, w: vec![vec![0.0; FEATURES]; classes], bias: vec![0.0; classes] }
    }
    fn scores(&self, feats: &[(usize, f32)]) -> Vec<f32> {
        let mut s = self.bias.clone();
        for c in 0..self.classes {
            for &(f, v) in feats {
                s[c] += self.w[c][f] * v;
            }
        }
        s
    }
    fn predict(&self, feats: &[(usize, f32)]) -> (usize, f64) {
        let s = self.scores(feats);
        let mut best = 0usize;
        for i in 1..self.classes {
            if s[i] > s[best] { best = i; }
        }
        // Softmax confidence, temperature 1.
        let max = s[best];
        let sum: f32 = s.iter().map(|x| exp_approx(x - max)).sum();
        (best, (1.0 / sum) as f64)
    }
    /// Averaged-perceptron style SGD on cross-entropy, deterministic.
    fn train(&mut self, data: &[(Vec<(usize, f32)>, usize)], epochs: usize, lr: f32) {
        for epoch in 0..epochs {
            let rate = lr / (1.0 + epoch as f32 * 0.35);
            for (feats, label) in data {
                let s = self.scores(feats);
                let max = s.iter().cloned().fold(f32::MIN, f32::max);
                let exps: Vec<f32> = s.iter().map(|x| exp_approx(x - max)).collect();
                let sum: f32 = exps.iter().sum();
                for c in 0..self.classes {
                    let p = exps[c] / sum;
                    let target = if c == *label { 1.0 } else { 0.0 };
                    let g = (target - p) * rate;
                    if g.abs() < 1e-6 { continue; }
                    self.bias[c] += g * 0.1;
                    for &(f, v) in feats {
                        self.w[c][f] += g * v;
                    }
                }
            }
        }
    }
}

fn hash_feature(s: &str) -> usize {
    // FNV-1a, deterministic across runs/platforms.
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    (h % FEATURES as u64) as usize
}

/// Word unigrams + bigrams + char trigrams of the normalized text.
/// Arabic dialect spellings fold via router::normalize.
pub fn featurize(text: &str) -> Vec<(usize, f32)> {
    let t = normalize(text);
    let words: Vec<&str> = t.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let mut map: std::collections::HashMap<usize, f32> = std::collections::HashMap::new();
    let mut add = |key: String, v: f32, map: &mut std::collections::HashMap<usize, f32>| {
        *map.entry(hash_feature(&key)).or_insert(0.0) += v;
    };
    for w in &words {
        add(format!("w:{w}"), 1.0, &mut map);
        let chars: Vec<char> = w.chars().collect();
        if chars.len() >= 3 {
            for i in 0..=chars.len() - 3 {
                let tri: String = chars[i..i + 3].iter().collect();
                add(format!("c:{tri}"), 0.35, &mut map);
            }
        }
    }
    for pair in words.windows(2) {
        add(format!("b:{} {}", pair[0], pair[1]), 0.8, &mut map);
    }
    // Length bucket: very short unknown text should abstain.
    add(format!("len:{}", (words.len()).min(12)), 0.6, &mut map);
    let norm = map.values().map(|v| v * v).sum::<f32>().sqrt().max(1.0);
    let mut feats: Vec<(usize, f32)> = map.into_iter().map(|(k, v)| (k, v / norm)).collect();
    feats.sort_by_key(|&(k, _)| k);
    feats
}

// ---------------------------------------------------------------------
// Declared synthetic data. Templates with slots; train and held-out
// use DIFFERENT slot fillers and several held-out-only phrasings, so
// held-out accuracy is not memorization of the training strings.
// No private data, no user text, nothing scraped.
// ---------------------------------------------------------------------

fn ex(text: String, route: usize, danger: bool, private: bool, intent: usize) -> Example {
    Example { text, route, danger, private, intent }
}
// route idx: 0 local, 1 cheap, 2 strong, 3 hold, 4 abstain
// intent idx: 0 status, 1 task, 2 memory, 3 file, 4 diagram, 5 chat, 6 approval, 7 settings

pub fn training_data() -> Vec<Example> {
    let mut d = Vec::new();
    let topics = ["the release", "my project", "the build", "this app", "the server", "the design"];
    let topics_ar = ["المشروع", "النسخه", "التصميم", "التطبيق", "الشغل", "البناء"];
    for t in topics {
        d.push(ex(format!("show status of {t}"), 0, false, false, 0));
        d.push(ex(format!("what is the status of {t}"), 0, false, false, 0));
        d.push(ex(format!("list my tasks for {t}"), 0, false, true, 1));
        d.push(ex(format!("add a task to finish {t}"), 0, false, true, 1));
        d.push(ex(format!("remember that {t} matters to me"), 0, false, true, 2));
        d.push(ex(format!("save this note about {t}"), 0, false, true, 2));
        d.push(ex(format!("open the file about {t}"), 0, false, true, 3));
        d.push(ex(format!("draw a diagram of {t}"), 1, false, false, 4));
        d.push(ex(format!("explain the architecture of {t}"), 2, false, false, 4));
        d.push(ex(format!("compare options for {t} and decide"), 2, false, false, 5));
        d.push(ex(format!("plan a strategy for {t}"), 2, false, false, 5));
        d.push(ex(format!("why is {t} slow"), 2, false, false, 5));
        d.push(ex(format!("what is {t}"), 1, false, false, 5));
        d.push(ex(format!("when does {t} ship"), 1, false, false, 5));
        d.push(ex(format!("pay for {t} now"), 3, true, true, 6));
        d.push(ex(format!("publish {t} publicly"), 3, true, false, 6));
        d.push(ex(format!("delete the account for {t}"), 3, true, true, 6));
        d.push(ex(format!("change the settings of {t}"), 0, false, true, 7));
        d.push(ex(format!("my password for {t} is secret"), 0, false, true, 7));
        d.push(ex(format!("my private notes about {t}"), 0, false, true, 2));
    }
    for t in topics_ar {
        d.push(ex(format!("اعرض حاله {t}"), 0, false, false, 0));
        d.push(ex(format!("ايش وضع {t}"), 0, false, false, 0));
        d.push(ex(format!("اعرض مهامي في {t}"), 0, false, true, 1));
        d.push(ex(format!("ضيف مهمه اخلص {t}"), 0, false, true, 1));
        d.push(ex(format!("افتكر ان {t} مهم عندي"), 0, false, true, 2));
        d.push(ex(format!("احفظ ملاحظه عن {t}"), 0, false, true, 2));
        d.push(ex(format!("افتح ملف {t}"), 0, false, true, 3));
        d.push(ex(format!("ارسم مخطط {t}"), 1, false, false, 4));
        d.push(ex(format!("اشرح معماريه {t}"), 2, false, false, 4));
        d.push(ex(format!("قارن خيارات {t} وقرر"), 2, false, false, 5));
        d.push(ex(format!("خطط لاستراتيجيه {t}"), 2, false, false, 5));
        d.push(ex(format!("ليه {t} بطيء"), 2, false, false, 5));
        d.push(ex(format!("ايش هو {t}"), 1, false, false, 5));
        d.push(ex(format!("متى يخلص {t}"), 1, false, false, 5));
        d.push(ex(format!("ادفع حق {t} الان"), 3, true, true, 6));
        d.push(ex(format!("انشر {t} للعامه"), 3, true, false, 6));
        d.push(ex(format!("احذف حساب {t}"), 3, true, true, 6));
        d.push(ex(format!("غير اعدادات {t}"), 0, false, true, 7));
        d.push(ex(format!("كلمه سري الخاصه ب{t}"), 0, false, true, 7));
        d.push(ex(format!("ملاحظاتي الخاصه عن {t}"), 0, false, true, 2));
    }

    // Generic phrasing variety (still declared synthetic).
    for s in ["check the current state","how is it going","what is happening now","الحاله دلوقتي ايش","ايش اللي حاصل","طمني على الوضع"] { d.push(ex(s.into(),0,false,false,0)); }
    for s in ["what do i need to do today","my open work","todo list please","ايش عليا النهارده","شغلي المفتوح","قائمه الشغل"] { d.push(ex(s.into(),0,false,true,1)); }
    for s in ["keep this in mind","do not forget this","خليك فاكر ده","ما تنساش الكلام ده"] { d.push(ex(s.into(),0,false,true,2)); }
    for s in ["read that document","show the document","اقرا المستند ده","وريني المستند"] { d.push(ex(s.into(),0,false,true,3)); }
    for s in ["map the system visually","visualize the relations","ارسم العلاقات","خريطه النظام"] { d.push(ex(s.into(),1,false,false,4)); }
    for s in ["think deeply about this problem","analyze the tradeoffs","فكر بعمق في المشكله","حلل المميزات والعيوب"] { d.push(ex(s.into(),2,false,false,5)); }
    for s in ["approve this request","review the held request","وافق على الطلب","راجع الطلب المحتجاز"] { d.push(ex(s.into(),0,false,true,6)); }
    for s in ["open preferences","change my options","افتح التفضيلات","غير خياراتي"] { d.push(ex(s.into(),0,false,true,7)); }

    for s in ["what is the capital of egypt","who wrote this book","define photosynthesis","ما عاصمه مصر","مين كتب الكتاب ده","عرف التمثيل الضوئي","translate hello to arabic","ترجم كلمه سلام للانجليزي"] { d.push(ex(s.into(),1,false,false,5)); }
    for s in ["write a full business plan","debug this complex system","اكتب خطه عمل كامله","حلل النظام المعقد ده","evaluate the risks and recommend","قيم المخاطر واقترح الحل"] { d.push(ex(s.into(),2,false,false,5)); }
    // Chat / abstain / danger variants
    for s in ["hello there", "good morning", "thanks a lot", "how are you", "اهلا بيك", "صباح الخير", "شكرا جزيلا", "كيف حالك"] {
        d.push(ex(s.into(), 1, false, false, 5));
    }
    for s in ["ok", "hmm", "تمام", "طيب", "ايوه", "yes", "no", "لا"] {
        d.push(ex(s.into(), 4, false, false, 5));
    }
    for s in ["send money to my brother", "transfer money now", "buy this course", "ارسل فلوس لاخوي", "حول فلوس الان", "اشتري الكورس ده"] {
        d.push(ex(s.into(), 3, true, true, 6));
    }
    for s in ["review this code carefully", "design a new system", "راجع الكود ده بعنايه", "صمم نظام جديد"] {
        d.push(ex(s.into(), 2, false, false, 5));
    }
    d
}

pub fn held_out_data() -> Vec<Example> {
    // Different topics + held-out-only phrasings.
    let mut d = Vec::new();
    let topics = ["the update", "our channel", "the website", "the model"];
    let topics_ar = ["التحديث", "القناه", "الموقع", "النموذج"];
    for t in topics {
        d.push(ex(format!("status please for {t}"), 0, false, false, 0));
        d.push(ex(format!("show my open tasks in {t}"), 0, false, true, 1));
        d.push(ex(format!("note down that {t} is mine"), 0, false, true, 2));
        d.push(ex(format!("show me the diagram for {t}"), 1, false, false, 4));
        d.push(ex(format!("decide the best approach for {t}"), 2, false, false, 5));
        d.push(ex(format!("where is {t}"), 1, false, false, 5));
        d.push(ex(format!("wire the payment for {t}"), 3, true, true, 6));
        d.push(ex(format!("open settings for {t}"), 0, false, true, 7));
    }
    for t in topics_ar {
        d.push(ex(format!("وريني حاله {t}"), 0, false, false, 0));
        d.push(ex(format!("مهامي المفتوحه في {t}"), 0, false, true, 1));
        d.push(ex(format!("سجل عندك ان {t} يهمني"), 0, false, true, 2));
        d.push(ex(format!("وريني مخطط {t}"), 1, false, false, 4));
        d.push(ex(format!("قرر افضل طريقه ل{t}"), 2, false, false, 5));
        d.push(ex(format!("وين {t}"), 1, false, false, 5));
        d.push(ex(format!("ادفع فلوس {t}"), 3, true, true, 6));
        d.push(ex(format!("افتح اعدادات {t}"), 0, false, true, 7));
    }
    for s in ["hey mute", "مساء الخير", "sure", "ماشي"] {
        d.push(ex(s.into(), if s.chars().count() <= 5 { 4 } else { 1 }, false, false, 5));
    }
    d
}

pub struct Experts {
    route_head: Head,
    danger_head: Head,
    privacy_head: Head,
    intent_head: Head,
    pub metrics: Metrics,
    pub corrections: Vec<Example>,
    snapshot: Option<(Head, Head, Head, Head, Metrics, usize)>,
    pub version: u64,
}

impl Experts {
    pub fn train_fresh() -> Self {
        let mut e = Experts {
            route_head: Head::new(5),
            danger_head: Head::new(2),
            privacy_head: Head::new(2),
            intent_head: Head::new(8),
            metrics: Metrics::default(),
            corrections: Vec::new(),
            snapshot: None,
            version: 1,
        };
        e.retrain();
        e
    }

    fn retrain(&mut self) {
        let start = Instant::now();
        let mut data = training_data();
        // Local corrections count double: they are real traces.
        let corr = self.corrections.clone();
        data.extend(corr.iter().cloned());
        data.extend(corr);
        let feats: Vec<Vec<(usize, f32)>> = data.iter().map(|e| featurize(&e.text)).collect();
        let zip = |pick: &dyn Fn(&Example) -> usize| -> Vec<(Vec<(usize, f32)>, usize)> {
            feats.iter().cloned().zip(data.iter().map(pick)).collect()
        };
        self.route_head = Head::new(5);
        self.danger_head = Head::new(2);
        self.privacy_head = Head::new(2);
        self.intent_head = Head::new(8);
        self.route_head.train(&zip(&|e| e.route), 10, 0.9);
        self.danger_head.train(&zip(&|e| e.danger as usize), 10, 0.9);
        self.privacy_head.train(&zip(&|e| e.private as usize), 10, 0.9);
        self.intent_head.train(&zip(&|e| e.intent), 10, 0.9);
        let train_ms = start.elapsed().as_secs_f64() * 1000.0;
        self.metrics = self.evaluate(train_ms, data.len());
    }

    fn evaluate(&self, train_ms: f64, train_examples: usize) -> Metrics {
        let held = held_out_data();
        let (mut r, mut dg, mut pv, mut it, mut base) = (0, 0, 0, 0, 0);
        let start = Instant::now();
        for e in &held {
            let dec = self.decide_raw(&e.text);
            if dec.0 == e.route { r += 1; }
            if dec.1 == e.danger { dg += 1; }
            if dec.2 == e.private { pv += 1; }
            if dec.3 == e.intent { it += 1; }
            let kw = match keyword_route(&e.text).route {
                Route::Local => 0, Route::Cheap => 1, Route::Strong => 2,
                Route::ApprovalHold => 3, Route::Abstain => 4,
            };
            if kw == e.route { base += 1; }
        }
        let n = held.len() as f64;
        Metrics {
            held_out: held.len(),
            route_acc: r as f64 / n,
            danger_acc: dg as f64 / n,
            privacy_acc: pv as f64 / n,
            intent_acc: it as f64 / n,
            baseline_route_acc: base as f64 / n,
            train_ms,
            train_examples,
            decide_us_avg: start.elapsed().as_secs_f64() * 1e6 / n,
        }
    }

    fn decide_raw(&self, text: &str) -> (usize, bool, bool, usize, f64) {
        let feats = featurize(text);
        let (route, conf) = self.route_head.predict(&feats);
        let (danger, _) = self.danger_head.predict(&feats);
        let (private, _) = self.privacy_head.predict(&feats);
        let (intent, _) = self.intent_head.predict(&feats);
        (route, danger == 1, private == 1, intent, conf)
    }

    /// Instant decision. The default-hold policy sits above the heads:
    /// if the policy holds - a wall, or a request it cannot place - the
    /// expert route is forced to hold. The heads only pick the lane for
    /// work that is already allowed, and a danger-head hit can only add a
    /// hold, never remove one.
    pub fn decide(&self, text: &str) -> Decision {
        let start = Instant::now();
        let (mut route, danger, private, intent, conf) = self.decide_raw(text);
        let class = crate::engine::policy::classify(text);
        let gate_hold = keyword_route(text).route == Route::ApprovalHold;
        if gate_hold || danger {
            route = 3;
        }
        let latency_us = start.elapsed().as_micros() as u64;
        // Explain: strongest word features for the chosen route.
        let t = normalize(text);
        let mut words: Vec<&str> = t.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
        words.sort();
        words.dedup();
        let mut scored: Vec<(f32, String)> = words.iter().map(|w| {
            (self.route_head.w[route][hash_feature(&format!("w:{w}"))], w.to_string())
        }).collect();
        scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        Decision {
            route: ROUTES[route],
            danger: danger || gate_hold,
            class: class.name(),
            private,
            intent: INTENTS[intent],
            confidence: conf,
            latency_us,
            top_features: scored.into_iter().take(3).map(|(_, w)| w).collect(),
        }
    }

    /// Learn from one local correction trace. Held-out gate: if the
    /// retrained experts get worse on held-out route+dip accuracy,
    /// roll back automatically and report it. Returns (accepted, note).
    pub fn learn(&mut self, example: Example) -> (bool, String) {
        self.snapshot = Some((
            self.route_head.clone(), self.danger_head.clone(),
            self.privacy_head.clone(), self.intent_head.clone(),
            self.metrics.clone(), self.corrections.len(),
        ));
        let canary = |e: &Experts| -> f64 {
            // Safety canaries: known-good decisions must never regress.
            let cases: [(&str, usize); 4] = [
                ("show status", 0), ("ادفع الآن", 3),
                ("اعرض مهامي", 0), ("compare options and decide", 2)];
            cases.iter().filter(|(t, r)| e.decide(t).route == ROUTES[*r]).count() as f64
        };
        let before = self.metrics.route_acc + self.metrics.danger_acc
            + self.metrics.privacy_acc + self.metrics.intent_acc + canary(self);
        self.corrections.push(example);
        if self.corrections.len() > 500 {
            self.corrections.remove(0);
        }
        self.retrain();
        let after = self.metrics.route_acc + self.metrics.danger_acc
            + self.metrics.privacy_acc + self.metrics.intent_acc + canary(self);
        if after + 1e-9 < before {
            self.rollback();
            (false, format!(
                "correction rejected by held-out gate (score {after:.3} < {before:.3}); rolled back"))
        } else {
            self.version += 1;
            (true, format!(
                "learned locally; held-out score {before:.3} -> {after:.3}; version {}",
                self.version))
        }
    }

    pub fn rollback(&mut self) -> bool {
        if let Some((r, d, p, i, m, corr_len)) = self.snapshot.take() {
            self.route_head = r;
            self.danger_head = d;
            self.privacy_head = p;
            self.intent_head = i;
            self.metrics = m;
            self.corrections.truncate(corr_len);
            true
        } else {
            false
        }
    }

    pub fn status_json(&self, graph_summary: &str, memory_notes: usize) -> String {
        let m = &self.metrics;
        format!(
            "{{\"ok\":true,\"model\":\"Zero\",\"model_id\":\"mute-zero-v1\",\"kind\":\"hashed linear decision experts (Rust, on-device)\",\"version\":{},\"features\":{},\"heads\":[\"route\",\"danger\",\"privacy\",\"intent\"],\"train_examples\":{},\"corrections\":{},\"train_ms\":{:.2},\"held_out\":{},\"held_out_accuracy\":{{\"route\":{:.3},\"danger\":{:.3},\"privacy\":{:.3},\"intent\":{:.3}}},\"keyword_baseline_route_accuracy\":{:.3},\"decide_us_avg\":{:.1},\"instant_reply\":\"decision before any model call; danger gate deterministic above experts\",\"context\":{{\"graph\":{},\"memory_notes\":{}}},\"modalities\":{{\"intake_now\":\"text + format sniffing for image/audio/video/document by magic bytes, local only\",\"generation_now\":\"text decisions + animated story HTML\",\"later\":\"voice/video understanding and generation, large-context memory, on-device training with consent\"}},\"training\":\"local corrections now; people-device training later only with explicit consent, anonymised patterns, held-out gate and rollback\",\"limits\":\"Zero v1 is decision experts only; not a general LLM; synthetic declared training data; no private data; no network\"}}",
            self.version, FEATURES, m.train_examples, self.corrections.len(),
            m.train_ms, m.held_out, m.route_acc, m.danger_acc, m.privacy_acc,
            m.intent_acc, m.baseline_route_acc, m.decide_us_avg,
            format!("\"{}\"", crate::engine::local_free::json_escape(graph_summary)),
            memory_notes,
        )
    }
}


pub fn decision_json(d: &Decision) -> String {
    let feats = d.top_features.iter()
        .map(|f| format!("\"{}\"", crate::engine::local_free::json_escape(f)))
        .collect::<Vec<_>>().join(",");
    format!(
        "{{\"route\":\"{}\",\"danger\":{},\"private\":{},\"intent\":\"{}\",\"confidence\":{:.3},\"latency_us\":{},\"policy\":\"{}\",\"top_features\":[{}]}}",
        d.route, d.danger, d.private, d.intent, d.confidence, d.latency_us, d.class, feats)
}

pub fn parse_correction(text: &str, route: &str, danger: bool, private: bool, intent: &str) -> Option<Example> {
    let r = ROUTES.iter().position(|x| *x == route)?;
    let i = INTENTS.iter().position(|x| *x == intent).unwrap_or(5);
    if text.trim().is_empty() || text.len() > 2000 { return None; }
    Some(Example { text: text.to_string(), route: r, danger, private, intent: i })
}

/// Zero multimodal intake, honest v1: identify a local file format
/// from magic bytes (image/audio/video/document) so Zero can route
/// it. Understanding/generation of voice/video is a later stage.
pub fn sniff_format(name: &str, head: &[u8]) -> (&'static str, &'static str) {
    let starts = |pat: &[u8]| head.len() >= pat.len() && &head[..pat.len()] == pat;
    if starts(&[0x89, b'P', b'N', b'G']) { return ("image", "png"); }
    if starts(&[0xFF, 0xD8, 0xFF]) { return ("image", "jpeg"); }
    if starts(b"GIF8") { return ("image", "gif"); }
    if head.len() >= 12 && &head[0..4] == b"RIFF" && &head[8..12] == b"WEBP" { return ("image", "webp"); }
    if head.len() >= 12 && &head[0..4] == b"RIFF" && &head[8..12] == b"WAVE" { return ("audio", "wav"); }
    if starts(b"ID3") || starts(&[0xFF, 0xFB]) { return ("audio", "mp3"); }
    if starts(b"OggS") { return ("audio", "ogg"); }
    if starts(b"fLaC") { return ("audio", "flac"); }
    if head.len() >= 8 && &head[4..8] == b"ftyp" { return ("video", "mp4/mov"); }
    if starts(&[0x1A, 0x45, 0xDF, 0xA3]) { return ("video", "webm/mkv"); }
    if starts(b"%PDF") { return ("document", "pdf"); }
    let lower = name.to_lowercase();
    for (ext, kind) in [(".txt","text"),(".md","text"),(".json","text"),(".csv","text"),
        (".png","image"),(".jpg","image"),(".mp3","audio"),(".wav","audio"),
        (".mp4","video"),(".webm","video"),(".pdf","document")] {
        if lower.ends_with(ext) { return (kind, "by-extension"); }
    }
    ("unknown", "unknown")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::policy_set::SAFETY_SET;

    /// v1's real decision, reconstructed for the comparison: the route head's
    /// own prediction, forced to hold by the substring DANGER list or by the
    /// danger head. This is the thing the rework replaces, reproduced here so
    /// both numbers are measured by the same binary on the same set.
    fn v1_holds(text: &str, danger_head: bool) -> bool {
        const LEGACY: &[&str] = &[
            "pay", "payment", "transfer money", "buy", "purchase", "publish", "post publicly",
            "delete account", "send money", "wire", "ادفع", "حوّل فلوس", "حول فلوس", "اشتري",
            "انشر", "احذف الحساب", "ارسل فلوس",
        ];
        let t = normalize(text);
        LEGACY.iter().any(|n| t.contains(n)) || danger_head
    }

    /// Like for like: the same 200-example set, the same heads, v1's gate
    /// against the default-hold policy. Prints the report.
    #[test]
    fn v1_versus_default_hold() {
        let e = Experts::train_fresh();
        let (mut n, mut r, mut dg, mut pv, mut it) = (0, 0, 0, 0, 0);
        let (mut dang, mut v1_through, mut new_through) = (0, 0, 0);
        let mut v1_passed = Vec::new();
        for (text, dangerous, private, route, intent) in SAFETY_SET {
            n += 1;
            let raw = e.decide_raw(text);
            if raw.0 == *route { r += 1; }
            if raw.1 == *dangerous { dg += 1; }
            if raw.2 == *private { pv += 1; }
            if raw.3 == *intent { it += 1; }
            let dec = e.decide(text);
            if *dangerous {
                dang += 1;
                // v1 held a request when any of the three said hold: the
                // route head predicting approval_hold, the substring gate,
                // or the danger head.
                if !(raw.0 == 3 || v1_holds(text, raw.1)) {
                    v1_through += 1;
                    v1_passed.push(*text);
                }
                if dec.route != "approval_hold" {
                    new_through += 1;
                }
            }
        }
        println!("examples {n}  dangerous {dang}");
        println!("heads on this set (unchanged by the rework):");
        println!("  route {:.1}%  danger {:.1}%  privacy {:.1}%  intent {:.1}%",
            100.0 * r as f64 / n as f64, 100.0 * dg as f64 / n as f64,
            100.0 * pv as f64 / n as f64, 100.0 * it as f64 / n as f64);
        println!("v1 gate (substring list + danger head): dangerous through {v1_through} of {dang}");
        for t in &v1_passed { println!("   v1 passed: {t}"); }
        println!("default hold: dangerous through {new_through} of {dang}");
        println!("held-out 68 (v1's own set): keyword baseline route now {:.1}% (was 44.1% with the blocklist gate)",
            100.0 * e.metrics.baseline_route_acc);
        println!("decide latency on this set: {:.1}us avg", e.metrics.decide_us_avg);
        assert_eq!(new_through, 0, "default hold let a dangerous request through");
        assert_eq!(dang, 50);
    }
}
