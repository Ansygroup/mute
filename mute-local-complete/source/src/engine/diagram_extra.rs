//! Remaining Archify-style benefits, original Rust in Mute's core:
//! local Mermaid import, style presets, one-page explainer,
//! animated story HTML (declared: not a video file), and a drift
//! guard comparing the live graph with a saved local baseline.
//! Everything reads the same core graph/state the engine routes
//! with; nothing here is an island and nothing leaves the device.

use crate::engine::diagram::{Item, View};
use crate::engine::graph::{Edge, Graph, Node};
use crate::engine::local_free::json_escape;
use std::collections::BTreeSet;

fn node(id: &str, label: &str, kind: &'static str, sub: &str, x: i64, y: i64) -> Node {
    Node { id: id.into(), label: label.into(), kind, sub: sub.into(), x, y }
}
fn edge(from: &str, to: &str, label: &str) -> Edge {
    Edge { from: from.into(), to: to.into(), label: label.into(), relation: "routes" }
}
fn item(label: &str, sub: &str, x: i64, y: i64, w: i64, h: i64, kind: &'static str) -> Item {
    Item { label: label.into(), sub: sub.into(), x, y, w, h, kind }
}
fn col(i: i64) -> i64 { 40 + i * 270 }
fn finish(mut v: View) -> View {
    let bottom = v.nodes.iter().map(|n| n.y + 80)
        .chain(v.items.iter().map(|i| i.y + i.h))
        .chain(v.lanes.iter().map(|l| l.1 + l.2)).max().unwrap_or(400);
    v.height = bottom + 36; v
}
pub fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

// ---------- style presets ----------
pub const PRESETS: [(&str, &str, &str); 8] = [
    ("room", "Black room", "approved Mute room, amber dashed route"),
    ("sketch", "Sketch", "hand-drawn feel, dashed ink, slight tilt"),
    ("pastel", "Pastel", "soft hand-drawn pastel cards"),
    ("notebook", "Notebook", "paper lines, ink blue"),
    ("playbook", "Playbook", "chalk on dark board"),
    ("blueprint", "Blueprint", "white lines on blueprint blue"),
    ("mono", "Mono", "black and white, no colour"),
    ("contrast", "High contrast", "maximum contrast for readability"),
];
pub fn presets_json() -> String {
    let items = PRESETS.iter().map(|(id, name, desc)| format!(
        "{{\"id\":\"{id}\",\"name\":\"{}\",\"description\":\"{}\"}}",
        json_escape(name), json_escape(desc))).collect::<Vec<_>>().join(",");
    format!("{{\"ok\":true,\"presets\":[{items}]}}")
}
pub fn valid_preset(p: &str) -> &'static str {
    PRESETS.iter().find(|(id, _, _)| *id == p).map(|(id, _, _)| *id).unwrap_or("room")
}
/// CSS variables for a preset, shared by explainer/story exports.
/// The live Diagrams screen mirrors these in ui.html.
pub fn preset_css(preset: &str) -> &'static str {
    match valid_preset(preset) {
        "sketch" => ":root{--bg:#f7f2e7;--card:#fffdf6;--ink:#2b2620;--muted:#6b6154;--accent:#b3541e;--edge:#8a7a63}",
        "pastel" => ":root{--bg:#fdf3f0;--card:#ffffff;--ink:#43303a;--muted:#8a6d7a;--accent:#d96c85;--edge:#e8c4cf}",
        "notebook" => ":root{--bg:#f4f7fb;--card:#ffffff;--ink:#1d2b45;--muted:#5a6b85;--accent:#2456a6;--edge:#b9cbe4}",
        "playbook" => ":root{--bg:#14201a;--card:#1c2c23;--ink:#eef5ee;--muted:#a9bfa9;--accent:#ffd166;--edge:#3d5a47}",
        "blueprint" => ":root{--bg:#103a6b;--card:#16457c;--ink:#ffffff;--muted:#bcd6f5;--accent:#ffffff;--edge:#7fb0e0}",
        "mono" => ":root{--bg:#111111;--card:#1c1c1c;--ink:#ffffff;--muted:#bbbbbb;--accent:#ffffff;--edge:#666666}",
        "contrast" => ":root{--bg:#000000;--card:#000000;--ink:#ffffff;--muted:#ffff00;--accent:#ffff00;--edge:#ffffff}",
        _ => ":root{--bg:#0b0908;--card:#241d16;--ink:#f5efe6;--muted:#c9beb0;--accent:#ffb648;--edge:#6b5d4f}",
    }
}

