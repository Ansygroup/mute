//! Diagram views, diagnosis and exports from the core graph
//! (original code, std only). One graph/state feeds every view:
//! architecture, workflow, sequence, timeline, tree, dataflow,
//! lifecycle, ERD, class and waterfall. Diagnosis reads the same
//! graph locally; diff explanation parses a diff the user pastes
//! locally; Excalidraw JSON and PPTX are generated with no external
//! tool and no heavy library (PPTX is stored-entry ZIP + XML).

use crate::engine::graph::{Edge, Graph, Node};
use crate::engine::local_free::json_escape;

#[derive(Clone, Debug)]
pub struct Item {
    pub label: String,
    pub sub: String,
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
    pub kind: &'static str, // bar|line|axis
}

#[derive(Clone, Debug, Default)]
pub struct View {
    pub kind: String,
    pub title: String,
    pub lanes: Vec<(String, i64, i64)>, // title, y, height
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    pub items: Vec<Item>,
    pub height: i64,
}

fn node(id: &str, label: &str, kind: &'static str, sub: &str, x: i64, y: i64) -> Node {
    Node { id: id.into(), label: label.into(), kind, sub: sub.into(), x, y }
}
fn edge(from: &str, to: &str, label: &str) -> Edge {
    Edge { from: from.into(), to: to.into(), label: label.into(), relation: "routes" }
}
fn contains(from: &str, to: &str) -> Edge {
    Edge { from: from.into(), to: to.into(), label: "contains".into(), relation: "contains" }
}
fn item(label: &str, sub: &str, x: i64, y: i64, w: i64, h: i64, kind: &'static str) -> Item {
    Item { label: label.into(), sub: sub.into(), x, y, w, h, kind }
}
fn col(i: i64) -> i64 { 40 + i * 270 }
fn label_of(g: &Graph, id: &str) -> String {
    g.node(id).map(|n| n.label.clone()).unwrap_or_else(|| id.into())
}
fn sub_of(g: &Graph, id: &str) -> String {
    g.node(id).map(|n| n.sub.clone()).unwrap_or_default()
}
fn finish(mut v: View) -> View {
    let bottom = v.nodes.iter().map(|n| n.y + 80)
        .chain(v.items.iter().map(|i| i.y + i.h))
        .chain(v.lanes.iter().map(|l| l.1 + l.2))
        .max().unwrap_or(400);
    v.height = bottom + 36;
    v
}

pub const TYPES: [&str; 10] = ["architecture", "workflow", "sequence", "timeline",
    "tree", "dataflow", "lifecycle", "erd", "class", "waterfall"];

pub fn view(g: &Graph, kind: &str) -> View {
    match kind {
        "workflow" => workflow(g),
        "sequence" => sequence(g),
        "timeline" => timeline(g),
        "tree" => tree(g),
        "dataflow" => dataflow(g),
        "lifecycle" => lifecycle(g),
        "erd" => erd(g),
        "class" => class(g),
        "waterfall" => waterfall(g),
        _ => architecture(g),
    }
}

fn architecture(g: &Graph) -> View {
    let mut lanes = vec![("REQUEST PATH".into(), 36, 132), ("CONTROL & STATE".into(), 210, 132)];
    for (kind, title) in [("project", "PROJECTS"), ("task", "TASKS")] {
        let ys: Vec<i64> = g.nodes.iter().filter(|n| n.kind == kind).map(|n| n.y).collect();
        if let (Some(top), Some(bot)) = (ys.iter().min(), ys.iter().max()) {
            lanes.push((title.into(), top - 42, bot + 104 - (top - 42)));
        }
    }
    finish(View { kind: "architecture".into(), title: "Architecture — core graph".into(),
        lanes, nodes: g.nodes.clone(), edges: g.edges.clone(), items: vec![], height: 0 })
}

fn workflow(g: &Graph) -> View {
    let steps = [
        ("s1", "1 · Ask", "you write or speak"),
        ("s2", "2 · Acknowledge", "instant, no model"),
        ("s3", "3 · Route", "kernel decides the lane"),
        ("s4", "4 · Answer locally", "known / simple / private"),
        ("s5", "5 · Hard public?", "provider only if opted in"),
        ("s6", "6 · Danger?", "held for approval"),
        ("s7", "7 · Save state", "tasks, memory, graph"),
        ("s8", "8 · Show result", "with route explanation"),
    ];
    let mut nodes = vec![];
    for (i, (id, label, sub)) in steps.iter().enumerate() {
        let (c, r) = if i < 4 { (i as i64, 0) } else { (7 - i as i64, 1) };
        nodes.push(node(id, label, "task", sub, col(c), 96 + r * 190));
    }
    let mut edges = vec![];
    for i in 0..7 {
        edges.push(edge(steps[i].0, steps[i + 1].0, "then"));
    }
    let _ = g;
    finish(View { kind: "workflow".into(), title: "Workflow — one request, start to finish".into(),
        lanes: vec![("REQUEST WORKFLOW".into(), 36, 420)], nodes, edges, items: vec![], height: 0 })
}

