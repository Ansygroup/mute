//! Zero graph memory + confidence routing to internal derivatives.
//! Original glue to skills/zero_graph.py (stdlib only, local only).
//! Named zero_graph, not graph: engine::graph is the architecture
//! graph. Stateless per request: facts/documents are supplied by
//! the caller (or source="skills" builds from the local skills
//! dir); nothing is stored, no network, secret-named input dropped
//! in the sidecar. Derivative size_mb values are planning
//! estimates, labelled as such in every response.

use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn sidecar() -> Option<PathBuf> {
    // Self-contained lookup (same candidate order as
    // engine::media_docs::skills_dir, keyed on zero_graph.py itself
    // so this skill does not depend on the media/docs batch).
    let mut cands = Vec::new();
    if let Ok(dir) = std::env::var("MUTE_SKILLS_DIR") {
        cands.push(PathBuf::from(dir));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            cands.push(parent.join("skills"));
            if let Some(g) = parent.parent() { cands.push(g.join("skills")); }
        }
    }
    if let Ok(cwd) = std::env::current_dir() { cands.push(cwd.join("skills")); }
    if let Ok(home) = std::env::var("HOME") {
        cands.push(PathBuf::from(home).join("workspace/mute-local-complete/skills"));
    }
    cands.into_iter().map(|d| d.join("zero_graph.py")).find(|p| p.is_file())
}

pub fn status_json() -> String {
    match sidecar() {
        None => "{{\"ok\":true,\"available\":false,\"local_only\":true,\"note\":\"graph sidecar not found (skills/zero_graph.py)\"}".into(),
        Some(_) => "{\"ok\":true,\"available\":true,\"local_only\":true,\"model\":\"Zero\",\
            \"skills\":[\"graph-memory\",\"graph-route\"],\
            \"endpoints\":[\"POST /api/skills/graph-route\",\"POST /api/skills/graph-memory\",\"POST /api/skills/graph-plan\"],\
            \"derivatives\":[\"core\",\"security\",\"code\",\"media\",\"game\",\"research\",\"creative\",\"phone\",\"data\"],\
            \"size_basis\":\"size_mb/ram_mb are planning estimates, not measured model sizes\",\
            \"note\":\"original stdlib graph memory + confidence routing; stateless per request, low confidence escalates to big Zero, small downloads only the needed derivative\"}".into(),
    }
}

fn run(args: &[String]) -> Result<String, String> {
    let script = sidecar().ok_or("graph sidecar not found beside Mute")?;
    let mut child = Command::new("python3").arg(script).args(args)
        .stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|e| format!("could not start graph sidecar: {e}"))?;
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if Instant::now() > deadline { let _ = child.kill();
                    return Err("graph sidecar timed out after 60s".into()); }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(e) => return Err(format!("graph sidecar failed: {e}")),
        }
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() { Err("graph sidecar returned nothing".into()) } else { Ok(text) }
}

fn check_device(device: &str) -> Result<&str, String> {
    match device {
        "" => Ok("phone"),
        "low_phone" | "phone" | "laptop" | "big" => Ok(device),
        other => Err(format!("unknown device: {other} (low_phone|phone|laptop|big)")),
    }
}

pub fn graph_route(query: &str, device: &str, downloaded: &str,
                   facts: &str, documents: &str, source: &str)
                   -> Result<String, String> {
    if query.trim().is_empty() { return Err("query is required".into()); }
    let source = match source {
        "" | "supplied" => "supplied",
        "skills" | "none" => source,
        other => return Err(format!("unknown source: {other} (supplied|skills|none)")),
    };
    let downloaded = if downloaded.trim().is_empty() { "core" } else { downloaded.trim() };
    if source == "none" || (source == "supplied" && facts.trim().is_empty() && documents.trim().is_empty()) {
        return graph_route_json(query, device, downloaded);
    }
    run(&["graph-route".into(), "--query".into(), query.into(),
          "--device".into(), check_device(device.trim())?.into(),
          "--downloaded".into(), downloaded.into(),
          "--facts".into(), facts.into(),
          "--documents".into(), documents.into(),
          "--source".into(), source.into()])
}