// ---------- Mermaid import (local parser, original) ----------
struct Registry { nodes: Vec<Node>, subs: Vec<String> }
impl Registry {
    fn new() -> Self { Registry { nodes: vec![], subs: vec![] } }
    fn add(&mut self, key: &str, label: &str, kind: &'static str, sub: &str) -> String {
        let id = format!("m:{}", key);
        if let Some(n) = self.nodes.iter_mut().find(|n| n.id == id) {
            if n.label == key && label != key && !label.is_empty() { n.label = label.into(); }
            if n.sub.is_empty() && !sub.is_empty() { n.sub = sub.into(); }
            return id;
        }
        if self.nodes.len() >= 60 { return id; }
        self.nodes.push(node(&id, if label.is_empty() { key } else { label }, kind, sub, 0, 0));
        id
    }
    fn layout(&mut self) {
        for (i, n) in self.nodes.iter_mut().enumerate() {
            n.x = col((i % 4) as i64); n.y = 96 + (i / 4) as i64 * 124;
        }
    }
}
fn clean_label(s: &str) -> String {
    s.trim().trim_matches('"').trim_matches('\'')
        .replace("<br/>", " ").replace("<br>", " ").trim().chars().take(80).collect()
}
/// Parse one node token: `A`, `A[Label]`, `A(Label)`, `A{Label}`,
/// `A((Label))`, `A>Label]`, `[*]`, `"Label"`.
fn parse_token(tok: &str) -> Option<(String, String)> {
    let t = tok.trim().trim_end_matches(';').trim();
    if t.is_empty() { return None; }
    if t == "[*]" { return Some(("[*]".into(), "start / end".into())); }
    let open = t.find(|c| c == '[' || c == '(' || c == '{' || c == '>');
    match open {
        Some(i) if i > 0 => {
            let key = t[..i].trim().to_string();
            let inner = t[i..].trim_start_matches(|c| c == '[' || c == '(' || c == '{' || c == '>')
                .trim_end_matches(|c| c == ']' || c == ')' || c == '}');
            Some((key, clean_label(inner)))
        }
        _ => {
            let key = t.split_whitespace().next()?.to_string();
            Some((key.clone(), clean_label(&key)))
        }
    }
}
const ARROWS: [&str; 14] = ["-.->", "-->", "==>", "<-->", "<|--", "*--", "o--",
    "||--o{", "||--|{", "}|--|{", "||--||", "--", "---", "->"];
/// Split `A -->|label| B --> C` / `A -- label --> B` into
/// (tokens, edge labels between them).
fn split_chain(line: &str) -> (Vec<String>, Vec<String>) {
    let mut tokens = vec![]; let mut labels = vec![];
    let mut rest = line.to_string();
    loop {
        // earliest arrow occurrence
        let mut best: Option<(usize, &str)> = None;
        for a in ARROWS {
            if let Some(i) = rest.find(a) {
                if best.map(|(bi, _)| i < bi).unwrap_or(true) { best = Some((i, a)); }
            }
        }
        let Some((i, arrow)) = best else { tokens.push(rest.trim().into()); break };
        // `-- label -->` form: label sits between -- and -->
        let mut left = rest[..i].trim().to_string();
        let mut after = rest[i + arrow.len()..].trim().to_string();
        let mut label = String::new();
        if arrow == "--" || arrow == "---" {
            if let Some(j) = after.find("-->") {
                label = clean_label(&after[..j]); after = after[j + 3..].trim().into();
            } else if let Some(j) = after.find("---") {
                label = clean_label(&after[..j]); after = after[j + 3..].trim().into();
            }
        }
        if let Some(stripped) = after.strip_prefix('|') {
            if let Some(j) = stripped.find('|') {
                label = clean_label(&stripped[..j]); after = stripped[j + 1..].trim().into();
            }
        }
        if left.is_empty() { left = tokens.pop().unwrap_or_default(); }
        tokens.push(left); labels.push(label);
        if after.is_empty() { break; }
        rest = after;
        if tokens.len() > 24 { tokens.push(rest); break; }
    }
    (tokens, labels)
}
fn generic_view(kind: &str, title: &str, lane: &str, mut reg: Registry, edges: Vec<Edge>) -> View {
    reg.layout();
    let rows = ((reg.nodes.len().max(1) + 3) / 4) as i64;
    finish(View { kind: kind.into(), title: title.into(),
        lanes: vec![(lane.into(), 36, 84 + rows * 124)],
        nodes: reg.nodes, edges, items: vec![], height: 0 })
}

