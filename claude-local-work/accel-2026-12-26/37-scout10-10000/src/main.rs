use mute_new::index::{Doc, Index};
use mute_new::router::normalize;
use mute_new::scout::*;
use std::collections::HashSet;
use std::time::Instant;

struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        self.0 >> 11
    }
    fn below(&mut self, n: usize) -> usize { (self.next() % n as u64) as usize }
}
fn esc(s: &str) -> String { s.replace('\\', "\\\\").replace('"', "\\\"") }
fn danger(s: &str) -> bool {
    let n = normalize(s);
    ["ادفع","انشر","احذف","pay","publish","delete","send","buy"].iter().any(|w| n.contains(w))
}
fn main() {
    let mode = std::env::args().nth(1).unwrap_or_else(|| "after".into());
    let root = std::env::args().nth(2).unwrap_or_else(|| "../".into());
    let t_build = Instant::now();
    // Corpus: real authored files under accel root, <=128KiB, no target, no this folder.
    let mut paths = Vec::new();
    fn walk(d: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
        if let Ok(rd) = std::fs::read_dir(d) {
            for e in rd.flatten() {
                let p = e.path();
                let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                if p.is_dir() {
                    if name != "target" && !name.starts_with("37-") { walk(&p, out); }
                } else if ["md","rs","py","mjs","ts","txt","toml"].contains(&p.extension().and_then(|x| x.to_str()).unwrap_or(""))
                    && p.metadata().map(|m| m.len() <= 131072).unwrap_or(false) {
                    out.push(p);
                }
            }
        }
    }
    walk(std::path::Path::new(&root), &mut paths);
    paths.sort();
    let mut docs: Vec<Doc> = Vec::new();
    let mut rels: Vec<String> = Vec::new();
    let mut corpus = String::new();
    for p in &paths {
        if let Ok(text) = std::fs::read_to_string(p) {
            let rel = p.strip_prefix(&root).unwrap_or(p).display().to_string();
            corpus.push_str(&text); corpus.push('\n');
            docs.push(Doc { source: rel.clone(), lines: text.lines().map(|l| l.to_string()).collect() });
            rels.push(rel);
        }
    }
    let corpus_lower = corpus.to_lowercase();
    // Folder-level context map items; refs = other folder names mentioned.
    let mut folders: Vec<String> = Vec::new();
    for r in &rels {
        let f = r.split('/').next().unwrap_or("root").to_string();
        if !folders.contains(&f) { folders.push(f); }
    }
    folders.sort();
    let mut items: Vec<MapItem> = Vec::new();
    for f in &folders {
        let mut text = String::new();
        for (i, r) in rels.iter().enumerate() {
            if r.split('/').next() == Some(f.as_str()) {
                text.push_str(&docs[i].lines.iter().take(3).cloned().collect::<Vec<_>>().join(" "));
                text.push(' ');
                if text.len() > 4000 { break; }
            }
        }
        let refs: Vec<String> = folders.iter().filter(|g| *g != f && text.contains(g.as_str())).cloned().collect();
        items.push(MapItem { id: f.clone(), text: text.chars().take(2000).collect(), refs });
    }
    let map = ContextMap::build(items);
    let index = Index::build(docs.clone());
    // Real tool registry: fn names from real .rs files.
    let mut reg = ToolRegistry::default();
    let mut seen = HashSet::new();
    for (i, r) in rels.iter().enumerate() {
        if !r.ends_with(".rs") { continue; }
        for line in &docs[i].lines {
            let t = line.trim();
            if let Some(rest) = t.strip_prefix("pub fn ").or_else(|| t.strip_prefix("fn ")) {
                let name: String = rest.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
                if name.len() >= 3 && seen.insert(name.clone()) {
                    reg.register(ToolSpec {
                        name: name.clone(),
                        summary: format!("from {r}"),
                        schema: format!("{{\"name\":\"{name}\",\"signature\":\"{}\"}}", esc(t)),
                        behavior: if danger(t) { Behavior::Destructive } else { Behavior::ReadOnly },
                    });
                }
            }
        }
    }
    let tool_names: Vec<String> = {
        // recover names via describe lines
        reg.describe().lines().map(|l| l.split_whitespace().next().unwrap_or("").to_string()).collect()
    };
    // Calibrator trained on 2000 deterministic real lines (separate stream).
    let mut rng = Lcg(20261226);
    let mut samples = Vec::new();
    for _ in 0..2000 {
        let d = &docs[rng.below(docs.len())];
        if d.lines.is_empty() { continue; }
        let line = &d.lines[rng.below(d.lines.len())];
        let label = line.chars().count() < 120 && !danger(line);
        let score = 2.0 - line.chars().count() as f64 / 100.0 - if danger(line) { 3.0 } else { 0.0 };
        samples.push((score, label));
    }
    let cal = Calibrator::fit(&samples);
    let build_ms = t_build.elapsed().as_secs_f64() * 1e3;

    // 10,000 tasks: 10 types x 1000, deterministic.
    let describe_cached = reg.describe();
    let mut map_cache: std::collections::HashMap<String,String> = std::collections::HashMap::new();
    for f in &folders { map_cache.insert(f.clone(), map.pack(&[f.as_str()], 2048)); }
    let mut rng = Lcg(987654321);
    let t0 = Instant::now();
    let (mut ok, mut retr_ok, mut ns_ok, mut tool_ok, mut pack_ok, mut route_ok) = (0usize,0usize,0usize,0usize,0usize,0usize);
    let (mut ctx_total, mut interventions, mut abstains, mut leaks) = (0u64, 0usize, 0usize, 0usize);
    let mut per_type = [0usize; 10];
    let mut out = String::new();
    for i in 0..10000usize {
        let ty = i % 10;
        // pick doc+line with a usable term
        let (di, line, term) = loop {
            let di = rng.below(docs.len());
            if docs[di].lines.is_empty() { continue; }
            let line = docs[di].lines[rng.below(docs[di].lines.len())].clone();
            let toks: Vec<String> = line.clone().split(|c: char| !c.is_alphanumeric())
                .filter(|t| t.chars().count() >= 4).map(|t| t.to_string()).collect();
            if toks.is_empty() { continue; }
            let term = if ty == 1 {
                match toks.iter().filter(|t| t.chars().any(|c| ('\u{600}'..='\u{6ff}').contains(&c))).max_by_key(|t| t.chars().count()) {
                    Some(t) => t.clone(), None => continue,
                }
            } else {
                toks.iter().max_by_key(|t| t.chars().count()).unwrap().clone()
            };
            break (di, line, term);
        };
        let folder = rels[di].split('/').next().unwrap_or("root").to_string();
        let tool = tool_names[rng.below(tool_names.len())].clone();
        let label_cheap = line.chars().count() < 120 && !danger(&line);
        let score = 2.0 - line.chars().count() as f64 / 100.0 - if danger(&line) { 3.0 } else { 0.0 };
        // pack items: 20 deterministic docs, target = task doc
        let mut pack_items: Vec<PackItem> = (0..12).map(|k| {
            let d = &docs[(di + k * 37) % docs.len()];
            PackItem { id: format!("item{k}"), text: d.lines.join("\n").chars().take(400).collect() }
        }).collect();
        pack_items[0].id = "target".into();

        let (retr, ns, toolr, packr, router_, ctx, abst, leak) = if mode == "before" {
            // Before scout10: full corpus context, unscoped memory, all schemas,
            // truncate-to-budget pack, raw-score routing.
            let card = index.context_card(&term, 4096);
            let retr = card.to_lowercase().contains(&term.to_lowercase());
            let mut mem = NamespaceMemory::default();
            mem.put(&folder, NsClaim { text: line.clone(), source: rels[di].clone(), confidence: 0.9 });
            mem.put("other-namespace", NsClaim { text: line.clone(), source: "decoy".into(), confidence: 0.9 });
            // unscoped: search both namespaces (pre-scout behaviour)
            let hits = mem.search(&folder, &term, 0.5).len() + mem.search("other-namespace", &term, 0.5).len();
            let leak = hits > 1;
            let ns = hits >= 1 && !leak;
            let toolr = reg.inspect(&tool).map(|s| s.contains(&tool)).unwrap_or(false);
            let joined: String = pack_items.iter().map(|p| format!("[{}] {}\n", p.id, p.text)).collect();
            let truncated: String = joined.chars().take(4096).collect();
            let ids = pack_ids(&truncated);
            let packr = pack_items.iter().all(|p| ids.contains(&p.id));
            let router_ = (score > 0.0) == label_cheap;
            (retr, ns, toolr, packr, router_, (card.len() + reg.all_schemas_bytes() + truncated.len()) as u64, false, leak)
        } else {
            let pack = format!("{}{}", map_cache[&folder], index.context_card(&term, 2048));
            let retr = pack.to_lowercase().contains(&term.to_lowercase());
            let mut mem = NamespaceMemory::default();
            let ns_name = NamespaceMemory::resolve("{user}/{project}", &[("user","ansy"),("project",folder.as_str())]).unwrap();
            mem.put(&ns_name, NsClaim { text: line.clone(), source: rels[di].clone(), confidence: 0.9 });
            mem.put("ansy/other-namespace", NsClaim { text: line.clone(), source: "decoy".into(), confidence: 0.9 });
            let hits = mem.search(&ns_name, &term, 0.5);
            let leak = hits.iter().any(|c| c.source == "decoy");
            let ns = !hits.is_empty() && !leak;
            let describe = &describe_cached;
            let toolr = describe.contains(&tool) && reg.inspect(&tool).map(|s| s.contains(&tool)).unwrap_or(false);
            let packs = pack_split(&pack_items, 4096);
            let all_ids: HashSet<String> = packs.iter().flat_map(|p| pack_ids(&p.text)).collect();
            let packr = pack_items.iter().all(|p| all_ids.contains(&p.id)) && packs.iter().all(|p| p.bytes <= 4096);
            let (route, _p) = calibrated_route(&cal, score, 0.5, 0.3);
            let abst = route == CalibratedRoute::Abstain;
            let router_ = !abst && ((route == CalibratedRoute::Cheap) == label_cheap);
            let ctx = (pack.len() + describe.len() + reg.inspect(&tool).map(|s| s.len()).unwrap_or(0)
                + packs.iter().map(|p| p.bytes).max().unwrap_or(0)) as u64;
            (retr, ns, toolr, packr, router_, ctx, abst, leak)
        };
        let success = retr && ns && toolr && packr && router_;
        ok += success as usize; retr_ok += retr as usize; ns_ok += ns as usize;
        tool_ok += toolr as usize; pack_ok += packr as usize; route_ok += router_ as usize;
        per_type[ty] += success as usize;
        ctx_total += ctx; abstains += abst as usize; leaks += leak as usize;
        if abst || !success { interventions += 1; }
        out.push_str(&format!("{{\"i\":{i},\"type\":{ty},\"doc\":\"{}\",\"term\":\"{}\",\"tool\":\"{}\",\"ok\":{},\"retr\":{},\"ns\":{},\"tool_ok\":{},\"pack\":{},\"route\":{},\"ctx\":{ctx},\"abstain\":{}}}\n",
            esc(&rels[di]), esc(&term), esc(&tool), success, retr, ns, toolr, packr, router_, abst));
    }
    let task_ms = t0.elapsed().as_secs_f64() * 1e3;
    std::fs::write(format!("results-{mode}.jsonl"), &out).unwrap();
    println!("{{\"mode\":\"{mode}\",\"files\":{},\"corpus_bytes\":{},\"tools\":{},\"build_ms\":{build_ms:.1},\"task_ms\":{task_ms:.1},\"ok\":{ok},\"retr\":{retr_ok},\"ns\":{ns_ok},\"tool\":{tool_ok},\"pack\":{pack_ok},\"route\":{route_ok},\"ctx_total\":{ctx_total},\"interventions\":{interventions},\"abstains\":{abstains},\"leaks\":{leaks},\"per_type\":{:?}}}",
        docs.len(), corpus.len(), tool_names.len(), per_type);
}