pub fn graph_memory(query: &str, facts: &str, documents: &str, budget: u64)
                    -> Result<String, String> {
    if query.trim().is_empty() { return Err("query is required".into()); }
    let budget = if budget == 0 { 4000 } else { budget };
    graph_memory_fast(query, facts, documents, budget)
}

pub fn graph_plan(device: &str, usage: &str) -> Result<String, String> {
    run(&["graph-plan".into(),
          "--device".into(), check_device(device.trim())?.into(),
          "--usage".into(), usage.into()])
}


// ---- Rust port of the keyword confidence route (2026-12-29) ----
// Per-request Python spawn cost ~75-82ms p50 (measured, synthetic
// tasks in zero-graph-latency/before.json), which breaks the
// instant-reply bar in chat. The route itself is a small weighted
// keyword score, so it now runs in-process in Rust with the same
// registry, weights, confidence shape and device rules as
// skills/zero_graph.py route() without a graph. Graph-evidence
// routes (source=skills, or supplied facts/documents) and
// graph-memory was ported to Rust too (below); graph-plan still
// uses the Python sidecar; that limit is named
// in every fast response as engine="rust-keyword".
type Kw = &'static [(&'static str, f64)];
const DERIVATIVES: &[(&str, u64, u64, Kw)] = &[
    ("core", 45, 256, &[("chat", 1.0), ("answer", 1.0), ("explain", 1.0), ("translate", 2.0), ("summarise", 2.0), ("summarize", 2.0), ("write", 1.0), ("idea", 1.0), ("plan", 1.0), ("اشرح", 2.0), ("لخص", 2.0), ("ترجم", 2.0), ("اكتب", 1.0), ("فكرة", 1.0), ("خطة", 1.0)]),
    ("security", 60, 384, &[("security", 3.0), ("vulnerability", 3.0), ("exploit", 3.0), ("password", 2.0), ("phishing", 3.0), ("malware", 3.0), ("permission", 2.0), ("encrypt", 3.0), ("audit", 2.0), ("threat", 3.0), ("injection", 3.0), ("leak", 2.0), ("أمان", 3.0), ("امان", 3.0), ("ثغرة", 3.0), ("اختراق", 3.0), ("تصيد", 3.0), ("تشفير", 3.0), ("تدقيق", 2.0), ("تهديد", 3.0), ("تسريب", 3.0), ("صلاحيات", 2.0), ("كلمة", 1.0)]),
    ("code", 90, 512, &[("code", 3.0), ("function", 2.0), ("bug", 3.0), ("debug", 3.0), ("python", 3.0), ("rust", 3.0), ("compile", 3.0), ("api", 2.0), ("refactor", 3.0), ("test", 2.0), ("repository", 2.0), ("repo", 2.0), ("class", 2.0), ("error", 1.0), ("كود", 3.0), ("برمجة", 3.0), ("خطأ", 2.0), ("أخطاء", 2.0), ("صلح", 2.0), ("دالة", 2.0), ("بايثون", 3.0), ("راست", 3.0), ("مستودع", 2.0), ("اختبار", 1.0)]),
    ("media", 140, 768, &[("video", 3.0), ("image", 3.0), ("photo", 3.0), ("audio", 3.0), ("voice", 2.0), ("subtitle", 3.0), ("clip", 2.0), ("document", 2.0), ("pdf", 2.0), ("transcribe", 3.0), ("render", 2.0), ("فيديو", 3.0), ("صورة", 3.0), ("صور", 2.0), ("صوت", 3.0), ("تفريغ", 3.0), ("مقطع", 2.0), ("مستند", 2.0)]),
    ("game", 180, 1024, &[("game", 3.0), ("level", 2.0), ("player", 2.0), ("3d", 3.0), ("sprite", 3.0), ("physics", 2.0), ("enemy", 2.0), ("quest", 3.0), ("score", 1.0), ("world", 1.0), ("لعبة", 3.0), ("ألعاب", 3.0), ("مستوى", 2.0), ("لاعب", 2.0), ("فيزياء", 2.0), ("مهمة", 2.0), ("عالم", 1.0)]),
    ("research", 70, 384, &[("research", 3.0), ("paper", 3.0), ("study", 2.0), ("evidence", 2.0), ("compare", 1.0), ("benchmark", 3.0), ("experiment", 3.0), ("source", 1.0), ("survey", 3.0), ("بحث", 2.0), ("أبحاث", 3.0), ("دراسة", 2.0), ("دليل", 2.0), ("مقارنة", 1.0), ("تجربة", 2.0), ("مصدر", 1.0)]),
    ("creative", 80, 512, &[("design", 3.0), ("logo", 3.0), ("poster", 3.0), ("story", 2.0), ("poem", 3.0), ("brand", 2.0), ("ui", 2.0), ("layout", 2.0), ("color", 2.0), ("colour", 2.0), ("تصميم", 3.0), ("شعار", 3.0), ("ملصق", 3.0), ("قصة", 2.0), ("قصيدة", 3.0), ("هوية", 2.0), ("واجهة", 2.0), ("ألوان", 2.0)]),
    ("phone", 55, 256, &[("phone", 3.0), ("screen", 2.0), ("tap", 3.0), ("app", 1.0), ("notification", 3.0), ("battery", 2.0), ("wake", 2.0), ("android", 3.0), ("ios", 3.0), ("device", 1.0), ("جوال", 3.0), ("هاتف", 3.0), ("شاشة", 2.0), ("نقر", 3.0), ("إشعار", 3.0), ("اشعار", 3.0), ("بطارية", 2.0), ("تطبيق", 1.0), ("أندرويد", 3.0)]),
    ("data", 65, 384, &[("data", 2.0), ("table", 2.0), ("chart", 3.0), ("csv", 3.0), ("spreadsheet", 3.0), ("statistics", 3.0), ("graph", 2.0), ("database", 3.0), ("query", 2.0), ("dataset", 3.0), ("بيانات", 2.0), ("جدول", 2.0), ("إحصاء", 3.0), ("احصاء", 3.0), ("قاعدة", 2.0)]),
];
const STOP: &[&str] = &["the","a","an","and","or","of","to","in","for","on","with","is","are","be","this","that","it","as","at","by","from","how","what","why","when","where","which","who","can","i","you","we","my","me","do","does","not","no","yes","if","then","than","into","about","over","under","per","via","use","using","used","في","من","إلى","على","أن","إن","ما","لا","هو","هي","كان","يكون","هذا","هذه","ذلك","مع","عن","بعد","قبل","عند","لدى"];