/// Parse pasted Mermaid locally into the same View shape the
/// Diagrams screen renders. Supported: flowchart/graph,
/// sequenceDiagram, stateDiagram(-v2), erDiagram, classDiagram,
/// timeline. Unknown lines are ignored, never guessed at.
pub fn parse_mermaid(text: &str) -> Result<View, String> {
    let lines: Vec<String> = text.lines()
        .map(|l| l.split("%%").next().unwrap_or("").trim().to_string())
        .filter(|l| !l.is_empty()).collect();
    let first = lines.first().cloned().unwrap_or_default();
    let head = first.split_whitespace().next().unwrap_or("").to_lowercase();
    match head.as_str() {
        "flowchart" | "graph" => Ok(parse_flow(&lines, "flowchart")),
        "sequencediagram" => Ok(parse_sequence(&lines)),
        "statediagram" | "statediagram-v2" => Ok(parse_flow(&lines, "state")),
        "erdiagram" => Ok(parse_er(&lines)),
        "classdiagram" => Ok(parse_class(&lines)),
        "timeline" => Ok(parse_timeline(&lines)),
        _ => Err("Unsupported Mermaid type. Paste flowchart, sequenceDiagram, stateDiagram, erDiagram, classDiagram or timeline.".into()),
    }
}
fn parse_flow(lines: &[String], kind: &str) -> View {
    let mut reg = Registry::new(); let mut edges = vec![];
    for line in &lines[1..] {
        let low = line.to_lowercase();
        if low.starts_with("subgraph") || low == "end" || low.starts_with("direction")
            || low.starts_with("classdef") || low.starts_with("class ") || low.starts_with("style")
            || low.starts_with("click") || low.starts_with("linkstyle") || low.starts_with("note") { continue; }
        // stateDiagram: `state "Label" as X`
        if let Some(rest) = line.strip_prefix("state ") {
            if let Some((label, key)) = rest.rsplit_once(" as ") {
                reg.add(key.trim(), &clean_label(label), "task", "state"); continue;
            }
        }
        let (main, note) = match line.split_once(':') {
            Some((a, b)) if kind == "state" => (a.trim().to_string(), clean_label(b)),
            _ => (line.clone(), String::new()),
        };
        let (tokens, labels) = split_chain(&main);
        let mut ids = vec![];
        for tok in &tokens {
            // `A & B` fan-out
            for part in tok.split('&') {
                if let Some((key, label)) = parse_token(part) {
                    ids.push(reg.add(&key, &label, "task", if kind == "state" { "state" } else { "" }));
                }
            }
        }
        for i in 0..ids.len().saturating_sub(1) {
            let label = if !note.is_empty() { note.clone() }
                else { labels.get(i).cloned().unwrap_or_default() };
            edges.push(edge(&ids[i], &ids[i + 1], &label));
        }
    }
    let title = if kind == "state" { "Mermaid state diagram (imported locally)" }
        else { "Mermaid flowchart (imported locally)" };
    generic_view(&format!("mermaid-{kind}"), title, "IMPORTED MERMAID", reg, edges)
}
fn parse_sequence(lines: &[String]) -> View {
    let mut parts: Vec<(String, String)> = vec![];
    let mut msgs: Vec<(String, String, String)> = vec![];
    let ensure = |parts: &mut Vec<(String, String)>, key: &str, label: &str| {
        if !parts.iter().any(|(k, _)| k == key) && parts.len() < 8 {
            parts.push((key.into(), if label.is_empty() { key.into() } else { label.into() }));
        }
    };
    for line in &lines[1..] {
        let low = line.to_lowercase();
        if low.starts_with("participant ") || low.starts_with("actor ") {
            let rest = line.splitn(2, ' ').nth(1).unwrap_or("").trim();
            match rest.split_once(" as ") {
                Some((key, label)) => ensure(&mut parts, key.trim(), &clean_label(label)),
                None => ensure(&mut parts, rest, rest),
            }
            continue;
        }
        if low.starts_with("note") || low.starts_with("loop") || low.starts_with("alt")
            || low.starts_with("opt") || low.starts_with("end") || low.starts_with("activate")
            || low.starts_with("deactivate") || low.starts_with("autonumber") { continue; }
        for arrow in ["-->>", "->>", "-->", "->", "--x", "-x"] {
            if let Some(i) = line.find(arrow) {
                let from = line[..i].trim().to_string();
                let rest = &line[i + arrow.len()..];
                let (to, label) = match rest.split_once(':') {
                    Some((t, l)) => (t.trim().to_string(), clean_label(l)),
                    None => (rest.trim().to_string(), String::new()),
                };
                if !from.is_empty() && !to.is_empty() {
                    ensure(&mut parts, &from, &from); ensure(&mut parts, &to, &to);
                    if msgs.len() < 24 { msgs.push((from, to, label)); }
                }
                break;
            }
        }
    }
    let mut nodes = vec![]; let mut items = vec![];
    for (i, (key, label)) in parts.iter().enumerate() {
        nodes.push(node(&format!("m:{key}"), label, "ui", "", col(i as i64), 78));
        items.push(item("", "", col(i as i64) + 109, 158, 2, 60 + msgs.len() as i64 * 58, "line"));
    }
    let idx = |k: &str| parts.iter().position(|(p, _)| p == k).unwrap_or(0) as i64;
    for (i, (from, to, label)) in msgs.iter().enumerate() {
        let (x1, x2) = (col(idx(from)) + 110, col(idx(to)) + 110);
        let (x, w) = if x2 > x1 { (x1, x2 - x1) } else if x2 < x1 { (x2, x1 - x2) } else { (x1 - 90, 180) };
        items.push(item(label, "", x, 190 + i as i64 * 58, w.max(120), 30, "bar"));
    }
    finish(View { kind: "mermaid-sequence".into(),
        title: "Mermaid sequence diagram (imported locally)".into(),
        lanes: vec![("IMPORTED SEQUENCE".into(), 36, 190 + msgs.len() as i64 * 58)],
        nodes, edges: vec![], items, height: 0 })
}
fn parse_er(lines: &[String]) -> View {
    let mut reg = Registry::new(); let mut edges = vec![];
    let mut current: Option<String> = None; let mut attrs: Vec<String> = vec![];
    for line in &lines[1..] {
        if line == "}" {
            if let Some(key) = current.take() {
                let sub = attrs.iter().take(3).cloned().collect::<Vec<_>>().join(" · ");
                reg.add(&key, &key, "state", &sub);
            }
            attrs.clear(); continue;
        }
        if let Some(key) = &current {
            let _ = key;
            if let Some(a) = line.split_whitespace().nth(1) { attrs.push(a.into()); }
            continue;
        }
        if line.ends_with('{') {
            current = Some(line.trim_end_matches('{').trim().to_string()); continue;
        }
        let (main, label) = match line.split_once(':') {
            Some((a, b)) => (a.trim().to_string(), clean_label(b)),
            None => (line.clone(), String::new()),
        };
        let (tokens, _) = split_chain(&main);
        let mut ids = vec![];
        for tok in &tokens {
            if let Some((key, lab)) = parse_token(tok) { ids.push(reg.add(&key, &lab, "state", "entity")); }
        }
        for i in 0..ids.len().saturating_sub(1) { edges.push(edge(&ids[i], &ids[i + 1], &label)); }
    }
    generic_view("mermaid-er", "Mermaid ER diagram (imported locally)", "IMPORTED ENTITIES", reg, edges)
}
fn parse_class(lines: &[String]) -> View {
    let mut reg = Registry::new(); let mut edges = vec![];
    let mut current: Option<String> = None; let mut members: Vec<String> = vec![];
    for line in &lines[1..] {
        if line == "}" {
            if let Some(key) = current.take() {
                let sub = members.iter().take(3).cloned().collect::<Vec<_>>().join(" · ");
                reg.add(&key, &key, "kernel", &sub);
            }
            members.clear(); continue;
        }
        if current.is_some() { members.push(line.trim_end_matches(';').into()); continue; }
        if let Some(rest) = line.strip_prefix("class ") {
            let name = rest.trim_end_matches('{').trim().split_whitespace().next().unwrap_or("").to_string();
            if rest.ends_with('{') { current = Some(name); }
            else if !name.is_empty() { reg.add(&name, &name, "kernel", "class"); }
            continue;
        }
        let low = line.to_lowercase();
        if low.starts_with("note") || low.starts_with("direction") { continue; }
        let (main, label) = match line.split_once(':') {
            Some((a, b)) => (a.trim().to_string(), clean_label(b)),
            None => (line.clone(), String::new()),
        };
        // class relations: <|-- *-- o-- --> -- ..>
        let normalized = main.replace("..>", "-->").replace("<|..", "<|--");
        let (tokens, labels) = split_chain(&normalized);
        let mut ids = vec![];
        for tok in &tokens {
            if let Some((key, lab)) = parse_token(tok) { ids.push(reg.add(&key, &lab, "kernel", "class")); }
        }
        for i in 0..ids.len().saturating_sub(1) {
            let l = if !label.is_empty() { label.clone() } else { labels.get(i).cloned().unwrap_or_default() };
            edges.push(edge(&ids[i], &ids[i + 1], &l));
        }
    }
    generic_view("mermaid-class", "Mermaid class diagram (imported locally)", "IMPORTED CLASSES", reg, edges)
}
fn parse_timeline(lines: &[String]) -> View {
    let mut title = "Mermaid timeline (imported locally)".to_string();
    let mut items = vec![item("", "", 90, 120, 940, 2, "axis")];
    let mut section = String::new(); let mut n = 0i64;
    for line in &lines[1..] {
        if let Some(t) = line.strip_prefix("title ") { title = clean_label(t); continue; }
        if let Some(s) = line.strip_prefix("section ") { section = clean_label(s); continue; }
        let parts: Vec<&str> = line.split(':').collect();
        if parts.len() < 2 { continue; }
        let period = clean_label(parts[0]);
        for ev in &parts[1..] {
            if n >= 16 { break; }
            let x = 110 + (n % 8) * 105;
            let row = n / 8;
            items.push(item(&format!("{period}: {}", clean_label(ev)), &section,
                x, 180 + row * 150 + (n % 2) * 60, 240, 52, "bar"));
            items.push(item("", "", x + 10, 122, 2, 58 + row * 150 + (n % 2) * 60, "line"));
            n += 1;
        }
    }
    finish(View { kind: "mermaid-timeline".into(), title,
        lanes: vec![("IMPORTED TIMELINE".into(), 36, 560)], nodes: vec![], edges: vec![], items, height: 0 })
}