fn sequence(g: &Graph) -> View {
    let parts = [("you", "You"), ("ui", "Mute UI"), ("kernel", "Rust kernel"), ("model", "Local model / Provider")];
    let mut nodes = vec![];
    let mut items = vec![];
    for (i, (id, label)) in parts.iter().enumerate() {
        nodes.push(node(id, label, "ui", "", col(i as i64), 78));
        items.push(item("", "", col(i as i64) + 109, 158, 2, 430, "line"));
    }
    let msgs = [
        (0, 1, "message"), (1, 2, "loopback request"), (2, 2, "route + graph read"),
        (2, 3, "simple/private → local · hard public → provider"),
        (3, 2, "answer"), (2, 1, "answer + graph path"), (1, 0, "shown, danger held if any"),
    ];
    for (i, (from, to, label)) in msgs.iter().enumerate() {
        let (x1, x2) = (col(*from as i64) + 110, col(*to as i64) + 110);
        let (x, w) = if x2 > x1 { (x1, x2 - x1) } else if x2 < x1 { (x2, x1 - x2) } else { (x1 - 90, 180) };
        items.push(item(label, "", x, 190 + i as i64 * 58, w, 30, "bar"));
    }
    let _ = g;
    finish(View { kind: "sequence".into(), title: "Sequence — who talks to whom".into(),
        lanes: vec![("SEQUENCE".into(), 36, 590)], nodes, edges: vec![], items, height: 0 })
}

fn timeline(g: &Graph) -> View {
    let tasks: Vec<&Node> = g.nodes.iter().filter(|n| n.kind == "task").take(8).collect();
    let mut items = vec![item("", "", 90, 120, 940, 2, "axis")];
    if tasks.is_empty() {
        items.push(item("No tasks yet", "add a task and it appears here", 120, 180, 420, 44, "bar"));
    }
    for (i, t) in tasks.iter().enumerate() {
        let x = 110 + (i as i64) * 105;
        items.push(item(&t.label, &t.sub, x, 180 + (i as i64 % 2) * 110, 240, 52, "bar"));
        items.push(item("", "", x + 10, 122, 2, 58 + (i as i64 % 2) * 110, "line"));
    }
    finish(View { kind: "timeline".into(), title: "Timeline — tasks in order".into(),
        lanes: vec![("TASKS TIMELINE".into(), 36, 420)], nodes: vec![], edges: vec![], items, height: 0 })
}

fn tree(g: &Graph) -> View {
    let mut nodes = vec![node("root", "Mute", "kernel", "local, on this device", col(1) + 135, 78)];
    let branches = [("b-arch", "Architecture"), ("b-work", "Work"), ("b-state", "State"), ("b-gates", "Gates")];
    let mut edges = vec![];
    for (i, (id, label)) in branches.iter().enumerate() {
        nodes.push(node(id, label, "project", "", col(i as i64), 252));
        edges.push(contains("root", id));
    }
    let leaves: [(&str, Vec<String>); 4] = [
        ("b-arch", vec![label_of(g, "ui"), label_of(g, "kernel"), label_of(g, "model")]),
        ("b-work", g.nodes.iter().filter(|n| n.kind == "project" || n.kind == "task")
            .take(4).map(|n| n.label.clone()).collect()),
        ("b-state", vec![label_of(g, "state"), sub_of(g, "state")]),
        ("b-gates", vec![label_of(g, "approvals"), label_of(g, "channels")]),
    ];
    for (bi, (branch, labels)) in leaves.iter().enumerate() {
        for (li, label) in labels.iter().take(4).enumerate() {
            let id = format!("leaf{bi}-{li}");
            nodes.push(node(&id, label, "task", "", col(bi as i64), 426 + li as i64 * 104));
            edges.push(contains(branch, &id));
        }
    }
    finish(View { kind: "tree".into(), title: "Tree — Mute and everything under it".into(),
        lanes: vec![("ROOT".into(), 36, 132), ("BRANCHES".into(), 210, 132), ("LEAVES".into(), 384, 460)],
        nodes, edges, items: vec![], height: 0 })
}