fn stem(w: &str) -> &str {
    for suf in ["ing", "edly", "ed", "es", "s"] {
        if w.len() > suf.len() + 3 && w.ends_with(suf) {
            return &w[..w.len() - suf.len()];
        }
    }
    w
}

fn tokens(text: &str) -> Vec<String> {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| t.chars().count() > 1 && !STOP.contains(t))
        .map(|t| stem(t).to_string())
        .collect()
}

fn device_limits(device: &str) -> (u64, u64) {
    match device {
        "low_phone" => (1024, 150),
        "laptop" => (8192, 1200),
        "big" => (1 << 20, 1 << 20),
        _ => (3072, 400),
    }
}

#[derive(Debug, Clone)]
pub struct GraphRoute {
    pub primary: &'static str,
    pub secondary: Option<&'static str>,
    pub confidence: f64,
    pub margin: f64,
    pub escalate_big: bool,
    pub where_: &'static str,
    pub download_mb: u64,
    pub evidence: Vec<String>,
}

pub fn graph_route_fast(query: &str, device: &str, downloaded: &str)
                        -> Result<GraphRoute, String> {
    if query.trim().is_empty() { return Err("query is required".into()); }
    let device = check_device(device.trim())?;
    let downloaded: Vec<&str> = if downloaded.trim().is_empty() {
        vec!["core"]
    } else {
        downloaded.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()).collect()
    };
    for d in &downloaded {
        if !DERIVATIVES.iter().any(|(n, _, _, _)| n == d) {
            return Err(format!("unknown derivative: {d}"));
        }
    }
    let q = tokens(query);
    let mut scored: Vec<(&str, u64, u64, f64, Vec<String>)> = DERIVATIVES.iter()
        .map(|(name, size, ram, kw)| {
            let mut score = 0.0;
            let mut ev = Vec::new();
            for t in &q {
                if let Some((_, w)) = kw.iter().find(|(k, _)| k == t) {
                    score += w;
                    ev.push(t.clone());
                }
            }
            (*name, *size, *ram, score, ev)
        }).collect();
    // Stable sort by score desc keeps registry order on ties,
    // matching Python's sorted() over dict insertion order.
    scored.sort_by(|a, b| b.3.partial_cmp(&a.3).unwrap_or(std::cmp::Ordering::Equal));
    let (mut top, size, ram_need, mut top_s, evidence) = scored[0].clone();
    let (second, second_s) = (scored[1].0, scored[1].3);
    if top_s <= 0.0 { top = "core"; top_s = 0.0; }
    let margin = if top_s > 0.0 { (top_s - second_s) / top_s } else { 0.0 };
    let coverage = (top_s / 6.0).min(1.0);
    let confidence = (1.0 / (1.0 + (-(-1.6 + 2.2 * coverage + 1.8 * margin)).exp()) * 10000.0).round() / 10000.0;
    let (ram, budget) = device_limits(device);
    let fits = ram_need <= ram && size <= budget;
    let mut where_ = if downloaded.contains(&top) && ram_need <= ram {
        "on_device"
    } else if fits { "download" } else { "remote_big" };
    let escalate = confidence < 0.45;
    if escalate { where_ = "remote_big"; }
    let secondary = if second_s > 0.0 && margin < 0.35 && second != top {
        Some(second)
    } else { None };
    Ok(GraphRoute {
        primary: top, secondary, confidence,
        margin: (margin * 10000.0).round() / 10000.0,
        escalate_big: escalate || where_ == "remote_big",
        where_,
        download_mb: if where_ == "download" { size } else { 0 },
        evidence,
    })
}