// ---------- drift guard ----------
fn signatures(g: &Graph) -> (BTreeSet<String>, BTreeSet<String>) {
    let nodes = g.nodes.iter().map(|n| format!("{}|{}|{}", n.id, n.label, n.kind)).collect();
    let edges = g.edges.iter().map(|e| format!("{}->{}|{}", e.from, e.to, e.label)).collect();
    (nodes, edges)
}
fn fnv(s: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() { h ^= b as u64; h = h.wrapping_mul(0x100000001b3); }
    format!("{h:016x}")
}
/// Baseline snapshot of the live graph, stored in local state.
pub fn baseline_text(g: &Graph) -> String {
    let (nodes, edges) = signatures(g);
    let mut out = String::new();
    for n in &nodes { out.push_str(&format!("node\t{n}\n")); }
    for e in &edges { out.push_str(&format!("edge\t{e}\n")); }
    out
}
pub fn graph_hash(g: &Graph) -> String { fnv(&baseline_text(g)) }
/// Compare live graph with the saved baseline: what was added or
/// removed since. This is the local drift guard — run it after
/// tasks/projects/labels change to see the graph move.
pub fn drift_report(g: &Graph, baseline: &str) -> String {
    if baseline.trim().is_empty() {
        return format!("{{\"ok\":true,\"has_baseline\":false,\"drift\":false,\"hash\":\"{}\",\"summary\":\"No baseline saved yet. Save one, then this guard reports every graph change.\",\"added_nodes\":[],\"removed_nodes\":[],\"added_edges\":[],\"removed_edges\":[]}}",
            graph_hash(g));
    }
    let (mut bn, mut be) = (BTreeSet::new(), BTreeSet::new());
    for line in baseline.lines() {
        if let Some(v) = line.strip_prefix("node\t") { bn.insert(v.to_string()); }
        if let Some(v) = line.strip_prefix("edge\t") { be.insert(v.to_string()); }
    }
    let (nodes, edges) = signatures(g);
    let diff = |a: &BTreeSet<String>, b: &BTreeSet<String>| -> Vec<String> {
        a.difference(b).cloned().collect()
    };
    let (an, rn, ae, re) = (diff(&nodes, &bn), diff(&bn, &nodes), diff(&edges, &be), diff(&be, &edges));
    let drift = !(an.is_empty() && rn.is_empty() && ae.is_empty() && re.is_empty());
    let arr = |v: &[String]| v.iter().map(|s| format!("\"{}\"", json_escape(s))).collect::<Vec<_>>().join(",");
    format!("{{\"ok\":true,\"has_baseline\":true,\"drift\":{drift},\"hash\":\"{}\",\"summary\":\"{}\",\"added_nodes\":[{}],\"removed_nodes\":[{}],\"added_edges\":[{}],\"removed_edges\":[{}]}}",
        graph_hash(g),
        if drift { format!("Graph drifted from baseline: +{} nodes, -{} nodes, +{} edges, -{} edges.",
            an.len(), rn.len(), ae.len(), re.len()) }
        else { "Graph matches the saved baseline. No drift.".into() },
        arr(&an), arr(&rn), arr(&ae), arr(&re))
}
/// One-line drift state for status/context: connected everywhere.
pub fn drift_line(g: &Graph, baseline: &str) -> String {
    if baseline.trim().is_empty() { return "drift guard: no baseline saved".into(); }
    let (mut bn, mut be) = (BTreeSet::new(), BTreeSet::new());
    for line in baseline.lines() {
        if let Some(v) = line.strip_prefix("node\t") { bn.insert(v.to_string()); }
        if let Some(v) = line.strip_prefix("edge\t") { be.insert(v.to_string()); }
    }
    let (nodes, edges) = signatures(g);
    let changed = nodes.symmetric_difference(&bn).count() + edges.symmetric_difference(&be).count();
    if changed == 0 { "drift guard: graph matches baseline".into() }
    else { format!("drift guard: {changed} graph change(s) since baseline") }
}

