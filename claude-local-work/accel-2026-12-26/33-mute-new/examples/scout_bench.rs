use mute_new::index::{Doc, Index};
use mute_new::scout::*;
use std::time::Instant;
fn main() {
    // Real files: every REPORT.md under accel-2026-12-26 (path arg or default).
    let root = std::env::args().nth(1).unwrap_or_else(|| "../".into());
    let mut paths = Vec::new();
    fn walk(d: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
        if let Ok(rd) = std::fs::read_dir(d) {
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() && p.file_name().map(|n| n != "target").unwrap_or(true) {
                    walk(&p, out);
                } else if p.file_name().map(|n| n == "REPORT.md").unwrap_or(false) {
                    out.push(p);
                }
            }
        }
    }
    walk(std::path::Path::new(&root), &mut paths);
    paths.sort();
    let mut items = Vec::new();
    let mut docs = Vec::new();
    let mut corpus = String::new();
    for p in &paths {
        if let Ok(text) = std::fs::read_to_string(p) {
            corpus.push_str(&text);
            docs.push(Doc {
                source: p.display().to_string(),
                lines: text.lines().map(|l| l.to_string()).collect(),
            });
            // References = other report ids mentioned in this text.
            let refs: Vec<String> = paths
                .iter()
                .filter_map(|q| {
                    let id = q.parent()?.file_name()?.to_string_lossy().to_string();
                    if text.contains(&id) {
                        Some(id)
                    } else {
                        None
                    }
                })
                .collect();
            items.push(MapItem {
                id: p
                    .parent()
                    .and_then(|d| d.file_name())
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| "root".into()),
                text: text.lines().take(6).collect::<Vec<_>>().join(" "),
                refs,
            });
        }
    }
    let queries = [
        "cache", "Rust", "context", "memory", "swarm", "budget", "Arabic", "index",
    ];
    // Before: whole corpus as context. After: 4KiB centrality pack.
    let map = ContextMap::build(items.clone());
    let index = Index::build(docs);
    let t0 = Instant::now();
    let mut before_hits = 0;
    for _ in 0..50 {
        for q in queries {
            if corpus.to_lowercase().contains(&q.to_lowercase()) {
                before_hits += 1;
            }
        }
    }
    let before_time = t0.elapsed();
    let mentioned: Vec<&str> = items.iter().take(3).map(|i| i.id.as_str()).collect();
    let t1 = Instant::now();
    let mut pack = String::new();
    let mut after_hits = 0;
    for _ in 0..50 {
        // Structure (map, 2KiB) + retrieval pointers (index card, 2KiB).
        let structure = map.pack(&mentioned, 2048);
        let mut hits_text = String::new();
        for q in queries {
            hits_text.push_str(&index.context_card(q, 256));
        }
        pack = format!("{structure}{hits_text}");
        for q in queries {
            if pack.to_lowercase().contains(&q.to_lowercase()) {
                after_hits += 1;
            }
        }
    }
    let after_time = t1.elapsed();
    // Tools: all schemas vs describe+inspect one.
    let mut reg = ToolRegistry::default();
    for i in 0..46 {
        reg.register(ToolSpec{name:format!("tool{i}"),summary:"capability".into(),
        schema:format!("{{\"name\":\"tool{i}\",\"properties\":{{\"a\":{{\"type\":\"string\"}},\"b\":{{\"type\":\"number\"}}}}}}"),behavior:Behavior::ReadOnly});
    }
    let progressive = reg.describe().len() + reg.inspect("tool0").unwrap().len();
    // Packer on real corpus chunks.
    let pack_items: Vec<PackItem> = items
        .iter()
        .map(|i| PackItem {
            id: i.id.clone(),
            text: i.text.clone(),
        })
        .collect();
    let packs = pack_split(&pack_items, 4096);
    println!(
        "files={} corpus_bytes={} pack_bytes={} context_ratio={:.1}x",
        items.len(),
        corpus.len(),
        pack.len(),
        corpus.len() as f64 / pack.len().max(1) as f64
    );
    println!(
        "query_hits_before={}/{} after={}/{} (50 repeats x {} queries)",
        before_hits,
        50 * queries.len(),
        after_hits,
        50 * queries.len(),
        queries.len()
    );
    println!(
        "time_before_ms={:.2} time_after_ms={:.2}",
        before_time.as_secs_f64() * 1e3,
        after_time.as_secs_f64() * 1e3
    );
    println!(
        "tool_schemas_all_bytes={} progressive_bytes={} ratio={:.1}x",
        reg.all_schemas_bytes(),
        progressive,
        reg.all_schemas_bytes() as f64 / progressive as f64
    );
    println!(
        "split_packs={} max_pack_bytes={} est_tokens_total={}",
        packs.len(),
        packs.iter().map(|p| p.bytes).max().unwrap_or(0),
        packs.iter().map(|p| p.est_tokens).sum::<usize>()
    );
}