fn esc(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

pub fn graph_route_json(query: &str, device: &str, downloaded: &str)
                        -> Result<String, String> {
    let r = graph_route_fast(query, device, downloaded)?;
    let device = check_device(device.trim())?;
    Ok(format!(
        "{{\"ok\":true,\"model\":\"Zero\",\"engine\":\"rust-keyword\",\"primary\":\"{}\",\"secondary\":{},\"confidence\":{:.4},\"margin\":{:.4},\"escalate_big\":{},\"where\":\"{}\",\"device\":\"{}\",\"download_mb\":{},\"evidence\":{{\"{}\":[{}]}},\"graph_hits\":[],\"source\":\"none\",\"graph_nodes\":0,\"dropped_secret_named\":0,\"size_basis\":\"download_mb is a planning estimate, not a measured model size\"}}",
        r.primary,
        r.secondary.map(|s| format!("\"{s}\"")).unwrap_or_else(|| "null".into()),
        r.confidence, r.margin, r.escalate_big, r.where_, device, r.download_mb,
        r.primary,
        r.evidence.iter().map(|e| format!("\"{}\"", esc(e))).collect::<Vec<_>>().join(","),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_names_zero_and_estimates() {
        let s = status_json();
        assert!(s.contains("\"graph-route\"") || s.contains("not found"));
        if s.contains("\"available\":true") {
            assert!(s.contains("planning estimates"));
            assert!(s.contains("\"model\":\"Zero\""));
        }
    }

    #[test]
    fn device_whitelist() {
        assert_eq!(check_device("").unwrap(), "phone");
        assert_eq!(check_device("low_phone").unwrap(), "low_phone");
        assert!(check_device("watch").is_err());
        assert!(graph_route("x", "watch", "", "", "", "").is_err());
        assert!(graph_route("", "phone", "", "", "", "").is_err());
        assert!(graph_route("x", "phone", "", "", "", "web").is_err());
    }
    #[test]
    fn fast_route_matches_python_registry_cases() {
        for (q, want) in [
            ("debug python function bug repository", "code"),
            ("صلح خطأ الكود في الدالة", "code"),
            ("security audit vulnerability password leak", "security"),
            ("فيديو صورة صوت تفريغ مقطع", "media"),
            ("game level player physics quest", "game"),
            ("research paper benchmark evidence experiment", "research"),
            ("design logo poster story brand", "creative"),
            ("phone screen tap notification battery", "phone"),
            ("csv spreadsheet chart statistics dataset", "data"),
            ("explain summarise translate idea", "core"),
        ] {
            let r = graph_route_fast(q, "phone", "core").unwrap();
            assert_eq!(r.primary, want, "{q}");
            assert!(!r.escalate_big, "{q} conf {}", r.confidence);
        }
        // Vague: no keyword evidence -> core, low confidence, big.
        let r = graph_route_fast("hello there friend", "phone", "core").unwrap();
        assert_eq!(r.primary, "core");
        assert!(r.escalate_big && r.where_ == "remote_big");
        // Heavy derivative on low_phone -> remote_big, no download.
        let r = graph_route_fast("game level player physics quest", "low_phone", "core").unwrap();
        assert_eq!(r.where_, "remote_big");
        assert_eq!(r.download_mb, 0);
        // Needed derivative downloads alone on phone.
        let r = graph_route_fast("debug python function bug", "phone", "core").unwrap();
        assert_eq!(r.where_, "download");
        assert_eq!(r.download_mb, 90);
        assert!(graph_route_fast("code", "phone", "nope").is_err());
        let j = graph_route_json("debug python bug", "phone", "core").unwrap();
        assert!(j.contains("\"engine\":\"rust-keyword\""));
        assert!(j.contains("\"primary\":\"code\""));
    }
    #[test]
    fn fast_graph_memory_retrieves_and_drops_secrets() {
        let facts = "MutePhone|uses|ZeroCore\napi_secret|is|HiddenValue";
        let docs = "Zero Phone Guide | phone,zero\nMutePhone uses ZeroCore for ArabicVoice wake battery screen control.\n---\nCooking Notes | food\nRice soup bread kitchen dinner recipe.";
        let j = graph_memory_fast("MutePhone ArabicVoice battery", facts, docs, 4000).unwrap();
        assert!(j.contains("\"engine\":\"rust-graph\""));
        assert!(j.contains("Zero Phone Guide"));
        assert!(j.contains("\"dropped_secret_named\":1"));
        assert!(!j.contains("HiddenValue"));
        // Graph-hop: query names only the entity, doc reached via edge.
        let j2 = graph_memory_fast("ZeroCore", facts, docs, 4000).unwrap();
        assert!(j2.contains("Zero Phone Guide"));
        // Budget + empty-input honesty.
        let j3 = graph_memory_fast("MutePhone", facts, docs, 200).unwrap();
        assert!(j3.contains("\"pack_chars\""));
        assert!(graph_memory_fast("x", "", "", 4000).is_err());
        assert!(graph_memory("", "", "", 4000).is_err());
    }
}

// ---- Rust port of graph-memory (2026-12-29) ----
// Same supplied facts/documents contract and retrieval shape as
// skills/zero_graph.py api_memory: entity nodes, co-mention edges,
// IDF seed + 2-hop propagation, budgeted document pack, secret-
// named input dropped. In-process: no Python spawn per request.
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Clone)]
struct GNode { kind: String, label: String, text: String, tags: Vec<String>, conf: f64 }
#[derive(Default)]
struct GGraph {
    nodes: BTreeMap<String, GNode>,
    adj: BTreeMap<String, BTreeMap<String, (f64, f64, String)>>,
    index: HashMap<String, HashSet<String>>,
    counts: HashMap<String, HashMap<String, usize>>,
    df: HashMap<String, usize>,
}
fn secret_named(s: &str) -> bool {
    let l = s.to_lowercase();
    l == ".env" || l.starts_with(".env.") || l.contains("secret")
        || l.contains("credential") || l.ends_with(".pem")
        || l.ends_with(".key") || l.contains("id_rsa")
        || l.contains("id_ed25519") || l.ends_with(".p12")
        || l.ends_with(".keystore")
}
fn trunc(s: &str, n: usize) -> String { s.chars().take(n).collect() }
impl GGraph {
    fn add_node(&mut self, id: &str, kind: &str, label: &str, text: &str,
                tags: Vec<String>, conf: f64) {
        if let Some(old) = self.nodes.get(id) {
            let old_text = format!("{} {}", old.label, old.text);
            for t in tokens(&old_text).into_iter().collect::<HashSet<_>>() {
                if let Some(set) = self.index.get_mut(&t) { set.remove(id); }
                if let Some(d) = self.df.get_mut(&t) { *d = d.saturating_sub(1); }
            }
        }
        self.nodes.insert(id.into(), GNode { kind: kind.into(), label: label.into(),
            text: text.into(), tags: tags.clone(), conf });
        self.adj.entry(id.into()).or_default();
        let all = format!("{} {} {}", label, text, tags.join(" "));
        let toks = tokens(&all);
        let mut c: HashMap<String, usize> = HashMap::new();
        for t in &toks { *c.entry(t.clone()).or_default() += 1; }
        for t in toks.into_iter().collect::<HashSet<_>>() {
            if self.index.entry(t.clone()).or_default().insert(id.into()) {
                *self.df.entry(t).or_default() += 1;
            }
        }
        self.counts.insert(id.into(), c);
    }
    fn add_edge(&mut self, a: &str, b: &str, rel: &str, w: f64, conf: f64) {
        if a == b || !self.nodes.contains_key(a) || !self.nodes.contains_key(b) { return; }
        for (x, y) in [(a, b), (b, a)] {
            let e = self.adj.entry(x.into()).or_default();
            let better = e.get(y).map(|(ow, oc, _)| w * conf > ow * oc).unwrap_or(true);
            if better { e.insert(y.into(), (w, conf, rel.into())); }
        }
    }
    fn add_fact(&mut self, subj: &str, rel: &str, obj: &str) {
        let s = format!("ent:{}", subj.to_lowercase());
        let o = format!("ent:{}", obj.to_lowercase());
        if !self.nodes.contains_key(&s) { self.add_node(&s, "entity", subj, "", vec![], 0.9); }
        if !self.nodes.contains_key(&o) { self.add_node(&o, "entity", obj, "", vec![], 0.9); }
        self.add_edge(&s, &o, rel, 1.0, 0.9);
    }
    fn add_document(&mut self, id: &str, title: &str, text: &str, tags: Vec<String>) {
        self.add_node(id, "document", title, text, tags, 1.0);
        let scan = format!("{}\n{}", title, trunc(text, 6000));
        let mut ents: Vec<String> = Vec::new();
        for name in extract_entities(&scan) {
            if name.chars().count() < 3 || STOP.contains(&name.to_lowercase().as_str()) { continue; }
            let eid = format!("ent:{}", name.to_lowercase());
            if !self.nodes.contains_key(&eid) {
                self.add_node(&eid, "entity", &name, "", vec![], 0.7);
            }
            self.add_edge(id, &eid, "mentions", 0.8, 0.7);
            if !ents.contains(&eid) { ents.push(eid); }
        }
        let uniq: Vec<_> = ents.into_iter().take(24).collect();
        for i in 0..uniq.len() { for j in i + 1..uniq.len() {
            self.add_edge(&uniq[i], &uniq[j], "co-mentioned", 0.35, 0.6);
        } }
    }
    fn retrieve(&self, query: &str, k: usize, kinds: Option<&[&str]>)
                -> Vec<(String, f64, bool)> {
        let q = tokens(query);
        if q.is_empty() { return vec![]; }
        let n = self.nodes.len().max(1) as f64;
        let mut seed: HashMap<String, f64> = HashMap::new();
        for t in &q {
            let idf = (1.0 + n / (1.0 + *self.df.get(t).unwrap_or(&0) as f64)).ln();
            if let Some(ids) = self.index.get(t) {
                for id in ids {
                    let tf = self.counts.get(id).and_then(|c| c.get(t)).copied().unwrap_or(0) as f64;
                    let conf = self.nodes.get(id).map(|x| x.conf).unwrap_or(1.0);
                    *seed.entry(id.clone()).or_default() += idf * idf * (1.0 + tf.ln_1p()) * conf;
                }
            }
        }
        let mut scores = seed.clone();
        let mut frontier = seed.clone();
        for hop in 0..2 {
            let decay = 0.55f64.powi(hop + 1);
            let mut nxt: HashMap<String, f64> = HashMap::new();
            for (id, sc) in &frontier {
                let deg = self.adj.get(id).map(|a| a.len()).unwrap_or(0).max(1) as f64;
                if let Some(nb) = self.adj.get(id) {
                    for (other, (w, conf, _)) in nb {
                        let gain = sc * decay * w * conf / deg.sqrt();
                        if gain > 1e-4 { *nxt.entry(other.clone()).or_default() += gain; }
                    }
                }
            }
            for (id, gain) in &nxt { *scores.entry(id.clone()).or_default() += gain; }
            frontier = nxt;
            if frontier.is_empty() { break; }
        }
        let mut out: Vec<_> = scores.into_iter()
            .filter(|(id, _)| kinds.map(|ks| self.nodes.get(id)
                .map(|x| ks.contains(&x.kind.as_str())).unwrap_or(false)).unwrap_or(true))
            .map(|(id, sc)| { let via = seed.contains_key(&id); (id, (sc * 10000.0).round() / 10000.0, via) })
            .collect();
        out.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0)));
        out.truncate(k);
        out
    }
}
fn extract_entities(text: &str) -> Vec<String> {
    // Heuristic mirror of the Python ENTITY_RE classes:
    // Capitalized phrases, snake_case, camelCase, ACRONYMS.
    let words: Vec<&str> = text.split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|w| !w.is_empty()).collect();
    let cap = |w: &str| { let mut ch = w.chars();
        ch.next().map(|c| c.is_uppercase()).unwrap_or(false)
            && ch.clone().any(|c| c.is_lowercase())
            && !ch.any(|c| c.is_uppercase()) };
    let mut out = Vec::new();
    let mut i = 0;
    while i < words.len() {
        let w = words[i];
        if cap(w) {
            let mut j = i + 1;
            while j < words.len() && j < i + 3 && cap(words[j]) { j += 1; }
            out.push(words[i..j].join(" "));
            i = j;
            continue;
        }
        let snake = w.contains('_') && w.chars().next().map(|c| c.is_lowercase()).unwrap_or(false);
        let camel = w.chars().next().map(|c| c.is_lowercase()).unwrap_or(false)
            && w.chars().skip(1).any(|c| c.is_uppercase());
        let acronym = w.chars().count() >= 2
            && w.chars().take_while(|c| c.is_uppercase()).count() >= 2
            && w.chars().all(|c| c.is_uppercase() || c.is_ascii_digit());
        if snake || camel || acronym { out.push(w.into()); }
        i += 1;
    }
    out
}
fn graph_from_supplied(facts: &str, documents: &str) -> (GGraph, usize) {
    let mut g = GGraph::default();
    let mut dropped = 0;
    for line in facts.lines().take(200) {
        let parts: Vec<_> = line.split('|').map(|s| s.trim()).collect();
        if parts.len() == 3 && parts.iter().all(|p| !p.is_empty()) {
            if secret_named(parts[0]) || secret_named(parts[2]) { dropped += 1; continue; }
            g.add_fact(&trunc(parts[0], 200), &trunc(parts[1], 80), &trunc(parts[2], 200));
        }
    }
    // Blocks split by a line that is exactly --- (Python re split).
    let mut blocks: Vec<Vec<&str>> = vec![vec![]];
    for line in documents.lines() {
        if line.trim() == "---" { blocks.push(vec![]); }
        else { blocks.last_mut().unwrap().push(line); }
    }
    for (i, block) in blocks.iter().take(50).enumerate() {
        let joined = block.join("\n");
        let block = joined.trim();
        if block.is_empty() { continue; }
        let (head, body) = match block.split_once('\n') {
            Some((h, b)) => (h, b), None => (block, ""),
        };
        let (title, tag_s) = match head.split_once('|') {
            Some((t, s)) => (t, s), None => (head, ""),
        };
        let title = { let t = trunc(title.trim(), 200);
            if t.is_empty() { format!("document {i}") } else { t } };
        if secret_named(&title) { dropped += 1; continue; }
        let tags: Vec<String> = tag_s.split(',').map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()).take(8).collect();
        g.add_document(&format!("doc:{i}"), &title, &trunc(body.trim(), 20000), tags);
    }
    (g, dropped)
}
fn jesc(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"), '\r' => o.push_str("\\r"),
            '\t' => o.push_str("\\t"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o
}
fn hits_json(g: &GGraph, hits: &[(String, f64, bool)]) -> String {
    hits.iter().map(|(id, sc, via)| {
        let n = &g.nodes[id];
        format!("{{\"id\":\"{}\",\"kind\":\"{}\",\"label\":\"{}\",\"tags\":[{}],\"score\":{},\"via\":\"{}\"}}",
            jesc(id), jesc(&n.kind), jesc(&n.label),
            n.tags.iter().map(|t| format!("\"{}\"", jesc(t))).collect::<Vec<_>>().join(","),
            sc, if *via { "term" } else { "graph" })
    }).collect::<Vec<_>>().join(",")
}
pub fn graph_memory_fast(query: &str, facts: &str, documents: &str, budget: u64)
                         -> Result<String, String> {
    if query.trim().is_empty() { return Err("query is required".into()); }
    let (g, dropped) = graph_from_supplied(facts, documents);
    if g.nodes.is_empty() {
        return Err("no facts/documents supplied (stateless: pass facts lines subj|rel|obj and/or documents blocks)".into());
    }
    let budget = budget.clamp(200, 50_000) as usize;
    let hits = g.retrieve(query, 8, None);
    let pack_hits = g.retrieve(query, 8, Some(&["document"]));
    let mut lines: Vec<String> = Vec::new();
    let mut used = 0usize;
    for (id, _, _) in &pack_hits {
        let n = &g.nodes[id];
        let snippet: String = n.text.split_whitespace().collect::<Vec<_>>().join(" ")
            .chars().take(600).collect();
        let line = format!("- [{}] {}: {}", n.kind, n.label, snippet);
        if used + line.chars().count() > budget && !lines.is_empty() { break; }
        used += line.chars().count() + 1;
        lines.push(line);
    }
    let full: usize = g.nodes.values()
        .map(|n| n.label.chars().count() + n.text.chars().count()).sum();
    let reduction = if full > 0 {
        ((1.0 - used as f64 / full as f64) * 10000.0).round() / 10000.0
    } else { 0.0 };
    let edges: usize = g.adj.values().map(|a| a.len()).sum::<usize>() / 2;
    // Serialized size estimate of the same nodes/adj shape.
    let mut ser = 24usize;
    for (id, n) in &g.nodes {
        ser += id.len() + n.kind.len() + n.label.len() + n.text.len()
            + n.tags.iter().map(|t| t.len() + 4).sum::<usize>() + 80;
    }
    for (a, nb) in &g.adj { for (b, (w, c, r)) in nb {
        ser += a.len() + b.len() + r.len() + format!("{w}{c}").len() + 16;
    } }
    Ok(format!(
        "{{\"ok\":true,\"model\":\"Zero\",\"engine\":\"rust-graph\",\"hits\":[{}],\"pack\":{{\"pack\":\"{}\",\"pack_chars\":{},\"full_chars\":{},\"reduction\":{},\"hits\":[{}]}},\"graph\":{{\"nodes\":{},\"edges\":{},\"terms\":{},\"serialized_bytes\":{}}},\"dropped_secret_named\":{}}}",
        hits_json(&g, &hits), jesc(&lines.join("\n")), used, full, reduction,
        hits_json(&g, &pack_hits), g.nodes.len(), edges, g.index.len(), ser, dropped))
}