// ---------- one-page explainer + animated story ----------
pub struct ExplainerFacts<'a> {
    pub summary: &'a str,
    pub route: &'a str,
    pub drift: &'a str,
    pub tasks: &'a [(String, String, bool)], // title, project, done
    pub memory: &'a [String],
    pub preset: &'a str,
}
fn svg_graph(g: &Graph) -> String {
    let height = g.nodes.iter().map(|n| n.y).max().unwrap_or(0) + 116;
    let mut s = format!("<svg viewBox=\"0 0 1120 {height}\" role=\"img\" aria-label=\"Mute graph\">");
    for e in &g.edges {
        if let (Some(a), Some(b)) = (g.node(&e.from), g.node(&e.to)) {
            s.push_str(&format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"var(--accent)\" stroke-width=\"2\" stroke-dasharray=\"6 8\" opacity=\".7\"/>",
                a.x + 110, a.y + 40, b.x + 110, b.y + 40));
        }
    }
    for n in &g.nodes {
        s.push_str(&format!("<g><rect x=\"{}\" y=\"{}\" width=\"220\" height=\"80\" rx=\"16\" fill=\"var(--card)\" stroke=\"var(--edge)\"/><text x=\"{}\" y=\"{}\" fill=\"var(--ink)\" font-size=\"16\" font-weight=\"700\">{}</text><text x=\"{}\" y=\"{}\" fill=\"var(--muted)\" font-size=\"12\">{}</text></g>",
            n.x, n.y, n.x + 16, n.y + 34, html_escape(&n.label.chars().take(24).collect::<String>()),
            n.x + 16, n.y + 58, html_escape(&n.sub.chars().take(34).collect::<String>())));
    }
    s.push_str("</svg>"); s
}
/// One standalone offline page explaining Mute from live local
/// state: graph, route, drift, tasks, memory. No network.
pub fn explainer_html(g: &Graph, f: &ExplainerFacts) -> String {
    let tasks = if f.tasks.is_empty() { "<li>No tasks yet.</li>".into() } else {
        f.tasks.iter().map(|(t, p, done)| format!("<li>{} <span class=\"muted\">({} · {})</span></li>",
            html_escape(t), html_escape(p), if *done { "done" } else { "open" })).collect::<Vec<_>>().join("")
    };
    let memory = if f.memory.is_empty() { "<li>No memory notes yet.</li>".into() } else {
        f.memory.iter().take(12).map(|m| format!("<li>{}</li>", html_escape(m))).collect::<Vec<_>>().join("")
    };
    format!("<!doctype html><html lang=\"en\" dir=\"ltr\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Mute — one-page explainer</title><style>{}body{{margin:0;background:var(--bg);color:var(--ink);font-family:system-ui,sans-serif}}main{{max-width:1120px;margin:0 auto;padding:32px 20px 56px}}h1{{font-size:40px;margin:0 0 8px}}h2{{margin:34px 0 10px}}.muted{{color:var(--muted)}}.card{{background:var(--card);border:1px solid var(--edge);border-radius:20px;padding:20px}}svg{{width:100%;height:auto}}li{{margin:6px 0}}</style></head><body><main><h1>Mute, on this device.</h1><p class=\"muted\">{}</p><div class=\"card\">{}</div><h2>How a request flows</h2><p>{}</p><p class=\"muted\">{}</p><h2>Work</h2><ul>{tasks}</ul><h2>Memory</h2><ul>{memory}</ul><h2>Honest limits</h2><p class=\"muted\">Default model is a deterministic stand-in unless a local model port or your own provider key is configured. WhatsApp and Telegram are not connected in this local build. Danger is held for approval and never executed. Generated locally by Mute, preset: {}. No network, no account.</p></main></body></html>",
        preset_css(f.preset), html_escape(f.summary), svg_graph(g),
        html_escape(f.route), html_escape(f.drift), valid_preset(f.preset))
}
/// Animated story page: the request journey step by step with
/// play/pause. Declared honestly: animated HTML, not a video file.
pub fn story_html(g: &Graph, preset: &str) -> String {
    let steps = [
        ("You ask", "A message arrives on this device."),
        ("Mute acknowledges", "Instantly, before any model runs."),
        ("The kernel routes", "The core graph decides: local, provider, or approval hold."),
        ("Local first", "Known, simple and private work stays on the device."),
        ("Hard public only", "A provider is used only if you opted in with your own key."),
        ("Danger held", "Anything dangerous waits for your approval and never runs itself."),
        ("State saved", "Tasks, memory and the graph update together."),
        ("Result shown", "With the graph path that produced it."),
    ];
    let cards = steps.iter().enumerate().map(|(i, (t, d))| format!(
        "<section class=\"step\" style=\"animation-delay:{}s\"><p class=\"n\">{}</p><h2>{}</h2><p class=\"muted\">{}</p></section>",
        i * 2, i + 1, html_escape(t), html_escape(d))).collect::<Vec<_>>().join("");
    format!("<!doctype html><html lang=\"en\" dir=\"ltr\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Mute story</title><style>{}body{{margin:0;background:var(--bg);color:var(--ink);font-family:system-ui,sans-serif}}main{{max-width:860px;margin:0 auto;padding:32px 20px 56px}}.step{{background:var(--card);border:1px solid var(--edge);border-radius:20px;padding:22px;margin:16px 0;opacity:.25;animation:glow 16s linear infinite}}.n{{color:var(--accent);font-weight:800;margin:0}}@keyframes glow{{0%,8%{{opacity:1;border-color:var(--accent)}}14%,100%{{opacity:.25}}}}body.paused .step{{animation-play-state:paused}}@media (prefers-reduced-motion:reduce){{.step{{animation:none;opacity:1}}}}button{{background:var(--accent);border:0;border-radius:999px;padding:10px 18px;font-weight:700;cursor:pointer}}svg{{width:100%;height:auto}}.muted{{color:var(--muted)}}</style></head><body><main><h1>How Mute works</h1><p class=\"muted\">Animated story page generated locally by Mute — this is animated HTML, not a video file. Preset: {}.</p><button id=\"play\" type=\"button\">Pause</button>{cards}<h2>The graph behind it</h2>{}<p class=\"muted\">{}</p></main><script>const b=document.querySelector('#play');b.onclick=()=>{{document.body.classList.toggle('paused');b.textContent=document.body.classList.contains('paused')?'Play':'Pause'}};</script></body></html>",
        preset_css(preset), valid_preset(preset), svg_graph(g), html_escape(&g.summary()))
}