fn dataflow(g: &Graph) -> View {
    let cols: [(&str, [(&str, &str, &str); 3]); 3] = [
        ("INPUTS", [("in-you", "You", "message"), ("in-ch", "Channels", "not connected"), ("in-state", "Local state", "tasks · memory · files")]),
        ("PROCESS", [("p-ui", "Mute UI", "English LTR"), ("p-kernel", "Rust kernel", "router · graph"), ("p-gate", "Approvals", "danger held")]),
        ("OUTPUTS", [("o-model", "Local model", "stand-in unless configured"), ("o-provider", "Provider", "opt-in only"), ("o-reply", "Reply", "answer + graph path")]),
    ];
    let mut nodes = vec![];
    for (ci, (_, rows)) in cols.iter().enumerate() {
        for (ri, (id, label, sub)) in rows.iter().enumerate() {
            let sub = if *id == "in-state" { sub_of(g, "state") } else { sub.to_string() };
            nodes.push(node(id, label, "ui", &sub, [40, 450, 860][ci], 96 + ri as i64 * 150));
        }
    }
    let edges = vec![
        edge("in-you", "p-ui", "asks"), edge("in-ch", "p-kernel", "blocked"),
        edge("in-state", "p-kernel", "reads"), edge("p-ui", "p-kernel", "loopback"),
        edge("p-kernel", "p-gate", "danger"), edge("p-kernel", "o-model", "local"),
        edge("p-kernel", "o-provider", "hard public"), edge("p-kernel", "o-reply", "answers"),
    ];
    finish(View { kind: "dataflow".into(), title: "Dataflow — inputs, process, outputs".into(),
        lanes: vec![("INPUTS".into(), 36, 500), ("PROCESS".into(), 36, 500), ("OUTPUTS".into(), 36, 500)],
        nodes, edges, items: vec![], height: 0 })
}

fn lifecycle(_g: &Graph) -> View {
    let states = [
        ("idle", "Idle", "waiting for you"), ("listen", "Listening", "message received"),
        ("route", "Routing", "kernel picks the lane"), ("work", "Working", "local or provider"),
        ("hold", "Approval hold", "danger never runs"), ("done", "Done", "result shown + saved"),
    ];
    let mut nodes = vec![];
    for (i, (id, label, sub)) in states.iter().enumerate() {
        let (c, r) = if i < 3 { (i as i64, 0) } else { (5 - i as i64, 1) };
        nodes.push(node(id, label, "task", sub, col(c) + 135, 96 + r * 200));
    }
    let mut edges = vec![];
    for i in 0..6 {
        edges.push(edge(states[i].0, states[(i + 1) % 6].0, if i == 5 { "again" } else { "then" }));
    }
    finish(View { kind: "lifecycle".into(), title: "Lifecycle — states of one request".into(),
        lanes: vec![("REQUEST LIFECYCLE".into(), 36, 430)], nodes, edges, items: vec![], height: 0 })
}

fn erd(g: &Graph) -> View {
    let projects = g.nodes.iter().filter(|n| n.kind == "project").count();
    let tasks = g.nodes.iter().filter(|n| n.kind == "task").count();
    let ents = [
        ("e-project", "Project", format!("id · name · {} shown", projects)),
        ("e-task", "Task", format!("id · title · project · done · {} shown", tasks)),
        ("e-memory", "MemoryNote", "id · text".into()),
        ("e-file", "LocalFile", "id · name · content".into()),
        ("e-approval", "Approval", "id · text · status".into()),
        ("e-chat", "ChatMessage", "role · text".into()),
    ];
    let mut nodes = vec![];
    for (i, (id, label, sub)) in ents.iter().enumerate() {
        nodes.push(node(id, label, "state", sub, col((i % 3) as i64) + 135, 96 + (i / 3) as i64 * 200));
    }
    let edges = vec![
        edge("e-project", "e-task", "contains"), edge("e-task", "e-approval", "may hold"),
        edge("e-chat", "e-memory", "remembers"), edge("e-chat", "e-file", "reads/writes"),
        edge("e-project", "e-file", "owns"),
    ];
    finish(View { kind: "erd".into(), title: "ERD — local data entities".into(),
        lanes: vec![("LOCAL DATA".into(), 36, 430)], nodes, edges, items: vec![], height: 0 })
}

