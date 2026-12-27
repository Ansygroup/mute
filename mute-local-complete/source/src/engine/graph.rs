//! Structured graph at the heart of local Mute (original code).
//!
//! One graph describes architecture, projects, tasks and their
//! relations. The engine reads it for status, route explanation and
//! reply context; the Diagrams screen renders and edits the same
//! graph (positions/labels as a local patch). It is data, not a
//! picture: every node/edge here is queryable by the kernel.

use crate::engine::local_free::{json_escape, json_string_field};
use crate::engine::router::Route;

#[derive(Clone, Debug)]
pub struct Node {
    pub id: String,
    pub label: String,
    pub kind: &'static str, // person|ui|kernel|model|provider|state|gate|channel|project|task
    pub sub: String,
    pub x: i64,
    pub y: i64,
}

#[derive(Clone, Debug)]
pub struct Edge {
    pub from: String,
    pub to: String,
    pub label: String,
    pub relation: &'static str, // asks|loopback|routes|reads|holds|contains|blocked
}

#[derive(Clone, Debug, Default)]
pub struct Graph {
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

pub struct LocalFacts<'a> {
    pub tasks: &'a [(u64, String, String, bool)], // id,title,project,done
    pub projects: &'a [String],
    pub memory_notes: usize,
    pub files: usize,
    pub approvals: usize,
    pub channel_messages: usize,
    pub model_label: &'a str,
    pub provider_configured: bool,
}

fn node(id: &str, label: &str, kind: &'static str, sub: String, x: i64, y: i64) -> Node {
    Node { id: id.into(), label: label.into(), kind, sub, x, y }
}
fn edge(from: &str, to: &str, label: &str, relation: &'static str) -> Edge {
    Edge { from: from.into(), to: to.into(), label: label.into(), relation }
}

impl Graph {
    /// Architecture graph for this local build, extended with the
    /// user's real projects/tasks as nodes and containment edges.
    pub fn from_local(f: &LocalFacts) -> Self {
        let open = f.tasks.iter().filter(|t| !t.3).count();
        // Tidy lane layout on a 1120-wide canvas, 220x80 nodes in
        // four columns (x = 40/310/580/850, 50px gutters for the
        // dashed route). Lane 1: request path. Lane 2: control and
        // state. Then projects, then tasks, four to a row.
        let mut g = Graph {
            nodes: vec![
                node("you", "You", "person", "local user".into(), 40, 78),
                node("ui", "Mute UI", "ui", "black room · English LTR".into(), 310, 78),
                node("kernel", "Rust kernel", "kernel", "router · instant · graph".into(), 580, 78),
                node("model", "Local model", "model", f.model_label.into(), 850, 78),
                node("channels", "Channels", "channel",
                     format!("WhatsApp/Telegram not connected · {} local msgs", f.channel_messages), 40, 252),
                node("approvals", "Approvals", "gate",
                     format!("{} held · danger never run", f.approvals), 310, 252),
                node("state", "Local state", "state",
                     format!("{} tasks · {} memory · {} files", open, f.memory_notes, f.files), 580, 252),
                node("provider", "Provider", "provider",
                     if f.provider_configured { "opt-in configured".into() } else { "opt-in only · your key".into() }, 850, 252),
            ],
            edges: vec![
                edge("you", "ui", "asks", "asks"),
                edge("ui", "kernel", "loopback", "loopback"),
                edge("kernel", "model", "simple/private", "routes"),
                edge("kernel", "provider", "hard public only", "routes"),
                edge("kernel", "state", "reads/writes", "reads"),
                edge("kernel", "approvals", "danger hold", "holds"),
                edge("channels", "kernel", "not connected", "blocked"),
            ],
        };
        // Projects and tasks are first-class graph data, capped so the
        // diagram stays readable; counts in `state` remain exact.
        // Projects sit in their own lane (four to a row); the tasks
        // lane starts below however many project rows there are.
        let shown_projects = f.projects.len().min(6);
        let project_rows = ((shown_projects.max(1) + 3) / 4) as i64;
        let tasks_y = 426 + project_rows * 104 + 70;
        for (i, p) in f.projects.iter().take(6).enumerate() {
            let id = format!("project:{}", i);
            g.nodes.push(node(&id, p, "project", "project".into(),
                              40 + (i as i64 % 4) * 270, 426 + (i as i64 / 4) * 104));
            g.edges.push(edge("state", &id, "contains", "contains"));
            for t in f.tasks.iter().filter(|t| &t.2 == p).take(4) {
                let tid = format!("task:{}", t.0);
                let idx = g.nodes.iter().filter(|n| n.kind == "task").count() as i64;
                g.nodes.push(node(&tid, &t.1, "task",
                                  if t.3 { "done".into() } else { "open".into() },
                                  40 + (idx % 4) * 270, tasks_y + (idx / 4) * 104));
                g.edges.push(edge(&id, &tid, "contains", "contains"));
            }
        }
        g
    }