fn class(_g: &Graph) -> View {
    let classes = [
        ("c-graph", "Graph", "nodes · edges · summary()"),
        ("c-node", "Node", "id · label · kind · x · y"),
        ("c-edge", "Edge", "from · to · relation"),
        ("c-engine", "Engine", "route() · explain_route()"),
        ("c-state", "AppState", "tasks · memory · save()"),
        ("c-view", "Diagram View", "lanes · items · export"),
    ];
    let mut nodes = vec![];
    for (i, (id, label, sub)) in classes.iter().enumerate() {
        nodes.push(node(id, label, "kernel", sub, col((i % 3) as i64) + 135, 96 + (i / 3) as i64 * 200));
    }
    let edges = vec![
        edge("c-graph", "c-node", "has many"), edge("c-graph", "c-edge", "has many"),
        edge("c-engine", "c-graph", "reads"), edge("c-state", "c-graph", "builds"),
        edge("c-view", "c-graph", "renders"),
    ];
    finish(View { kind: "class".into(), title: "Class — core types".into(),
        lanes: vec![("CORE TYPES".into(), 36, 430)], nodes, edges, items: vec![], height: 0 })
}

fn waterfall(_g: &Graph) -> View {
    let phases = [
        ("Acknowledge", "instant", 90, 180), ("Route + graph read", "microseconds", 200, 260),
        ("Known answer", "no model", 330, 300), ("Local model", "simple/private", 460, 380),
        ("Provider (opt-in)", "hard public only", 590, 420), ("Save + show", "state + reply", 730, 300),
    ];
    let mut items = vec![];
    for (i, (label, sub, x, w)) in phases.iter().enumerate() {
        items.push(item(label, sub, *x, 110 + i as i64 * 76, *w, 52, "bar"));
    }
    finish(View { kind: "waterfall".into(), title: "Waterfall — where time goes (shape, not measured timings)".into(),
        lanes: vec![("REQUEST PHASES".into(), 36, 540)], nodes: vec![], edges: vec![], items, height: 0 })
}

impl View {
    pub fn to_json(&self) -> String {
        let lanes = self.lanes.iter().map(|(t, y, h)| format!(
            "{{\"title\":\"{}\",\"y\":{},\"h\":{}}}", json_escape(t), y, h)).collect::<Vec<_>>().join(",");
        let nodes = self.nodes.iter().map(|n| format!(
            "{{\"id\":\"{}\",\"label\":\"{}\",\"kind\":\"{}\",\"sub\":\"{}\",\"x\":{},\"y\":{}}}",
            json_escape(&n.id), json_escape(&n.label), n.kind, json_escape(&n.sub), n.x, n.y))
            .collect::<Vec<_>>().join(",");
        let edges = self.edges.iter().map(|e| format!(
            "{{\"from\":\"{}\",\"to\":\"{}\",\"label\":\"{}\",\"relation\":\"{}\"}}",
            json_escape(&e.from), json_escape(&e.to), json_escape(&e.label), e.relation))
            .collect::<Vec<_>>().join(",");
        let items = self.items.iter().map(|i| format!(
            "{{\"label\":\"{}\",\"sub\":\"{}\",\"x\":{},\"y\":{},\"w\":{},\"h\":{},\"kind\":\"{}\"}}",
            json_escape(&i.label), json_escape(&i.sub), i.x, i.y, i.w, i.h, i.kind))
            .collect::<Vec<_>>().join(",");
        format!("{{\"ok\":true,\"type\":\"{}\",\"title\":\"{}\",\"height\":{},\"lanes\":[{}],\"nodes\":[{}],\"edges\":[{}],\"items\":[{}]}}",
            self.kind, json_escape(&self.title), self.height, lanes, nodes, edges, items)
    }
}

/// Local architecture diagnosis from the graph itself. No network,
/// no model: counts, hubs, disconnected parts and honest warnings.
pub fn diagnosis(g: &Graph, open_tasks: usize, done_tasks: usize, approvals: usize,
                 provider_configured: bool) -> String {
    let mut findings: Vec<(&str, String, String)> = vec![];
    let degree = |id: &str| g.edges.iter().filter(|e| e.from == id || e.to == id).count();
    findings.push(("info", "Graph shape".into(),
        format!("{} nodes, {} edges. Busiest node: {} with {} relations.",
            g.nodes.len(), g.edges.len(), label_of(g, "kernel"), degree("kernel"))));
    findings.push(("warn", "Channels not connected".into(),
        "WhatsApp and Telegram are not connected in this local build; the graph says so instead of pretending.".into()));
    if provider_configured {
        findings.push(("info", "Provider configured".into(),
            "Hard public work may use your provider; private and simple work stays local.".into()));
    } else {
        findings.push(("warn", "Provider off".into(),
            "No provider key is configured, so hard public work falls back locally. That is safe, but weaker.".into()));
    }
    if sub_of(g, "model").contains("stand-in") {
        findings.push(("warn", "Stand-in model".into(),
            "The default model is a deterministic stand-in. Configure a local model port or your own provider key for real answers.".into()));
    }
    let projects: Vec<&Node> = g.nodes.iter().filter(|n| n.kind == "project").collect();
    for p in &projects {
        let has_task = g.edges.iter().any(|e| &e.from == &p.id);
        if !has_task {
            findings.push(("info", format!("Project '{}' has no tasks shown", p.label),
                "Add a task to it or it stays an empty branch in the graph.".into()));
        }
    }
    findings.push(("info", "Work".into(),
        format!("{} open tasks, {} done, across {} projects shown.", open_tasks, done_tasks, projects.len())));
    if approvals > 0 {
        findings.push(("warn", format!("{} held approval(s)", approvals),
            "Danger requests are held and never executed. Review them in Approvals.".into()));
    } else {
        findings.push(("ok", "No held approvals".into(), "Nothing dangerous is waiting.".into()));
    }
    let isolated = g.nodes.iter().filter(|n| degree(&n.id) == 0).count();
    if isolated > 0 {
        findings.push(("warn", format!("{} isolated node(s)", isolated),
            "Nodes with no relations usually mean missing wiring.".into()));
    } else {
        findings.push(("ok", "No isolated nodes".into(), "Every node in the graph is connected.".into()));
    }
    let items = findings.iter().map(|(level, title, detail)| format!(
        "{{\"level\":\"{}\",\"title\":\"{}\",\"detail\":\"{}\"}}",
        level, json_escape(title), json_escape(detail))).collect::<Vec<_>>().join(",");
    format!("{{\"ok\":true,\"summary\":\"{}\",\"findings\":[{}]}}", json_escape(&g.summary()), items)
}

/// Explain a unified diff the user pastes locally: files, +/- counts,
/// areas touched and risk flags. Nothing leaves the device.
pub fn explain_diff(diff: &str) -> String {
    let mut files: Vec<(String, usize, usize)> = vec![];
    let mut secretish = 0usize;
    let mut deleted = 0usize;
    for line in diff.lines() {
        if let Some(rest) = line.strip_prefix("diff --git ") {
            let path = rest.split_whitespace().nth(1).unwrap_or("").trim_start_matches("b/").to_string();
            files.push((path, 0, 0));
            continue;
        }
        if line.starts_with("deleted file") { deleted += 1; }
        if files.is_empty() { continue; }
        let last = files.len() - 1;
        if line.starts_with('+') && !line.starts_with("+++") {
            files[last].1 += 1;
            let low = line.to_lowercase();
            if ["api_key", "apikey", "password", "secret", "token"].iter().any(|w| low.contains(w)) {
                secretish += 1;
            }
        } else if line.starts_with('-') && !line.starts_with("---") {
            files[last].2 += 1;
        }
    }
    let adds: usize = files.iter().map(|f| f.1).sum();
    let dels: usize = files.iter().map(|f| f.2).sum();
    let area = |p: &str| -> &'static str {
        if p.contains(".github/workflows") { "CI workflows" }
        else if p.ends_with(".html") || p.contains("/ui") { "UI" }
        else if p.contains("test") { "tests" }
        else if p.ends_with(".md") { "docs" }
        else if p.ends_with(".toml") || p.ends_with(".lock") || p.ends_with(".json") { "config/build" }
        else { "code" }
    };
    let mut areas: Vec<&str> = files.iter().map(|f| area(&f.0)).collect();
    areas.sort(); areas.dedup();
    let mut notes: Vec<String> = vec![];
    if files.is_empty() {
        notes.push("No 'diff --git' file headers found. Paste a unified diff (git diff / PR diff) and try again.".into());
    } else {
        notes.push(format!("{} file(s) changed: +{} / -{} lines. Areas: {}.",
            files.len(), adds, dels, areas.join(", ")));
    }
    if files.iter().any(|f| f.0.contains(".github/workflows")) {
        notes.push("Touches CI workflows: review carefully; workflow changes run with repository permissions.".into());
    }
    if secretish > 0 {
        notes.push(format!("{} added line(s) mention key/password/secret/token. Check no real secret value is committed.", secretish));
    }
    if deleted > 0 {
        notes.push(format!("{} file(s) deleted. Confirm nothing still references them.", deleted));
    }
    for f in &files {
        if f.1 + f.2 > 300 {
            notes.push(format!("Large change in {} (+{} / -{}): split or review in parts.", f.0, f.1, f.2));
        }
    }
    if files.iter().any(|f| area(&f.0) == "code") && !files.iter().any(|f| area(&f.0) == "tests") {
        notes.push("Code changed with no test files in this diff.".into());
    }
    let file_json = files.iter().map(|f| format!(
        "{{\"path\":\"{}\",\"adds\":{},\"dels\":{},\"area\":\"{}\"}}",
        json_escape(&f.0), f.1, f.2, area(&f.0))).collect::<Vec<_>>().join(",");
    let note_json = notes.iter().map(|n| format!("\"{}\"", json_escape(n))).collect::<Vec<_>>().join(",");
    format!("{{\"ok\":true,\"files\":[{}],\"adds\":{},\"dels\":{},\"notes\":[{}]}}",
        file_json, adds, dels, note_json)
}