    pub fn node(&self, id: &str) -> Option<&Node> {
        self.nodes.iter().find(|n| n.id == id)
    }
    fn label(&self, id: &str) -> String {
        self.node(id).map(|n| n.label.clone()).unwrap_or_else(|| id.into())
    }

    /// One-line status the engine/UI report from the graph itself.
    pub fn summary(&self) -> String {
        let projects = self.nodes.iter().filter(|n| n.kind == "project").count();
        let tasks = self.nodes.iter().filter(|n| n.kind == "task").count();
        format!("{} nodes ({} projects, {} tasks shown), {} edges; {}; danger held at {}",
                self.nodes.len(), projects, tasks, self.edges.len(),
                self.node("channels").map(|n| n.sub.clone()).unwrap_or_else(|| "channels not connected".into()),
                self.label("approvals"))
    }

    /// Route explanation as a graph path, e.g.
    /// "You -> Mute UI -> Rust kernel -> Local model (simple/private)".
    pub fn explain_route(&self, route: Route) -> String {
        let (target, why) = match route {
            Route::Local | Route::Cheap => ("model", "simple/private stays local"),
            Route::Strong => ("provider", "hard public work only"),
            Route::ApprovalHold => ("approvals", "danger is held, never executed"),
            Route::Abstain => ("kernel", "not sure, asks again"),
        };
        format!("{} -> {} -> {} -> {} ({})",
                self.label("you"), self.label("ui"), self.label("kernel"),
                self.label(target), why)
    }

    /// Small context card for the model: the relevant graph slice for
    /// this route, so replies know the real local structure/state.
    pub fn context_card(&self, route: Route) -> String {
        let mut card = format!("[mute-graph] {}\nroute: {}\n", self.summary(), self.explain_route(route));
        for id in ["model", "provider", "state", "approvals", "channels"] {
            if let Some(n) = self.node(id) {
                card.push_str(&format!("- {} ({}): {}\n", n.label, n.kind, n.sub));
            }
        }
        card
    }

    /// Apply a UI edit patch (positions/labels) onto graph data.
    /// Positions only apply from layout-2 patches (the lane layout);
    /// older patches keep their labels but not their old positions,
    /// so a saved messy layout never overrides the tidy lanes.
    pub fn apply_patch(&mut self, patch: &str) {
        if patch.trim().is_empty() { return; }
        let layout2 = patch.contains("\"layout\":2") || patch.contains("\"layout\": 2");
        for n in self.nodes.iter_mut() {
            if let Some(at) = patch.find(&format!("\"{}\"", n.id)) {
                let rest = &patch[at..];
                if layout2 {
                    if let Some(x) = patch_num(rest, "x") { n.x = x.clamp(16, 884); }
                    if let Some(y) = patch_num(rest, "y") { n.y = y.clamp(16, 4000); }
                }
                if let Some(l) = json_string_field(rest, "label") {
                    if !l.trim().is_empty() && l.len() <= 80 { n.label = l; }
                }
            }
        }
    }

    pub fn to_json(&self) -> String {
        let nodes = self.nodes.iter().map(|n| format!(
            "{{\"id\":\"{}\",\"label\":\"{}\",\"kind\":\"{}\",\"sub\":\"{}\",\"x\":{},\"y\":{}}}",
            json_escape(&n.id), json_escape(&n.label), n.kind, json_escape(&n.sub), n.x, n.y))
            .collect::<Vec<_>>().join(",");
        let edges = self.edges.iter().map(|e| format!(
            "{{\"from\":\"{}\",\"to\":\"{}\",\"label\":\"{}\",\"relation\":\"{}\"}}",
            json_escape(&e.from), json_escape(&e.to), json_escape(&e.label), e.relation))
            .collect::<Vec<_>>().join(",");
        format!("{{\"nodes\":[{}],\"edges\":[{}],\"summary\":\"{}\"}}",
                nodes, edges, json_escape(&self.summary()))
    }
}

fn patch_num(rest: &str, field: &str) -> Option<i64> {
    let at = rest.find(&format!("\"{field}\""))?;
    let tail = rest[at..].split(':').nth(1)?.trim_start();
    let digits: String = tail.chars().take_while(|c| c.is_ascii_digit() || *c == '-').collect();
    digits.parse().ok()
}