/// Excalidraw scene JSON for the architecture graph: rectangles,
/// labels and arrows that open in Excalidraw as editable elements.
pub fn excalidraw(g: &Graph) -> String {
    let mut els: Vec<String> = vec![];
    let mut seed = 1000i64;
    let mut next = || { seed += 7; seed };
    for n in &g.nodes {
        let s = next();
        els.push(format!(
            "{{\"id\":\"{}\",\"type\":\"rectangle\",\"x\":{},\"y\":{},\"width\":220,\"height\":80,\"angle\":0,\"strokeColor\":\"#ffb648\",\"backgroundColor\":\"#241d16\",\"fillStyle\":\"solid\",\"strokeWidth\":2,\"strokeStyle\":\"solid\",\"roughness\":0,\"opacity\":100,\"groupIds\":[],\"frameId\":null,\"roundness\":{{\"type\":3}},\"seed\":{},\"version\":1,\"versionNonce\":{},\"isDeleted\":false,\"boundElements\":null,\"updated\":1,\"link\":null,\"locked\":false}}",
            json_escape(&n.id), n.x, n.y, s, s));
        let s = next();
        els.push(format!(
            "{{\"id\":\"{}-label\",\"type\":\"text\",\"x\":{},\"y\":{},\"width\":190,\"height\":44,\"angle\":0,\"strokeColor\":\"#f5efe6\",\"backgroundColor\":\"transparent\",\"fillStyle\":\"solid\",\"strokeWidth\":2,\"strokeStyle\":\"solid\",\"roughness\":0,\"opacity\":100,\"groupIds\":[],\"frameId\":null,\"roundness\":null,\"seed\":{},\"version\":1,\"versionNonce\":{},\"isDeleted\":false,\"boundElements\":null,\"updated\":1,\"link\":null,\"locked\":false,\"fontSize\":16,\"fontFamily\":1,\"text\":\"{}\\n{}\",\"textAlign\":\"left\",\"verticalAlign\":\"top\",\"containerId\":null,\"originalText\":\"{}\\n{}\",\"lineHeight\":1.25}}",
            json_escape(&n.id), n.x + 14, n.y + 14, s, s,
            json_escape(&n.label), json_escape(&n.sub), json_escape(&n.label), json_escape(&n.sub)));
    }
    for (i, e) in g.edges.iter().enumerate() {
        let (Some(a), Some(b)) = (g.node(&e.from), g.node(&e.to)) else { continue };
        let (x1, y1) = (a.x + 110, a.y + 40);
        let (dx, dy) = (b.x + 110 - x1, b.y + 40 - y1);
        let s = next();
        els.push(format!(
            "{{\"id\":\"edge-{}\",\"type\":\"arrow\",\"x\":{},\"y\":{},\"width\":{},\"height\":{},\"angle\":0,\"strokeColor\":\"#ffb648\",\"backgroundColor\":\"transparent\",\"fillStyle\":\"solid\",\"strokeWidth\":2,\"strokeStyle\":\"dashed\",\"roughness\":0,\"opacity\":100,\"groupIds\":[],\"frameId\":null,\"roundness\":{{\"type\":2}},\"seed\":{},\"version\":1,\"versionNonce\":{},\"isDeleted\":false,\"boundElements\":null,\"updated\":1,\"link\":null,\"locked\":false,\"points\":[[0,0],[{},{}]],\"lastCommittedPoint\":null,\"startBinding\":null,\"endBinding\":null,\"startArrowhead\":null,\"endArrowhead\":\"arrow\"}}",
            i, x1, y1, dx.abs(), dy.abs(), s, s, dx, dy));
    }
    format!("{{\"type\":\"excalidraw\",\"version\":2,\"source\":\"mute-local\",\"elements\":[{}],\"appState\":{{\"gridSize\":null,\"viewBackgroundColor\":\"#0b0908\"}},\"files\":{{}}}}",
        els.join(","))
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

/// Stored-entry ZIP (no compression): enough for PPTX, no library.
fn zip_stored(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out: Vec<u8> = vec![];
    let mut central: Vec<u8> = vec![];
    for (name, data) in entries {
        let offset = out.len() as u32;
        let crc = crc32(data);
        let (n, size) = (name.len() as u16, data.len() as u32);
        out.extend_from_slice(&0x0403_4B50u32.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes()); // version
        out.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 flag
        out.extend_from_slice(&0u16.to_le_bytes()); // stored
        out.extend_from_slice(&0u16.to_le_bytes()); // time
        out.extend_from_slice(&0x21u16.to_le_bytes()); // date 1980-01-01
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&n.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(data);

        central.extend_from_slice(&0x0201_4B50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&0x0800u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0x21u16.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&n.to_le_bytes());
        central.extend_from_slice(&[0u8; 12]); // extra, comment, disk, attrs
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name.as_bytes());
    }
    let central_offset = out.len() as u32;
    let count = entries.len() as u16;
    out.extend_from_slice(&central);
    out.extend_from_slice(&0x0605_4B50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&(central.len() as u32).to_le_bytes());
    out.extend_from_slice(&central_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

/// One-slide PPTX of the architecture graph: title, node shapes with
/// labels, dashed connectors. Generated locally, no library.
pub fn pptx(g: &Graph) -> Vec<u8> {
    let height = (g.nodes.iter().map(|n| n.y).max().unwrap_or(0) + 116).max(400) as f64;
    let (sw, sh) = (12_192_000f64, 6_858_000f64); // 16:9 EMU
    let scale = ((sw - 600_000.0) / 1120.0).min((sh - 1_100_000.0) / height);
    let px = |x: i64| (300_000.0 + x as f64 * scale) as i64;
    let py = |y: i64| (900_000.0 + y as f64 * scale) as i64;
    let mut shapes = String::new();
    let mut id = 2usize;
    for e in &g.edges {
        let (Some(a), Some(b)) = (g.node(&e.from), g.node(&e.to)) else { continue };
        let (x1, y1) = (px(a.x + 110), py(a.y + 40));
        let (x2, y2) = (px(b.x + 110), py(b.y + 40));
        let (x, y) = (x1.min(x2), y1.min(y2));
        let flip = format!("{}{}", if x2 < x1 { " flipH=\"1\"" } else { "" },
                           if y2 < y1 { " flipV=\"1\"" } else { "" });
        shapes.push_str(&format!(
            "<p:cxnSp><p:nvCxnSpPr><p:cNvPr id=\"{id}\" name=\"edge\"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm{flip}><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{}\" cy=\"{}\"/></a:xfrm><a:prstGeom prst=\"line\"><a:avLst/></a:prstGeom><a:ln w=\"19050\"><a:solidFill><a:srgbClr val=\"FFB648\"/></a:solidFill><a:prstDash val=\"dash\"/></a:ln></p:spPr></p:cxnSp>",
            (x2 - x1).abs().max(1), (y2 - y1).abs().max(1)));
        id += 1;
    }
    for n in &g.nodes {
        shapes.push_str(&format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"{}\"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></a:xfrm><a:prstGeom prst=\"roundRect\"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val=\"241D16\"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val=\"FFD9A0\"/></a:solidFill></a:ln></p:spPr><p:txBody><a:bodyPr wrap=\"square\"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang=\"en\" sz=\"1100\" b=\"1\"><a:solidFill><a:srgbClr val=\"F5EFE6\"/></a:solidFill></a:rPr><a:t>{}</a:t></a:r></a:p><a:p><a:r><a:rPr lang=\"en\" sz=\"800\"><a:solidFill><a:srgbClr val=\"C9BEB0\"/></a:solidFill></a:rPr><a:t>{}</a:t></a:r></a:p></p:txBody></p:sp>",
            xml_escape(&n.id), px(n.x), py(n.y), (220.0 * scale) as i64, (80.0 * scale) as i64,
            xml_escape(&n.label), xml_escape(&n.sub)));
        id += 1;
    }
    let slide = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<p:sld xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val=\"0B0908\"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"title\"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"300000\" y=\"200000\"/><a:ext cx=\"11000000\" cy=\"600000\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang=\"en\" sz=\"2400\" b=\"1\"><a:solidFill><a:srgbClr val=\"F5EFE6\"/></a:solidFill></a:rPr><a:t>Mute graph — architecture, tasks, relations</a:t></a:r></a:p></p:txBody></p:sp>{shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>");
    let content_types = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/ppt/presentation.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml\"/><Override PartName=\"/ppt/slides/slide1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slide+xml\"/><Override PartName=\"/ppt/slideLayouts/slideLayout1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml\"/><Override PartName=\"/ppt/slideMasters/slideMaster1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml\"/><Override PartName=\"/ppt/theme/theme1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.theme+xml\"/></Types>";
    let rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"ppt/presentation.xml\"/></Relationships>";
    let presentation = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<p:presentation xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"><p:sldMasterIdLst><p:sldMasterId id=\"2147483648\" r:id=\"rId1\"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id=\"256\" r:id=\"rId2\"/></p:sldIdLst><p:sldSz cx=\"12192000\" cy=\"6858000\"/><p:notesSz cx=\"6858000\" cy=\"9144000\"/></p:presentation>";
    let presentation_rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster\" Target=\"slideMasters/slideMaster1.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide\" Target=\"slides/slide1.xml\"/></Relationships>";
    let slide_rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout\" Target=\"../slideLayouts/slideLayout1.xml\"/></Relationships>";
    let layout = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<p:sldLayout xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\" type=\"blank\" preserve=\"1\"><p:cSld name=\"Blank\"><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>";
    let layout_rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster\" Target=\"../slideMasters/slideMaster1.xml\"/></Relationships>";
    let master = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<p:sldMaster xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/><p:sldLayoutIdLst><p:sldLayoutId id=\"2147483649\" r:id=\"rId1\"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>";
    let master_rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout\" Target=\"../slideLayouts/slideLayout1.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme\" Target=\"../theme/theme1.xml\"/></Relationships>";
    let theme = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<a:theme xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" name=\"Mute\"><a:themeElements><a:clrScheme name=\"Mute\"><a:dk1><a:sysClr val=\"windowText\" lastClr=\"000000\"/></a:dk1><a:lt1><a:sysClr val=\"window\" lastClr=\"FFFFFF\"/></a:lt1><a:dk2><a:srgbClr val=\"1F1A15\"/></a:dk2><a:lt2><a:srgbClr val=\"F5EFE6\"/></a:lt2><a:accent1><a:srgbClr val=\"FFB648\"/></a:accent1><a:accent2><a:srgbClr val=\"FFD9A0\"/></a:accent2><a:accent3><a:srgbClr val=\"C9BEB0\"/></a:accent3><a:accent4><a:srgbClr val=\"9A8F80\"/></a:accent4><a:accent5><a:srgbClr val=\"6B5D4F\"/></a:accent5><a:accent6><a:srgbClr val=\"3A3128\"/></a:accent6><a:hlink><a:srgbClr val=\"FFB648\"/></a:hlink><a:folHlink><a:srgbClr val=\"C9BEB0\"/></a:folHlink></a:clrScheme><a:fontScheme name=\"Mute\"><a:majorFont><a:latin typeface=\"Calibri\"/></a:majorFont><a:minorFont><a:latin typeface=\"Calibri\"/></a:minorFont></a:fontScheme><a:fmtScheme name=\"Mute\"><a:fillStyleLst><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w=\"9525\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill></a:ln><a:ln w=\"9525\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill></a:ln><a:ln w=\"9525\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>";
    zip_stored(&[
        ("[Content_Types].xml", content_types.as_bytes()),
        ("_rels/.rels", rels.as_bytes()),
        ("ppt/presentation.xml", presentation.as_bytes()),
        ("ppt/_rels/presentation.xml.rels", presentation_rels.as_bytes()),
        ("ppt/slides/slide1.xml", slide.as_bytes()),
        ("ppt/slides/_rels/slide1.xml.rels", slide_rels.as_bytes()),
        ("ppt/slideLayouts/slideLayout1.xml", layout.as_bytes()),
        ("ppt/slideLayouts/_rels/slideLayout1.xml.rels", layout_rels.as_bytes()),
        ("ppt/slideMasters/slideMaster1.xml", master.as_bytes()),
        ("ppt/slideMasters/_rels/slideMaster1.xml.rels", master_rels.as_bytes()),
        ("ppt/theme/theme1.xml", theme.as_bytes()),
    ])
}
