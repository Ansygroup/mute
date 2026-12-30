//! Mute local complete — standalone single executable.
//!
//! Original Rust, std only, zero dependencies, no Python, no Electron.
//! Serves the approved black-room design on loopback only and opens it
//! in the default browser. Scope is honest: local product, stand-in model,
//! no real model/account/channel unless Ansy explicitly opts a provider
//! in through environment key slots (same gates as the local trial).
//! Danger requests are held for approval and never executed.

mod engine;

use engine::channel::{Engine, Incoming, Outcome};
use engine::channels::{self, ChannelMessage, SetupState};
use engine::diagram;
use engine::diagram_extra;
use engine::experts::{decision_json, parse_correction, Experts};
use engine::graph::{Graph, LocalFacts};
use engine::http_driver::HttpDriver;
use engine::index::{Doc, Index};
use engine::local_free::{json_escape, json_string_field, LocalFreeModel};
use engine::model::{Model, ModelReply, StandInModel};
use engine::providers::{default_catalog, ProviderRegistry};
use engine::router::Route;
use engine::swarm;
use engine::pcp::{self, PcpAgent, PcpAudit, PcpLink, PcpMessage, PcpQueueItem, PcpWrite};
use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

struct BoxModel(Box<dyn Model>);
impl Model for BoxModel {
    fn name(&self) -> &'static str {
        self.0.name()
    }
    fn complete(&mut self, route: Route, prompt: &str, card: &str) -> ModelReply {
        self.0.complete(route, prompt, card)
    }
}

struct RegistryModel(ProviderRegistry<BoxModel, HttpDriver<engine::http_driver::AutoTransport>>);
impl Model for RegistryModel {
    fn name(&self) -> &'static str {
        "provider-registry"
    }
    fn complete(&mut self, route: Route, prompt: &str, card: &str) -> ModelReply {
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        self.0.complete(route, prompt, card, now_ms).reply
    }
}

/// Same provider gates as the local trial: OFF unless MUTE_PROVIDER_HTTP=1
/// plus a key slot present plus an explicit model (and endpoint for
/// Cloudflare). Key values are never read here, only presence.
fn configure_providers(
    catalog: &mut [engine::providers::CatalogEntry],
    driver: &mut HttpDriver<engine::http_driver::AutoTransport>,
) {
    let http_enabled = std::env::var("MUTE_PROVIDER_HTTP").as_deref() == Ok("1");
    for e in catalog.iter_mut() {
        e.key_present = false;
        if !http_enabled {
            continue;
        }
        let prefix = match e.id {
            "cloudflare-workers-ai" => "MUTE_CLOUDFLARE",
            "groq" => "MUTE_GROQ",
            "nvidia-nim" => "MUTE_NVIDIA_NIM",
            "openrouter-free" => "MUTE_OPENROUTER",
            _ => continue,
        };
        if std::env::var_os(e.key_slot).is_none() {
            continue;
        }
        let model_var = format!("{prefix}_MODEL");
        let Ok(model) = std::env::var(&model_var) else {
            eprintln!("Mute: provider {} disabled: {model_var} not set", e.id);
            continue;
        };
        let model = model.trim().to_string();
        if model.is_empty()
            || model.len() > 128
            || !model.chars().all(|c| c.is_ascii_graphic() && !matches!(c, '"' | '\\'))
        {
            eprintln!("Mute: provider {} disabled: {model_var} invalid", e.id);
            continue;
        }
        let endpoint_var = format!("{prefix}_ENDPOINT");
        match std::env::var(&endpoint_var) {
            Ok(url) => {
                if driver.set_endpoint(e.id, url.trim()).is_err() {
                    eprintln!("Mute: provider {} disabled: {endpoint_var} invalid", e.id);
                    continue;
                }
            }
            Err(_) => {
                if driver.endpoint(e.id).is_none() {
                    eprintln!("Mute: provider {} disabled: {endpoint_var} required", e.id);
                    continue;
                }
            }
        }
        e.model = Box::leak(model.into_boxed_str());
        e.key_present = true;
        eprintln!("Mute: provider {} enabled (key slot present, model configured)", e.id);
    }
}

fn build_engine() -> Engine {
    let port: Option<u16> = std::env::var("MUTE_LOCAL_MODEL_PORT")
        .ok()
        .and_then(|v| v.parse().ok());
    let local: Box<dyn Model> = match port {
        Some(p) => Box::new(LocalFreeModel::new(p)),
        None => Box::new(StandInModel::default()),
    };
    let mut catalog = default_catalog();
    let mut driver = HttpDriver::new();
    configure_providers(&mut catalog, &mut driver);
    let registry = ProviderRegistry::new(BoxModel(local), driver, catalog)
        .expect("one key per provider");
    let trial_index = Index::build(vec![
        Doc {
            source: "local-status".into(),
            lines: vec![
                "Mute local status: running locally; model is a deterministic stand-in unless a local model port or provider is configured.".into(),
                "No real model, provider key, account, channel, publishing, or money action is connected.".into(),
            ],
        },
        Doc {
            source: "local-guide".into(),
            lines: vec![
                "Mute local guide: danger is held for approval and nothing is executed.".into(),
                "Known status answers come from this local index without a model.".into(),
                "Hard public work declares local fallback when no provider is configured.".into(),
            ],
        },
    ]);
    let mut engine = Engine::new(trial_index).with_model(Box::new(RegistryModel(registry)));
    if let Ok(path) = std::env::var("MUTE_ENGINE_LEDGER") {
        if !path.is_empty() {
            engine = match engine.with_ledger(&PathBuf::from(&path)) {
                Ok(e) => e,
                Err(err) => {
                    eprintln!("Mute: ledger unavailable: {err:?}");
                    std::env::remove_var("MUTE_ENGINE_LEDGER");
                    return build_engine();
                }
            };
        }
    }
    engine
}

fn route_name(route: Route) -> &'static str {
    match route {
        Route::Local => "local",
        Route::Cheap => "cheap",
        Route::Strong => "strong",
        Route::ApprovalHold => "approval_hold",
        Route::Abstain => "abstain",
    }
}

static SEQ: AtomicU64 = AtomicU64::new(1);


#[derive(Clone, Default)]
struct Task { id: u64, title: String, project: String, done: bool }
#[derive(Clone, Default)]
struct Note { id: u64, text: String }
#[derive(Clone, Default)]
struct LocalFile { id: u64, name: String, content: String }
#[derive(Clone, Default)]
struct Approval { id: u64, text: String, status: String }
#[derive(Clone, Default)]
struct ChatLine { role: String, text: String }

#[derive(Default)]
struct AppState {
    path: PathBuf,
    next_id: u64,
    onboarded: bool,
    provider_opt_in: bool,
    background_name: String,
    projects: Vec<String>,
    tasks: Vec<Task>,
    memory: Vec<Note>,
    files: Vec<LocalFile>,
    approvals: Vec<Approval>,
    /// Held actions that can actually be released: action text, hash, expiry.
    /// Kept beside the display list so the UI and the JSON stay unchanged.
    approvals_held: Vec<engine::approval::Held>,
    chat: Vec<ChatLine>,
    /// Diagram edit patch (JSON text): node positions/labels edited
    /// offline in the Diagrams screen. Empty = default layout.
    diagram_patch: String,
    /// Drift-guard baseline snapshot of the core graph (local).
    diagram_baseline: String,
    /// Last imported Mermaid source (local), so import is state,
    /// not an island: it feeds explainer/context summaries.
    mermaid_source: String,
    /// Diagram style preset + viewer locale (LTR only).
    diagram_preset: String,
    diagram_locale: String,
    /// Local correction traces for Mute's own decision experts.
    corrections: Vec<engine::experts::Example>,
    /// WhatsApp/Telegram setup state + local inbox/outbox.
    /// No secrets, no external sending; see engine::channels.
    channel_setup: std::collections::HashMap<String, String>,
    channel_messages: Vec<ChannelMessage>,
    /// PCP: short-lived revocable scoped links (read/write/queue)
    /// + audit + exact write approvals + registered agents + shared
    /// task queue. Token hashes only, never token values.
    pcp_links: Vec<PcpLink>,
    pcp_audit: Vec<PcpAudit>,
    pcp_writes: Vec<PcpWrite>,
    pcp_messages: Vec<PcpMessage>,
    pcp_agents: Vec<PcpAgent>,
    pcp_queue: Vec<PcpQueueItem>,
}

fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}
fn dec(s: &str) -> String {
    let bytes = s.as_bytes(); let mut out = Vec::new(); let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i+1..i+3], 16) { out.push(v); i += 3; continue; }
        }
        out.push(bytes[i]); i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}
fn js(s: &str) -> String { format!("\"{}\"", json_escape(s)) }
fn json_bool(body: &str, field: &str) -> Option<bool> {
    let needle = format!("\"{field}\"");
    let rest = body[body.find(&needle)? + needle.len()..].trim_start().strip_prefix(':')?.trim_start();
    if rest.starts_with("true") { Some(true) } else if rest.starts_with("false") { Some(false) } else { None }
}
fn json_u64(body: &str, field: &str) -> Option<u64> {
    let needle = format!("\"{field}\"");
    let rest = body[body.find(&needle)? + needle.len()..].trim_start().strip_prefix(':')?.trim_start();
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}
/// String array field, e.g. "titles":["a","b"] (bounded, local JSON).
fn json_string_array(body: &str, field: &str) -> Vec<String> {
    let needle = format!("\"{field}\"");
    let Some(at) = body.find(&needle) else { return Vec::new() };
    let rest = &body[at + needle.len()..];
    let (Some(a), Some(b)) = (rest.find('['), rest.find(']')) else { return Vec::new() };
    if b < a { return Vec::new() }
    let inner = &rest[a + 1..b];
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_str = false;
    let mut esc = false;
    for c in inner.chars() {
        if in_str {
            if esc { cur.push(match c { 'n' => '\n', 't' => '\t', 'r' => '\r', other => other }); esc = false; }
            else if c == '\\' { esc = true; }
            else if c == '"' { in_str = false; out.push(std::mem::take(&mut cur)); if out.len() >= 100 { break } }
            else { cur.push(c); }
        } else if c == '"' { in_str = true; }
    }
    out
}
/// Integer array field, e.g. "depends_on":[3,4] (bounded).
fn json_u64_array(body: &str, field: &str) -> Vec<u64> {
    let needle = format!("\"{field}\"");
    let Some(at) = body.find(&needle) else { return Vec::new() };
    let rest = &body[at + needle.len()..];
    let (Some(a), Some(b)) = (rest.find('['), rest.find(']')) else { return Vec::new() };
    if b < a { return Vec::new() }
    rest[a + 1..b].split(',').filter_map(|x| x.trim().parse().ok()).take(50).collect()
}

impl AppState {
    fn load() -> Self {
        let dir = std::env::var("MUTE_DATA_DIR").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from(".mute-local"));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("state.txt");
        let mut st = AppState { path, next_id: 1, projects: vec!["Personal".into()], ..Default::default() };
        if let Ok(raw) = std::fs::read_to_string(&st.path) {
            for line in raw.lines() {
                let f: Vec<&str> = line.split('\t').collect();
                match f.as_slice() {
                    ["meta", next, onboarded, provider, bg, _fmt] => {
                        st.next_id = next.parse().unwrap_or(1);
                        st.onboarded = *onboarded == "1";
                        st.provider_opt_in = *provider == "1";
                        st.background_name = dec(bg);
                    }
                    ["meta", next, onboarded, provider, bg] => {
                        st.next_id = next.parse().unwrap_or(1);
                        st.onboarded = *onboarded == "1";
                        st.provider_opt_in = *provider == "1";
                        st.background_name = dec(bg);
                    }
                    ["project", name] => { let n = dec(name); if !st.projects.contains(&n) { st.projects.push(n); } }
                    ["task", id, done, project, title] => st.tasks.push(Task { id: id.parse().unwrap_or(0), done: *done == "1", project: dec(project), title: dec(title) }),
                    ["memory", id, text] => st.memory.push(Note { id: id.parse().unwrap_or(0), text: dec(text) }),
                    ["file", id, name, content] => st.files.push(LocalFile { id: id.parse().unwrap_or(0), name: dec(name), content: dec(content) }),
                    ["approval", id, status, text] => st.approvals.push(Approval { id: id.parse().unwrap_or(0), status: dec(status), text: dec(text) }),
                    ["approval2", id, held_state, created, expires, hash, class, route, channel, peer, action] => {
                        st.approvals_held.push(engine::approval::Held {
                            id: id.parse().unwrap_or(0),
                            action: dec(action),
                            channel: dec(channel),
                            peer: dec(peer),
                            class: dec(class),
                            route: dec(route),
                            hash: dec(hash),
                            created_at: created.parse().unwrap_or(0),
                            expires_at: expires.parse().unwrap_or(0),
                            state: engine::approval::State::parse(held_state),
                        });
                    }
                    ["chat", role, text] => st.chat.push(ChatLine { role: dec(role), text: dec(text) }),
                    ["diagram", patch] => st.diagram_patch = dec(patch),
                    ["drift", baseline] => st.diagram_baseline = dec(baseline),
                    ["mermaid", src] => st.mermaid_source = dec(src),
                    ["diagram_style", preset, locale] => { st.diagram_preset = dec(preset); st.diagram_locale = dec(locale); }
                    ["correction", route, danger, private, intent, text] => {
                        if let Some(e) = parse_correction(&dec(text), route, *danger == "1", *private == "1", intent) {
                            st.corrections.push(e);
                        }
                    }
                    ["channel_setup", channel, setup] => {
                        if let Some(c) = channels::valid_channel(channel) {
                            st.channel_setup.insert(c.to_string(), SetupState::parse(setup).as_str().to_string());
                        }
                    }
                    ["channel_msg", id, channel, direction, peer, status, route, intent, task_id, text] => {
                        st.channel_messages.push(ChannelMessage {
                            id: id.parse().unwrap_or(0), channel: dec(channel),
                            direction: dec(direction), peer: dec(peer), text: dec(text),
                            status: dec(status), zero_route: dec(route),
                            zero_intent: dec(intent), task_id: task_id.parse().unwrap_or(0),
                        });
                    }
                    ["pcp_link", id, hash, label, scopes, created, expires, revoked, uses] => {
                        st.pcp_links.push(PcpLink { id: id.parse().unwrap_or(0),
                            token_hash: dec(hash), label: dec(label),
                            scopes: dec(scopes).split(',').filter(|x| !x.is_empty()).map(|x| x.to_string()).collect(),
                            created_at: created.parse().unwrap_or(0),
                            expires_at: expires.parse().unwrap_or(0),
                            revoked: *revoked == "1", uses: uses.parse().unwrap_or(0) });
                    }
                    ["pcp_audit", at, link_id, tool, result] => {
                        st.pcp_audit.push(PcpAudit { at: at.parse().unwrap_or(0),
                            link_id: link_id.parse().unwrap_or(0), tool: dec(tool), result: dec(result) });
                    }
                    ["pcp_write", id, status, title] => {
                        st.pcp_writes.push(PcpWrite { id: id.parse().unwrap_or(0),
                            kind: "task.create".into(), value: dec(title),
                            status: dec(status), ..Default::default() });
                    }
                    ["pcp_write2", id, kind, target, value, before, status, created] => {
                        st.pcp_writes.push(PcpWrite { id: id.parse().unwrap_or(0),
                            kind: dec(kind), target: dec(target), value: dec(value),
                            before: dec(before), status: dec(status),
                            created_id: created.parse().unwrap_or(0) });
                    }
                    ["pcp_msg", id, link_id, status, route, intent, text] => {
                        st.pcp_messages.push(PcpMessage { id: id.parse().unwrap_or(0),
                            link_id: link_id.parse().unwrap_or(0), text: dec(text),
                            status: dec(status), zero_route: dec(route), zero_intent: dec(intent) });
                    }
                    ["pcp_agent", id, link_id, name, role, caps, status, current, done, registered, heartbeat] => {
                        st.pcp_agents.push(PcpAgent { id: id.parse().unwrap_or(0),
                            link_id: link_id.parse().unwrap_or(0), name: dec(name),
                            role: dec(role), capabilities: dec(caps), status: dec(status),
                            current_task: current.parse().unwrap_or(0),
                            done_count: done.parse().unwrap_or(0),
                            registered_at: registered.parse().unwrap_or(0),
                            last_heartbeat: heartbeat.parse().unwrap_or(0) });
                    }
                    ["pcp_queue", id, title, detail, role, node, deps, status, claimed, lease, attempts, result, route, intent, link, created, updated] => {
                        st.pcp_queue.push(PcpQueueItem { id: id.parse().unwrap_or(0),
                            title: dec(title), detail: dec(detail), role: dec(role),
                            graph_node: dec(node),
                            depends_on: dec(deps).split(',').filter_map(|x| x.parse().ok()).collect(),
                            status: dec(status), claimed_by: claimed.parse().unwrap_or(0),
                            lease_expires: lease.parse().unwrap_or(0),
                            attempts: attempts.parse().unwrap_or(0), result: dec(result),
                            zero_route: dec(route), zero_intent: dec(intent),
                            created_by_link: link.parse().unwrap_or(0),
                            created_at: created.parse().unwrap_or(0),
                            updated_at: updated.parse().unwrap_or(0) });
                    }
                    _ => {}
                }
            }
        }
        st
    }
    fn save(&self) {
        // Format 2 adds `approval2` lines and a sixth meta field. Format 1
        // files still load (see the two meta arms and the legacy `approval`
        // arm in load); their approvals carry no action hash, so they stay
        // review-only and can never be released.
        let mut out = format!("meta\t{}\t{}\t{}\t{}\t2\n", self.next_id, self.onboarded as u8, self.provider_opt_in as u8, enc(&self.background_name));
        for p in &self.projects { out.push_str(&format!("project\t{}\n", enc(p))); }
        for t in &self.tasks { out.push_str(&format!("task\t{}\t{}\t{}\t{}\n", t.id, t.done as u8, enc(&t.project), enc(&t.title))); }
        for n in &self.memory { out.push_str(&format!("memory\t{}\t{}\n", n.id, enc(&n.text))); }
        for f in &self.files { out.push_str(&format!("file\t{}\t{}\t{}\n", f.id, enc(&f.name), enc(&f.content))); }
        for a in &self.approvals { out.push_str(&format!("approval\t{}\t{}\t{}\n", a.id, enc(&a.status), enc(&a.text))); }
        for h in &self.approvals_held {
            out.push_str(&format!(
                "approval2\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\n",
                h.id, h.state.as_str(), h.created_at, h.expires_at,
                enc(&h.hash), enc(&h.class), enc(&h.route), enc(&h.channel), enc(&h.peer), enc(&h.action)));
        }
        for c in self.chat.iter().rev().take(100).collect::<Vec<_>>().into_iter().rev() { out.push_str(&format!("chat\t{}\t{}\n", enc(&c.role), enc(&c.text))); }
        if !self.diagram_patch.is_empty() { out.push_str(&format!("diagram\t{}\n", enc(&self.diagram_patch))); }
        if !self.diagram_baseline.is_empty() { out.push_str(&format!("drift\t{}\n", enc(&self.diagram_baseline))); }
        if !self.mermaid_source.is_empty() { out.push_str(&format!("mermaid\t{}\n", enc(&self.mermaid_source))); }
        out.push_str(&format!("diagram_style\t{}\t{}\n", enc(&self.diagram_preset), enc(&self.diagram_locale)));
        for c in self.corrections.iter().rev().take(500).collect::<Vec<_>>().into_iter().rev() {
            out.push_str(&format!("correction\t{}\t{}\t{}\t{}\t{}\n",
                engine::experts::ROUTES[c.route], c.danger as u8, c.private as u8,
                engine::experts::INTENTS[c.intent], enc(&c.text)));
        }
        for (channel, setup) in &self.channel_setup {
            out.push_str(&format!("channel_setup\t{channel}\t{setup}\n"));
        }
        for m in self.channel_messages.iter().rev().take(200).collect::<Vec<_>>().into_iter().rev() {
            out.push_str(&format!("channel_msg\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\n",
                m.id, enc(&m.channel), enc(&m.direction), enc(&m.peer), enc(&m.status),
                enc(&m.zero_route), enc(&m.zero_intent), m.task_id, enc(&m.text)));
        }
        for l in &self.pcp_links {
            out.push_str(&format!("pcp_link\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\n",
                l.id, enc(&l.token_hash), enc(&l.label), enc(&l.scopes.join(",")),
                l.created_at, l.expires_at, l.revoked as u8, l.uses));
        }
        for a in self.pcp_audit.iter().rev().take(200).collect::<Vec<_>>().into_iter().rev() {
            out.push_str(&format!("pcp_audit\t{}\t{}\t{}\t{}\n", a.at, a.link_id, enc(&a.tool), enc(&a.result)));
        }
        for w in &self.pcp_writes {
            out.push_str(&format!("pcp_write2\t{}\t{}\t{}\t{}\t{}\t{}\t{}\n",
                w.id, enc(&w.kind), enc(&w.target), enc(&w.value), enc(&w.before),
                enc(&w.status), w.created_id));
        }
        for m in self.pcp_messages.iter().rev().take(200).collect::<Vec<_>>().into_iter().rev() {
            out.push_str(&format!("pcp_msg\t{}\t{}\t{}\t{}\t{}\t{}\n",
                m.id, m.link_id, enc(&m.status), enc(&m.zero_route), enc(&m.zero_intent), enc(&m.text)));
        }
        for a in &self.pcp_agents {
            out.push_str(&format!("pcp_agent\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\n",
                a.id, a.link_id, enc(&a.name), enc(&a.role), enc(&a.capabilities),
                enc(&a.status), a.current_task, a.done_count, a.registered_at, a.last_heartbeat));
        }
        for q in &self.pcp_queue {
            out.push_str(&format!("pcp_queue\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\n",
                q.id, enc(&q.title), enc(&q.detail), enc(&q.role), enc(&q.graph_node),
                enc(&q.depends_on.iter().map(|d| d.to_string()).collect::<Vec<_>>().join(",")),
                enc(&q.status), q.claimed_by, q.lease_expires, q.attempts, enc(&q.result),
                enc(&q.zero_route), enc(&q.zero_intent), q.created_by_link, q.created_at, q.updated_at));
        }
        if let Some(parent) = self.path.parent() { let _ = std::fs::create_dir_all(parent); }
        let tmp = self.path.with_extension("tmp");
        if std::fs::write(&tmp, out).is_ok() { let _ = std::fs::rename(&tmp, &self.path); }
    }
    fn id(&mut self) -> u64 { let id = self.next_id; self.next_id += 1; id }
    /// The core graph for current local state, with UI edits applied.
    fn build_graph(&self) -> Graph {
        let tasks: Vec<(u64, String, String, bool)> = self.tasks.iter()
            .map(|t| (t.id, t.title.clone(), t.project.clone(), t.done)).collect();
        let mut g = Graph::from_local(&LocalFacts {
            tasks: &tasks, projects: &self.projects,
            memory_notes: self.memory.len(), files: self.files.len(),
            approvals: self.approvals.len(),
            channel_messages: self.channel_messages.len(),
            model_label: if std::env::var_os("MUTE_LOCAL_MODEL_PORT").is_some() {
                "local model port configured" } else { "stand-in unless configured" },
            provider_configured: std::env::var("MUTE_PROVIDER_HTTP").as_deref() == Ok("1"),
        });
        g.apply_patch(&self.diagram_patch);
        g
    }
    fn to_json(&self) -> String {
        let projects = self.projects.iter().map(|p| js(p)).collect::<Vec<_>>().join(",");
        let tasks = self.tasks.iter().map(|t| format!("{{\"id\":{},\"title\":{},\"project\":{},\"done\":{}}}", t.id, js(&t.title), js(&t.project), t.done)).collect::<Vec<_>>().join(",");
        let memory = self.memory.iter().map(|n| format!("{{\"id\":{},\"text\":{}}}", n.id, js(&n.text))).collect::<Vec<_>>().join(",");
        let files = self.files.iter().map(|f| format!("{{\"id\":{},\"name\":{},\"content\":{},\"bytes\":{}}}", f.id, js(&f.name), js(&f.content), f.content.len())).collect::<Vec<_>>().join(",");
        let approvals = self.approvals.iter().map(|a| format!("{{\"id\":{},\"text\":{},\"status\":{}}}", a.id, js(&a.text), js(&a.status))).collect::<Vec<_>>().join(",");
        let chat = self.chat.iter().map(|c| format!("{{\"role\":{},\"text\":{}}}", js(&c.role), js(&c.text))).collect::<Vec<_>>().join(",");
        let provider_env = std::env::var("MUTE_PROVIDER_HTTP").as_deref() == Ok("1");
        let graph = self.build_graph();
        let graph_read_us = measure_graph_read_us(&graph);
        let local_model = std::env::var_os("MUTE_LOCAL_MODEL_PORT").is_some();
        format!("{{\"ok\":true,\"scope\":\"local-complete\",\"model\":{},\"provider_http_env\":{},\"provider_opt_in\":{},\"channels\":{{\"whatsapp\":\"not connected\",\"telegram\":\"not connected\",\"browser\":\"local page only\"}},\"onboarded\":{},\"background_name\":{},\"data_path\":{},\"projects\":[{}],\"tasks\":[{}],\"memory\":[{}],\"files\":[{}],\"approvals\":[{}],\"chat\":[{}],\"diagram_patch\":{},\"graph\":{{\"summary\":{},\"nodes\":{},\"edges\":{},\"read_us_per_read\":{},\"drift\":{},\"preset\":{},\"locale\":{},\"mermaid_imported\":{}}}}}",
            js(if local_model {"local model port configured"} else {"deterministic stand-in"}), provider_env, self.provider_opt_in, self.onboarded, js(&self.background_name), js(&self.path.display().to_string()), projects, tasks, memory, files, approvals, chat,
            if self.diagram_patch.trim_start().starts_with('{') { self.diagram_patch.clone() } else { "null".to_string() },
            js(&graph.summary()), graph.nodes.len(), graph.edges.len(), graph_read_us,
            js(&diagram_extra::drift_line(&graph, &self.diagram_baseline)),
            js(diagram_extra::valid_preset(&self.diagram_preset)),
            js(if self.diagram_locale.is_empty() { "en" } else { &self.diagram_locale }),
            !self.mermaid_source.is_empty())
    }
}

/// Diagrams screen renders/edits the core graph (engine::graph):
/// architecture + projects/tasks/relations from local state. Edits
/// are a patch kept in local state; export is standalone offline
/// HTML. No network, no account, no external diagram tool.
fn channels_json(state: &AppState) -> String {
    channels::channels_json(
        &|id| SetupState::parse(state.channel_setup.get(id).map(|s| s.as_str()).unwrap_or("")),
        &state.channel_messages,
    )
}

fn sync_graph(engine: &mut Engine, state: &AppState) {
    engine.graph = state.build_graph();
}

/// Measured local graph read: summary + route explanation + context
/// card, averaged over 500 reads on this machine. Data-structure
/// read only; it says nothing about model speed.
fn measure_graph_read_us(graph: &Graph) -> u64 {
    let start = Instant::now();
    let mut sink = 0usize;
    for _ in 0..500 {
        sink += graph.summary().len();
        sink += graph.explain_route(Route::Local).len();
        sink += graph.context_card(Route::Local).len();
    }
    std::hint::black_box(sink);
    (start.elapsed().as_micros() as u64) / 500
}

fn diagram_json(state: &AppState, engine: &Engine) -> String {
    let patch = if state.diagram_patch.trim_start().starts_with('{') {
        state.diagram_patch.clone()
    } else { "null".to_string() };
    format!("{{\"ok\":true,\"title\":\"Mute graph (architecture, tasks, relations)\",\"graph\":{},\"patch\":{},\"read_us_per_read\":{},\"counts\":{{\"tasks\":{},\"memory\":{},\"files\":{},\"approvals\":{}}},\"drift\":{},\"preset\":{},\"locale\":{}}}",
        engine.graph.to_json(), patch, measure_graph_read_us(&engine.graph),
        state.tasks.len(), state.memory.len(), state.files.len(), state.approvals.len(),
        diagram_extra::drift_report(&engine.graph, &state.diagram_baseline),
        js(diagram_extra::valid_preset(&state.diagram_preset)),
        js(if state.diagram_locale.is_empty() { "en" } else { &state.diagram_locale }))
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// Wrap a label to at most `lines` lines of `max` chars, with an
/// ellipsis when truncated, so node text never spills out.
fn wrap_lines(s: &str, max: usize, lines: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut cur = String::new();
    for w in s.split_whitespace() {
        if !cur.is_empty() && cur.chars().count() + 1 + w.chars().count() > max {
            out.push(std::mem::take(&mut cur));
            cur = w.to_string();
        } else {
            if !cur.is_empty() { cur.push(' '); }
            cur.push_str(w);
        }
    }
    if !cur.is_empty() { out.push(cur); }
    if out.is_empty() { out.push(String::new()); }
    if out.len() > lines {
        out.truncate(lines);
        let last = out[lines - 1].chars().take(max.saturating_sub(1)).collect::<String>();
        out[lines - 1] = format!("{}…", last.trim_end());
    }
    out
}

/// Orthogonal dashed route through the gutters between lanes/columns,
/// matching the Diagrams screen: (path, label x, label y).
fn edge_route(a: &crate::engine::graph::Node, b: &crate::engine::graph::Node) -> (String, i64, i64) {
    let (nw, nh) = (220i64, 80i64);
    let (ax, ay, bx, by) = (a.x + nw / 2, a.y + nh / 2, b.x + nw / 2, b.y + nh / 2);
    if (ay - by).abs() < 4 && b.x >= a.x + nw {
        (format!("M{},{} H{}", a.x + nw, ay, b.x), (a.x + nw + b.x) / 2, ay)
    } else if b.y >= a.y + nh {
        let gy = a.y + nh + 22;
        (format!("M{},{} V{} H{} V{}", ax, a.y + nh, gy, bx, b.y), (ax + bx) / 2, gy)
    } else if a.y >= b.y + nh {
        let gy = b.y + nh + 22;
        (format!("M{},{} V{} H{} V{}", ax, a.y, gy, bx, b.y + nh), (ax + bx) / 2, gy)
    } else {
        let mx = (a.x + nw + b.x) / 2;
        (format!("M{},{} H{} V{} H{}", a.x + nw, ay, mx, by, b.x), mx, (ay + by) / 2)
    }
}

/// Standalone offline export of the same core graph: one HTML file,
/// inline SVG in the same tidy lanes, Shift+E drag/label editing,
/// patch download.
fn diagram_export_html(engine: &Engine) -> String {
    let g = &engine.graph;
    let height = g.nodes.iter().map(|n| n.y).max().unwrap_or(0) + 116;
    let mut lanes = String::new();
    let mut lane = |title: &str, y: i64, h: i64| {
        lanes.push_str(&format!(
            "<g class=\"lane\"><rect x=\"20\" y=\"{y}\" width=\"1080\" height=\"{h}\" rx=\"18\"/><text x=\"40\" y=\"{}\">{title}</text></g>",
            y + 26));
    };
    lane("REQUEST PATH", 36, 132);
    lane("CONTROL &amp; STATE", 210, 132);
    for (kind, title) in [("project", "PROJECTS"), ("task", "TASKS")] {
        let ys: Vec<i64> = g.nodes.iter().filter(|n| n.kind == kind).map(|n| n.y).collect();
        if let (Some(top), Some(bot)) = (ys.iter().min(), ys.iter().max()) {
            lane(title, top - 42, bot + 104 - (top - 42));
        }
    }
    let mut edges = String::new();
    let mut edge_labels = String::new();
    for e in &g.edges {
        let (Some(a), Some(b)) = (g.node(&e.from), g.node(&e.to)) else { continue };
        let (d, lx, ly) = edge_route(a, b);
        edges.push_str(&format!(
            "<path class=\"edge\" d=\"{d}\" marker-end=\"url(#diaArrow)\"/>"));
        if e.relation != "contains" {
            let w = (e.label.chars().count() as i64) * 7 + 16;
            let ly = if (a.y - b.y).abs() < 4 { a.y - 14 } else { ly };
            edge_labels.push_str(&format!(
                "<g class=\"edge-label\"><rect x=\"{}\" y=\"{}\" width=\"{w}\" height=\"22\" rx=\"11\"/><text x=\"{lx}\" y=\"{}\" text-anchor=\"middle\">{}</text></g>",
                lx - w / 2, ly - 11, ly + 4, html_escape(&e.label)));
        }
    }
    let mut nodes = String::new();
    for n in &g.nodes {
        let label = wrap_lines(&n.label, 21, 2);
        let sub = wrap_lines(&n.sub, 32, if label.len() > 1 { 1 } else { 2 });
        let mut text = String::new();
        for (i, line) in label.iter().enumerate() {
            text.push_str(&format!(
                "<text class=\"lbl\" x=\"18\" y=\"{}\" fill=\"#f5efe6\" font-size=\"16\" font-weight=\"700\">{}</text>",
                if label.len() > 1 { 28 + i as i64 * 20 } else { 34 }, html_escape(line)));
        }
        for (i, line) in sub.iter().enumerate() {
            text.push_str(&format!(
                "<text x=\"18\" y=\"{}\" fill=\"#c9beb0\" font-size=\"12\">{}</text>",
                (if label.len() > 1 { 66 } else { 56 }) + i as i64 * 16, html_escape(line)));
        }
        nodes.push_str(&format!(
            "<g class=\"node\" data-id=\"{}\" transform=\"translate({},{})\"><title>{} — {}</title><rect width=\"220\" height=\"80\" rx=\"16\"/>{text}</g>",
            html_escape(&n.id), n.x, n.y, html_escape(&n.label), html_escape(&n.sub)));
    }
    format!("<!doctype html><html lang=\"en\" dir=\"ltr\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Mute graph</title>\
<style>body{{margin:0;font-family:system-ui,sans-serif;background:#070605;color:#f5efe6;padding:24px}}h1{{font-size:1.5rem}}p{{color:#c9beb0}}.scroll{{overflow-x:auto;border:1px solid rgba(255,214,170,.22);border-radius:24px;background:radial-gradient(700px 420px at 72% 8%,rgba(255,166,66,.16),transparent 62%),#0b0908}}svg{{width:100%;min-width:780px;height:auto;display:block}}.lane rect{{fill:rgba(255,214,170,.035);stroke:rgba(255,214,170,.13)}}.lane text{{fill:#9a8f80;font-size:12px;font-weight:700;letter-spacing:.14em}}.edge{{fill:none;stroke:#ffb648;stroke-width:2;stroke-dasharray:6 8;stroke-linecap:round;opacity:.7}}.edge-label rect{{fill:#171310;stroke:rgba(255,214,170,.25)}}.edge-label text{{fill:#c9beb0;font-size:12px}}.node rect{{fill:rgba(32,27,22,.94);stroke:rgba(255,214,170,.35)}}body.edit .node{{cursor:grab}}button{{border:1px solid rgba(255,214,170,.35);background:rgba(255,182,72,.12);color:#f5efe6;border-radius:999px;padding:9px 16px;cursor:pointer}}</style></head><body>\
<h1>Mute graph — architecture, tasks, relations</h1><p>{}</p><p>Offline file exported from Mute. Press <b>Shift+E</b> to edit: drag nodes, click a node to rename it, then download the patch JSON. Nothing leaves this device.</p>\
<p><button id=\"editBtn\">Direct Edit (Shift+E)</button> <button id=\"patchBtn\">Download patch JSON</button></p>\
<div class=\"scroll\"><svg id=\"stage\" viewBox=\"0 0 1120 {height}\" role=\"img\" aria-label=\"Mute graph\"><defs><marker id=\"diaArrow\" viewBox=\"0 0 10 10\" refX=\"8\" refY=\"5\" markerWidth=\"6\" markerHeight=\"6\" orient=\"auto-start-reverse\"><path d=\"M0,0 L10,5 L0,10 z\" fill=\"#ffb648\"/></marker></defs>{lanes}{edges}{nodes}{edge_labels}</svg></div>\
<script>const patch={{layout:2,nodes:{{}}}};let edit=false,drag=null;const H={height};\
function setEdit(v){{edit=v;document.body.classList.toggle('edit',v);document.querySelector('#editBtn').textContent=v?'Done editing':'Direct Edit (Shift+E)'}}\
document.querySelector('#editBtn').onclick=()=>setEdit(!edit);\
addEventListener('keydown',e=>{{if(e.shiftKey&&(e.key==='E'||e.key==='e'))setEdit(!edit)}});\
const svg=document.querySelector('#stage');\
function pt(e){{const r=svg.getBoundingClientRect();return{{x:(e.clientX-r.left)*1120/r.width,y:(e.clientY-r.top)*H/r.height}}}}\
svg.addEventListener('pointerdown',e=>{{if(!edit)return;const g=e.target.closest('.node');if(!g)return;const m=/translate\\((-?[\\d.]+)[ ,]+(-?[\\d.]+)\\)/.exec(g.getAttribute('transform'));drag={{g,id:g.dataset.id,dx:pt(e).x-+m[1],dy:pt(e).y-+m[2],moved:false}};g.setPointerCapture(e.pointerId)}});\
svg.addEventListener('pointermove',e=>{{if(!drag)return;const p=pt(e);const x=Math.max(16,Math.min(884,p.x-drag.dx)),y=Math.max(16,Math.min(H-96,p.y-drag.dy));drag.g.setAttribute('transform',`translate(${{x}},${{y}})`);drag.moved=true;(patch.nodes[drag.id]??={{}}).x=Math.round(x);patch.nodes[drag.id].y=Math.round(y)}});\
svg.addEventListener('pointerup',e=>{{if(!drag)return;if(edit&&!drag.moved){{const t=drag.g.querySelector('.lbl');const v=prompt('Node label',t.textContent);if(v){{t.textContent=v;(patch.nodes[drag.id]??={{}}).label=v}}}}drag=null}});\
document.querySelector('#patchBtn').onclick=()=>{{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(patch,null,2)],{{type:'application/json'}}));a.download='mute-diagram-patch.json';a.click()}};\
</script></body></html>", html_escape(&g.summary()))
}


/// Swarm Rebuild job: runs in background threads (teams), UI polls
/// live events/cursors and can cancel immediately. Cache is shared
/// across runs, so a warm rerun hits instead of rebuilding.
#[derive(Clone)]
struct SwarmHandle {
    inner: Arc<Mutex<SwarmInner>>,
    stop: Arc<Mutex<Arc<AtomicBool>>>,
    cache: swarm::Cache,
}
struct SwarmInner {
    running: bool,
    label: String,
    events: swarm::EventSink,
    summary: Option<swarm::Summary>,
}
impl SwarmHandle {
    fn new() -> Self {
        SwarmHandle {
            inner: Arc::new(Mutex::new(SwarmInner {
                running: false, label: String::new(),
                events: Arc::new(Mutex::new(Vec::new())), summary: None,
            })),
            stop: Arc::new(Mutex::new(Arc::new(AtomicBool::new(false)))),
            cache: Arc::new(Mutex::new(HashMap::new())),
        }
    }
    fn status_json(&self) -> String {
        let inner = self.inner.lock().unwrap();
        let events = inner.events.lock().unwrap().iter().map(swarm::event_json).collect::<Vec<_>>().join(",");
        format!("{{\"ok\":true,\"running\":{},\"label\":{},\"events\":[{}],\"summary\":{}}}",
            inner.running, js(&inner.label), events,
            inner.summary.as_ref().map(|s| s.to_json()).unwrap_or_else(|| "null".into()))
    }
}

fn swarm_units(state: &AppState) -> Vec<swarm::Unit> {
    let mut units = swarm::units_from_graph(&state.build_graph());
    // Local files are real work units too, hanging off Local state.
    for (i, f) in state.files.iter().enumerate() {
        units.push(swarm::Unit {
            id: format!("file:{}", f.id), label: f.name.clone(), kind: "file".into(),
            body: f.content.clone(), deps: vec!["state".into()],
            x: 40 + (i as i64 % 4) * 270, y: 426,
        });
    }
    units
}

/// Parse bench units [{id,body,deps:[..]}] from a JSON body (local,
/// size-capped by the server). Bodies are JSON strings.
fn parse_bench_units(body: &str) -> Vec<swarm::Unit> {
    let mut units = Vec::new();
    for chunk in body.split("\"id\"").skip(1).take(400) {
        let Some(id) = json_string_field(&format!("\"id\"{chunk}"), "id") else { continue };
        let content = json_string_field(chunk, "body").unwrap_or_default();
        let mut deps = Vec::new();
        if let Some(at) = chunk.find("\"deps\"") {
            let tail = &chunk[at..];
            if let (Some(a), Some(b)) = (tail.find('['), tail.find(']')) {
                for part in tail[a + 1..b].split(',') {
                    let d = part.trim().trim_matches('"').to_string();
                    if !d.is_empty() { deps.push(d); }
                }
            }
        }
        units.push(swarm::Unit { label: id.clone(), kind: "file".into(),
            body: content, deps, x: 40, y: 78, id });
    }
    units
}


fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// PCP snapshot: allowlisted slices only. No memory/files/chat/
/// channel bodies, no secrets, no private data.
fn pcp_snapshot(state: &AppState, engine: &Engine, experts: &Experts, scopes: &[String]) -> String {
    let mut parts: Vec<String> = Vec::new();
    for scope in scopes {
        match scope.as_str() {
            "status" => parts.push(format!(
                "\"status\":{{\"scope\":\"local-complete\",\"tasks_open\":{},\"tasks_done\":{},\"projects\":{},\"approvals_held\":{}}}",
                state.tasks.iter().filter(|t| !t.done).count(),
                state.tasks.iter().filter(|t| t.done).count(),
                state.projects.len(), state.approvals.len())),
            "graph" => parts.push(format!(
                "\"graph\":{{\"summary\":{},\"route\":{}}}",
                js(&engine.graph.summary()), js(&engine.graph.explain_route(Route::Local)))),
            "channels" => parts.push(
                "\"channels\":{\"whatsapp\":\"not connected\",\"telegram\":\"not connected\" }".to_string()),
            "model" => parts.push(format!("\"model\":{}", experts.status_json(&engine.graph.summary(), state.memory.len()))),
            "diagram" => parts.push(format!(
                "\"diagram\":{{\"drift\":{},\"preset\":{},\"locale\":{}}}",
                js(&diagram_extra::drift_line(&engine.graph, &state.diagram_baseline)),
                js(diagram_extra::valid_preset(&state.diagram_preset)),
                js(if state.diagram_locale.is_empty() { "en" } else { &state.diagram_locale }))),
            "tasks" => parts.push(format!(
                "\"tasks\":{{\"graph_summary\":{},\"work\":{}}}",
                js(&engine.graph.summary()),
                pcp::queue_json(&state.pcp_queue, &state.pcp_agents, now_secs()))),
            _ => {}
        }
    }
    format!("{{\"ok\":true,\"protocol\":\"PCP scoped read/write/queue\",{}}}", parts.join(","))
}

/// Resolve a PCP token: hash match, not revoked, not expired.
/// Records use + audit. Returns link index.
fn pcp_authorize(state: &mut AppState, token: &str, tool: &str) -> Result<usize, String> {
    let hash = pcp::token_hash(token);
    let now = now_secs();
    let idx = state.pcp_links.iter().position(|l| l.token_hash == hash)
        .ok_or_else(|| "unknown PCP link".to_string())?;
    let (id, revoked, expires) = {
        let l = &state.pcp_links[idx];
        (l.id, l.revoked, l.expires_at)
    };
    let result = if revoked {
        Err("PCP link revoked".to_string())
    } else if now >= expires {
        Err("PCP link expired".to_string())
    } else {
        Ok(idx)
    };
    state.pcp_links[idx].uses += 1;
    state.pcp_audit.push(PcpAudit {
        at: now, link_id: id, tool: tool.to_string(),
        result: match &result { Ok(_) => "allowed".into(), Err(e) => e.clone() },
    });
    state.save();
    result
}

/// Requeue items whose lease expired (fallen/silent agent): the
/// item returns to the queue, the agent frees up, audit records it.
fn pcp_requeue_expired(state: &mut AppState) {
    let now = now_secs();
    let expired: Vec<(u64, u64)> = state.pcp_queue.iter()
        .filter(|q| q.status == "claimed" && q.lease_expires > 0 && now >= q.lease_expires)
        .map(|q| (q.id, q.claimed_by)).collect();
    for (qid, agent_id) in expired {
        if let Some(q) = state.pcp_queue.iter_mut().find(|q| q.id == qid) {
            q.status = "queued".into(); q.claimed_by = 0; q.lease_expires = 0; q.updated_at = now;
        }
        if let Some(a) = state.pcp_agents.iter_mut().find(|a| a.id == agent_id && a.current_task == qid) {
            a.current_task = 0; a.status = "idle".into();
        }
        state.pcp_audit.push(PcpAudit { at: now, link_id: 0,
            tool: "mute.queue.claim".into(),
            result: format!("lease expired, item #{qid} requeued") });
    }
}

/// Enqueue one shared work item. Zero reads it first: danger or
/// private work is held for exact approval, never queued freely.
/// Returns the item id.
fn pcp_enqueue(state: &mut AppState, experts: &Experts, link_id: u64,
               title: &str, detail: &str, role: &str, graph_node: &str,
               depends_on: Vec<u64>) -> u64 {
    let decision = experts.decide(title);
    let held = decision.danger || decision.private;
    let id = state.id();
    let now = now_secs();
    if held {
        let aid = state.id();
        state.approvals.push(Approval { id: aid, text: title.trim().into(),
            status: "held — PCP queue danger/private, not queued".into() });
    }
    state.pcp_queue.push(PcpQueueItem {
        id, title: title.trim().chars().take(300).collect(),
        detail: detail.trim().chars().take(2000).collect(),
        role: if role.trim().is_empty() { "any".into() } else { role.trim().chars().take(60).collect() },
        graph_node: if graph_node.trim().is_empty() { "kernel".into() } else { graph_node.trim().chars().take(80).collect() },
        depends_on,
        status: if held { "held".into() } else { "queued".into() },
        zero_route: decision.route.to_string(),
        zero_intent: decision.intent.to_string(),
        created_by_link: link_id, created_at: now, updated_at: now,
        ..Default::default()
    });
    state.pcp_audit.push(PcpAudit { at: now, link_id,
        tool: "mute.queue.enqueue".into(),
        result: format!("item #{id} {}", if held { "held for exact approval" } else { "queued" }) });
    id
}

fn handle_message(engine: &mut Engine, state: &mut AppState, experts: &Experts, body: &str) -> (u16, String) {
    let Some(text) = json_string_field(body, "text") else {
        return (400, "{\"error\":\"text is required\"}".to_string());
    };
    let text = text.trim().to_string();
    if text.is_empty() || text.len() > 16_384 {
        return (400, "{\"error\":\"invalid text\"}".to_string());
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let msg = Incoming {
        channel: "local",
        sender: "local-user".into(),
        message_id: format!("local-{}-{}", now, SEQ.fetch_add(1, Ordering::Relaxed)),
        text,
    };
    sync_graph(engine, state);
    let expert_decision = experts.decide(&msg.text);
    state.chat.push(ChatLine { role: "You".into(), text: msg.text.clone() });
    let reply = engine.submit(&msg, now);
    state.chat.push(ChatLine { role: "Mute".into(), text: reply.text.clone() });
    if reply.outcome == Outcome::ApprovalHold {
        let id = state.id();
        state.approvals.push(Approval { id, text: msg.text.clone(), status: "held — not executed".into() });
    }
    state.save();
    let outcome = match reply.outcome {
        Outcome::Answered => "answered",
        Outcome::ApprovalHold => "approval_hold",
        Outcome::Abstained => "abstained",
        Outcome::Duplicate => "duplicate",
    };
    (
        200,
        format!(
            "{{\"outcome\":\"{outcome}\",\"route\":\"{}\",\"text\":\"{}\",\"context_bytes\":{},\"cache_hit\":{},\"lane\":\"{}\",\"ack\":\"{}\",\"instant_route\":\"{}\",\"graph_explanation\":\"{}\",\"graph_summary\":\"{}\",\"drift\":\"{}\",\"expert\":{}}}",
            route_name(reply.route),
            json_escape(&reply.text),
            reply.context_bytes,
            reply.cache_hit,
            reply.usage.lane,
            json_escape(reply.ack),
            reply.instant_route,
            json_escape(&reply.graph_explanation),
            json_escape(&engine.graph.summary()),
            json_escape(&diagram_extra::drift_line(&engine.graph, &state.diagram_baseline)),
            decision_json(&expert_decision),
        ),
    )
}

fn respond(stream: &mut TcpStream, status: u16, content_type: &str, body: &[u8]) {
    let reason = if status == 200 { "OK" } else { "Bad Request" };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\ncontent-type: {content_type}\r\ncontent-length: {}\r\ncache-control: no-store\r\nx-content-type-options: nosniff\r\nconnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn handle_conn(mut stream: TcpStream, shared: &Mutex<(Engine, AppState, Experts)>, swarm_job: &SwarmHandle) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let mut buf = Vec::with_capacity(8192);
    let mut chunk = [0u8; 4096];
    let header_end;
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => return,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    header_end = pos + 4;
                    break;
                }
                if buf.len() > 4_000_000 {
                    return;
                }
            }
            Err(_) => return,
        }
    }
    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut parts = head.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("/").to_string();
    let content_length: usize = head
        .lines()
        .find_map(|l| {
            let (k, v) = l.split_once(':')?;
            if k.trim().eq_ignore_ascii_case("content-length") {
                v.trim().parse().ok()
            } else {
                None
            }
        })
        .unwrap_or(0);
    if content_length > 4_000_000 {
        respond(&mut stream, 400, "application/json", b"{\"error\":\"too large\"}");
        return;
    }
    let mut body = buf[header_end..].to_vec();
    while body.len() < content_length {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => body.extend_from_slice(&chunk[..n]),
            Err(_) => break,
        }
    }
    body.truncate(content_length);

    let body_text = String::from_utf8_lossy(&body).to_string();
    let clean_path = path.split('?').next().unwrap_or("/").to_string();
    // Swarm status/cancel never wait behind the engine/state lock:
    // live cursors and immediate cancel must stay responsive.
    if method == "GET" && clean_path == "/api/swarm/status" {
        respond(&mut stream, 200, "application/json; charset=utf-8", swarm_job.status_json().as_bytes());
        return;
    }
    if method == "POST" && clean_path == "/api/swarm/cancel" {
        swarm_job.stop.lock().unwrap().store(true, Ordering::SeqCst);
        respond(&mut stream, 200, "application/json", swarm_job.status_json().as_bytes());
        return;
    }
    let mut guard = shared.lock().unwrap();
    let (engine, state, experts) = &mut *guard;
    if method == "GET" && (clean_path == "/" || clean_path == "/index.html") {
        respond(&mut stream, 200, "text/html; charset=utf-8", HTML.as_bytes());
    } else if method == "GET" && clean_path == "/health" {
        respond(&mut stream, 200, "application/json", b"{\"ok\":true,\"scope\":\"local-complete\"}");
    } else if method == "GET" && clean_path == "/api/state" {
        respond(&mut stream, 200, "application/json; charset=utf-8", state.to_json().as_bytes());
    } else if method == "POST" && clean_path == "/api/message" {
        let (status, json) = handle_message(engine, state, experts, &body_text);
        respond(&mut stream, status, "application/json; charset=utf-8", json.as_bytes());
    } else if method == "POST" && clean_path == "/api/tasks" {
        match json_string_field(&body_text, "title") {
            Some(title) if !title.trim().is_empty() && title.len() <= 500 => {
                let project = json_string_field(&body_text, "project").unwrap_or_else(|| "Personal".into());
                if !state.projects.contains(&project) { state.projects.push(project.clone()); }
                let id = state.id(); state.tasks.push(Task { id, title: title.trim().into(), project, done: false }); state.save();
                respond(&mut stream, 200, "application/json", state.to_json().as_bytes());
            }
            _ => respond(&mut stream, 400, "application/json", b"{\"error\":\"title is required\"}"),
        }
    } else if method == "POST" && clean_path == "/api/tasks/toggle" {
        if let Some(id) = json_u64(&body_text, "id") { if let Some(t) = state.tasks.iter_mut().find(|t| t.id == id) { t.done = !t.done; } state.save(); }
        respond(&mut stream, 200, "application/json", state.to_json().as_bytes());
    } else if method == "POST" && clean_path == "/api/projects" {
        if let Some(name) = json_string_field(&body_text, "name") { let name = name.trim().to_string(); if !name.is_empty() && !state.projects.contains(&name) { state.projects.push(name); state.save(); } }
        respond(&mut stream, 200, "application/json", state.to_json().as_bytes());
    } else if method == "POST" && clean_path == "/api/memory" {
        match json_string_field(&body_text, "text") {
            Some(text) if !text.trim().is_empty() && text.len() <= 4000 => { let id = state.id(); state.memory.push(Note { id, text: text.trim().into() }); state.save(); respond(&mut stream, 200, "application/json", state.to_json().as_bytes()); }
            _ => respond(&mut stream, 400, "application/json", b"{\"error\":\"text is required\"}"),
        }
    } else if method == "POST" && clean_path == "/api/files" {
        let name = json_string_field(&body_text, "name").unwrap_or_default();
        let content = json_string_field(&body_text, "content").unwrap_or_default();
        if name.trim().is_empty() || content.len() > 60000 { respond(&mut stream, 400, "application/json", b"{\"error\":\"name required, content max 60000 bytes\"}"); }
        else { let id = state.id(); state.files.push(LocalFile { id, name: name.trim().into(), content }); state.save(); respond(&mut stream, 200, "application/json", state.to_json().as_bytes()); }
    } else if method == "POST" && clean_path == "/api/settings" {
        if let Some(v) = json_bool(&body_text, "provider_opt_in") { state.provider_opt_in = v; }
        if let Some(v) = json_bool(&body_text, "onboarded") { state.onboarded = v; }
        if let Some(v) = json_string_field(&body_text, "background_name") { state.background_name = v; }
        state.save(); respond(&mut stream, 200, "application/json", state.to_json().as_bytes());
    } else if method == "GET" && clean_path == "/api/diagram" {
        sync_graph(engine, state); respond(&mut stream, 200, "application/json; charset=utf-8", diagram_json(state, engine).as_bytes());
    } else if method == "GET" && clean_path == "/api/diagram/view" {
        sync_graph(engine, state);
        let kind = path.split("type=").nth(1).map(|v| v.split('&').next().unwrap_or("architecture")).unwrap_or("architecture");
        respond(&mut stream, 200, "application/json; charset=utf-8", diagram::view(&engine.graph, kind).to_json().as_bytes());
    } else if method == "GET" && clean_path == "/api/diagram/diagnosis" {
        sync_graph(engine, state);
        let open = state.tasks.iter().filter(|t| !t.done).count();
        let done = state.tasks.iter().filter(|t| t.done).count();
        let provider = std::env::var("MUTE_PROVIDER_HTTP").map(|v| v == "1").unwrap_or(false);
        respond(&mut stream, 200, "application/json; charset=utf-8",
            diagram::diagnosis(&engine.graph, open, done, state.approvals.len(), provider).as_bytes());
    } else if method == "POST" && clean_path == "/api/diagram/diff" {
        match json_string_field(&body_text, "diff") {
            Some(diff) if diff.len() <= 60_000 => respond(&mut stream, 200, "application/json; charset=utf-8", diagram::explain_diff(&diff).as_bytes()),
            _ => respond(&mut stream, 400, "application/json", b"{\"error\":\"diff text is required (max 60000 bytes)\"}"),
        }
    } else if method == "GET" && clean_path == "/api/diagram/export.excalidraw" {
        sync_graph(engine, state); respond(&mut stream, 200, "application/json; charset=utf-8", diagram::excalidraw(&engine.graph).as_bytes());
    } else if method == "GET" && clean_path == "/api/diagram/export.pptx" {
        sync_graph(engine, state);
        respond(&mut stream, 200, "application/vnd.openxmlformats-officedocument.presentationml.presentation", &diagram::pptx(&engine.graph));
    } else if method == "GET" && clean_path == "/api/diagram/export.html" {
        sync_graph(engine, state); respond(&mut stream, 200, "text/html; charset=utf-8", diagram_export_html(engine).as_bytes());
    } else if method == "POST" && clean_path == "/api/diagram/patch" {
        match json_string_field(&body_text, "patch") {
            Some(patch) if patch.trim_start().starts_with('{') && patch.len() <= 20_000 => {
                state.diagram_patch = patch; state.save();
                sync_graph(engine, state); respond(&mut stream, 200, "application/json", diagram_json(state, engine).as_bytes());
            }
            _ => respond(&mut stream, 400, "application/json", b"{\"error\":\"patch JSON object is required (max 20000 bytes)\"}"),
        }
    } else if method == "POST" && clean_path == "/api/diagram/reset" {
        state.diagram_patch.clear(); state.save();
        sync_graph(engine, state); respond(&mut stream, 200, "application/json", diagram_json(state, engine).as_bytes());
    } else if method == "POST" && clean_path == "/api/diagram/mermaid" {
        match json_string_field(&body_text, "text") {
            Some(text) if text.len() <= 60_000 => match diagram_extra::parse_mermaid(&text) {
                Ok(view) => {
                    state.mermaid_source = text; state.save();
                    sync_graph(engine, state);
                    let mut json = view.to_json();
                    json.insert_str(1, &format!("\"connected\":{{\"graph_summary\":{},\"drift\":{}}},",
                        js(&engine.graph.summary()),
                        js(&diagram_extra::drift_line(&engine.graph, &state.diagram_baseline))));
                    respond(&mut stream, 200, "application/json; charset=utf-8", json.as_bytes());
                }
                Err(e) => respond(&mut stream, 400, "application/json",
                    format!("{{\"error\":{}}}", js(&e)).as_bytes()),
            },
            _ => respond(&mut stream, 400, "application/json", b"{\"error\":\"Mermaid text is required (max 60000 bytes)\"}"),
        }
    } else if method == "GET" && clean_path == "/api/diagram/presets" {
        respond(&mut stream, 200, "application/json; charset=utf-8", diagram_extra::presets_json().as_bytes());
    } else if method == "POST" && clean_path == "/api/diagram/style" {
        if let Some(p) = json_string_field(&body_text, "preset") {
            state.diagram_preset = diagram_extra::valid_preset(&p).to_string();
        }
        if let Some(l) = json_string_field(&body_text, "locale") {
            // Viewer locales are LTR only in Mute (no RTL layout).
            state.diagram_locale = match l.as_str() { "fr" => "fr", "de" => "de", "es" => "es", _ => "en" }.to_string();
        }
        state.save(); sync_graph(engine, state);
        respond(&mut stream, 200, "application/json", diagram_json(state, engine).as_bytes());
    } else if method == "GET" && clean_path == "/api/diagram/explainer.html" {
        sync_graph(engine, state);
        let preset = path.split("preset=").nth(1).map(|v| v.split('&').next().unwrap_or("")).unwrap_or("");
        let preset = if preset.is_empty() { state.diagram_preset.clone() } else { preset.to_string() };
        let tasks: Vec<(String, String, bool)> = state.tasks.iter()
            .map(|t| (t.title.clone(), t.project.clone(), t.done)).collect();
        let memory: Vec<String> = state.memory.iter().map(|n| n.text.clone()).collect();
        let html = diagram_extra::explainer_html(&engine.graph, &diagram_extra::ExplainerFacts {
            summary: &engine.graph.summary(),
            route: &engine.graph.explain_route(Route::Local),
            drift: &diagram_extra::drift_line(&engine.graph, &state.diagram_baseline),
            tasks: &tasks, memory: &memory, preset: &preset,
        });
        respond(&mut stream, 200, "text/html; charset=utf-8", html.as_bytes());
    } else if method == "GET" && clean_path == "/api/diagram/story.html" {
        sync_graph(engine, state);
        let preset = path.split("preset=").nth(1).map(|v| v.split('&').next().unwrap_or("")).unwrap_or("");
        let preset = if preset.is_empty() { state.diagram_preset.clone() } else { preset.to_string() };
        respond(&mut stream, 200, "text/html; charset=utf-8",
            diagram_extra::story_html(&engine.graph, &preset).as_bytes());
    } else if method == "POST" && clean_path == "/api/diagram/drift/baseline" {
        sync_graph(engine, state);
        state.diagram_baseline = diagram_extra::baseline_text(&engine.graph);
        state.save();
        respond(&mut stream, 200, "application/json; charset=utf-8",
            diagram_extra::drift_report(&engine.graph, &state.diagram_baseline).as_bytes());
    } else if method == "GET" && clean_path == "/api/diagram/drift" {
        sync_graph(engine, state);
        respond(&mut stream, 200, "application/json; charset=utf-8",
            diagram_extra::drift_report(&engine.graph, &state.diagram_baseline).as_bytes());
    } else if method == "POST" && clean_path == "/api/swarm/run" {
        let burn = json_u64(&body_text, "burn").unwrap_or(30_000).clamp(1, 2_000_000) as usize;
        let fail_first = if json_bool(&body_text, "fail_first") == Some(true) {
            Some("kernel".to_string())
        } else { json_string_field(&body_text, "fail_first") };
        if json_bool(&body_text, "fresh_cache") == Some(true) { swarm_job.cache.lock().unwrap().clear(); }
        let units = swarm_units(state);
        let stop = Arc::new(AtomicBool::new(false));
        *swarm_job.stop.lock().unwrap() = Arc::clone(&stop);
        let events: swarm::EventSink = Arc::new(Mutex::new(Vec::new()));
        {
            let mut inner = swarm_job.inner.lock().unwrap();
            inner.running = true;
            inner.label = format!("Swarm Rebuild over {} graph/file units", units.len());
            inner.events = Arc::clone(&events);
            inner.summary = None;
        }
        let job = swarm_job.clone();
        std::thread::spawn(move || {
            let summary = swarm::run_after(&units, burn, fail_first, stop, job.cache.clone(), events);
            let mut inner = job.inner.lock().unwrap();
            inner.running = false;
            inner.summary = Some(summary);
        });
        respond(&mut stream, 200, "application/json", swarm_job.status_json().as_bytes());
    } else if method == "POST" && clean_path == "/api/swarm/cancel" {
        swarm_job.stop.lock().unwrap().store(true, Ordering::SeqCst);
        respond(&mut stream, 200, "application/json", swarm_job.status_json().as_bytes());
    } else if method == "GET" && clean_path == "/api/swarm/status" {
        respond(&mut stream, 200, "application/json; charset=utf-8", swarm_job.status_json().as_bytes());
    } else if method == "POST" && clean_path == "/api/swarm/bench" {
        // Before/after on caller-supplied real local units (files),
        // plus a warm rerun proving the shared cache.
        let units = parse_bench_units(&body_text);
        if units.is_empty() {
            respond(&mut stream, 400, "application/json", b"{\"error\":\"units are required\"}");
        } else {
            let burn = json_u64(&body_text, "burn").unwrap_or(20).clamp(1, 100_000) as usize;
            let sink: swarm::EventSink = Arc::new(Mutex::new(Vec::new()));
            let stop = AtomicBool::new(false);
            let before = swarm::run_before(&units, burn, &stop, &sink);
            let cache: swarm::Cache = Arc::new(Mutex::new(HashMap::new()));
            let after = swarm::run_after(&units, burn, None,
                Arc::new(AtomicBool::new(false)), cache.clone(), sink.clone());
            let warm = swarm::run_after(&units, burn, None,
                Arc::new(AtomicBool::new(false)), cache, sink);
            let speedup = if after.elapsed_ms > 0.0 { before.elapsed_ms / after.elapsed_ms } else { 0.0 };
            let json = format!("{{\"ok\":true,\"units\":{},\"body_bytes\":{},\"burn\":{},\"speedup\":{:.2},\"same_result\":{},\"before\":{},\"after\":{},\"warm\":{}}}",
                units.len(), units.iter().map(|u| u.body.len()).sum::<usize>(), burn, speedup,
                before.result_hash == after.result_hash,
                before.to_json(), after.to_json(), warm.to_json());
            respond(&mut stream, 200, "application/json; charset=utf-8", json.as_bytes());
        }
    } else if method == "GET" && clean_path == "/api/model/status" {
        sync_graph(engine, state);
        respond(&mut stream, 200, "application/json; charset=utf-8",
            experts.status_json(&engine.graph.summary(), state.memory.len()).as_bytes());
    } else if method == "POST" && clean_path == "/api/model/decide" {
        match json_string_field(&body_text, "text") {
            Some(text) if !text.trim().is_empty() && text.len() <= 2000 => {
                let d = experts.decide(&text);
                respond(&mut stream, 200, "application/json; charset=utf-8",
                    format!("{{\"ok\":true,\"decision\":{}}}", decision_json(&d)).as_bytes());
            }
            _ => respond(&mut stream, 400, "application/json", b"{\"error\":\"text is required\"}"),
        }
    } else if method == "POST" && clean_path == "/api/model/learn" {
        let text = json_string_field(&body_text, "text").unwrap_or_default();
        let route = json_string_field(&body_text, "route").unwrap_or_default();
        let intent = json_string_field(&body_text, "intent").unwrap_or_else(|| "chat".into());
        let danger = json_bool(&body_text, "danger").unwrap_or(false);
        let private = json_bool(&body_text, "private").unwrap_or(false);
        match parse_correction(&text, &route, danger, private, &intent) {
            Some(example) => {
                let (accepted, note) = experts.learn(example);
                if accepted { state.corrections = experts.corrections.clone(); state.save(); }
                sync_graph(engine, state);
                let mut json = experts.status_json(&engine.graph.summary(), state.memory.len());
                json.insert_str(1, &format!("\"accepted\":{},\"note\":{},", accepted, js(&note)));
                respond(&mut stream, 200, "application/json; charset=utf-8", json.as_bytes());
            }
            None => respond(&mut stream, 400, "application/json", b"{\"error\":\"text and valid route are required\"}"),
        }
    } else if method == "POST" && clean_path == "/api/model/adapt" {
        // Zero the chameleon: shape follows task + user + device.
        let task = json_string_field(&body_text, "task").unwrap_or_else(|| "chat".into());
        let user = json_string_field(&body_text, "user").unwrap_or_else(|| "owner".into());
        let device = json_string_field(&body_text, "device").unwrap_or_else(|| "laptop".into());
        let (experts_on, context_budget, speed) = match device.as_str() {
            "phone" => ("route+danger only", 1200, "instant-first, tiny context"),
            "weak" => ("route+danger+privacy", 2400, "instant-first, small context"),
            _ => ("route+danger+privacy+intent", 6000, "instant decision, graph context"),
        };
        let focus = match task.as_str() {
            "code" => "graph + diff explainer + swarm",
            "media" => "format intake + story generation",
            "voice" => "browser speech now; native voice later",
            _ => "chat + tasks + memory",
        };
        respond(&mut stream, 200, "application/json; charset=utf-8",
            format!("{{\"ok\":true,\"model\":\"Zero\",\"shape\":{{\"task\":{},\"user\":{},\"device\":{},\"experts\":\"{experts_on}\",\"context_budget_bytes\":{context_budget},\"speed\":\"{speed}\",\"focus\":\"{focus}\"}},\"note\":\"Zero reshapes per task/user/device; heavier shapes stay later stages\"}}",
                js(&task), js(&user), js(&device)).as_bytes());
    } else if method == "POST" && clean_path == "/api/model/intake" {
        let name = json_string_field(&body_text, "name").unwrap_or_default();
        let head_hex = json_string_field(&body_text, "head_hex").unwrap_or_default();
        let head: Vec<u8> = (0..head_hex.len().saturating_sub(1)).step_by(2).take(32)
            .filter_map(|i| u8::from_str_radix(head_hex.get(i..i+2)?, 16).ok()).collect();
        let (kind, format) = engine::experts::sniff_format(&name, &head);
        let route = match kind { "text" => "local", "image" | "document" => "cheap", "audio" | "video" => "strong", _ => "abstain" };
        respond(&mut stream, 200, "application/json; charset=utf-8",
            format!("{{\"ok\":true,\"model\":\"Zero\",\"kind\":\"{kind}\",\"format\":\"{format}\",\"route\":\"{route}\",\"note\":\"format identified locally; voice/video understanding and generation are a later Zero stage\"}}").as_bytes());
    } else if method == "POST" && clean_path == "/api/model/rollback" {
        let done = experts.rollback();
        if done { state.corrections = experts.corrections.clone(); state.save(); }
        sync_graph(engine, state);
        let mut json = experts.status_json(&engine.graph.summary(), state.memory.len());
        json.insert_str(1, &format!("\"rolled_back\":{},", done));
        respond(&mut stream, 200, "application/json; charset=utf-8", json.as_bytes());
    } else if method == "GET" && clean_path == "/api/channels" {
        respond(&mut stream, 200, "application/json; charset=utf-8", channels_json(state).as_bytes());
    } else if method == "POST" && clean_path == "/api/channels/setup/begin" {
        // Safe setup preparation only: no QR is faked, no login is
        // attempted, no secret is accepted. Ansy completes the
        // official steps with his own account outside this page.
        match json_string_field(&body_text, "channel").and_then(|c| channels::valid_channel(&c)) {
            Some(channel) => {
                state.channel_setup.insert(channel.to_string(), SetupState::AwaitingUserAction.as_str().to_string());
                state.save();
                respond(&mut stream, 200, "application/json; charset=utf-8", channels_json(state).as_bytes());
            }
            None => respond(&mut stream, 400, "application/json", b"{\"error\":\"channel must be whatsapp or telegram\"}"),
        }
    } else if method == "POST" && clean_path == "/api/channels/setup/cancel" {
        match json_string_field(&body_text, "channel").and_then(|c| channels::valid_channel(&c)) {
            Some(channel) => {
                state.channel_setup.insert(channel.to_string(), SetupState::NotConnected.as_str().to_string());
                state.save();
                respond(&mut stream, 200, "application/json; charset=utf-8", channels_json(state).as_bytes());
            }
            None => respond(&mut stream, 400, "application/json", b"{\"error\":\"channel must be whatsapp or telegram\"}"),
        }
    } else if method == "POST" && (clean_path == "/api/channels/inbox/import" || clean_path == "/api/channels/outbox/compose") {
        let inbox = clean_path.contains("inbox");
        let channel = json_string_field(&body_text, "channel").and_then(|c| channels::valid_channel(&c));
        let peer = json_string_field(&body_text, "peer").unwrap_or_else(|| "local-test".into());
        let text = json_string_field(&body_text, "text").unwrap_or_default();
        match channel {
            Some(channel) if !text.trim().is_empty() && text.len() <= 4000 && peer.len() <= 120 => {
                // Zero reads every channel message; danger is held.
                let decision = experts.decide(text.trim());
                let held = decision.danger;
                let id = state.id();
                let mut task_id = 0;
                if inbox && json_bool(&body_text, "make_task") == Some(true) && !held {
                    task_id = state.id();
                    state.tasks.push(Task { id: task_id,
                        title: format!("[{channel}] {}", text.trim().chars().take(120).collect::<String>()),
                        project: "Personal".into(), done: false });
                }
                if held {
                    let aid = state.id();
                    let held_action = engine::approval::Held::new(
                        aid, text.trim(), channel, peer.trim(),
                        decision.class, decision.route, now_secs());
                    state.approvals.push(Approval { id: aid, text: text.trim().into(),
                        status: held_action.status_line() });
                    state.approvals_held.push(held_action);
                }
                state.channel_messages.push(ChannelMessage {
                    id, channel: channel.to_string(),
                    direction: if inbox { "inbox".into() } else { "outbox".into() },
                    peer: peer.trim().to_string(), text: text.trim().to_string(),
                    status: if held { "held".into() } else if inbox { "local_only".into() } else { "queued_not_sent".into() },
                    zero_route: decision.route.to_string(),
                    zero_intent: decision.intent.to_string(), task_id,
                });
                state.save();
                sync_graph(engine, state);
                let mut json = channels_json(state);
                json.insert_str(1, &format!("\"graph_summary\":{},", js(&engine.graph.summary())));
                respond(&mut stream, 200, "application/json; charset=utf-8", json.as_bytes());
            }
            _ => respond(&mut stream, 400, "application/json", b"{\"error\":\"channel (whatsapp|telegram) and text are required\"}"),
        }
    } else if method == "POST" && clean_path == "/api/channels/outbox/send" {
        // Never sends externally without a real verified connection,
        // which this build does not have. Honest block, queue kept.
        respond(&mut stream, 200, "application/json; charset=utf-8",
            format!("{{\"ok\":true,\"sent\":false,\"blocked\":\"not connected: no external send without Ansy completing official setup and a verified adapter\",\"channels\":{}}}", channels_json(state)).as_bytes());
    } else if method == "GET" && clean_path == "/api/pcp" {
        pcp_requeue_expired(state);
        let mut json = pcp::links_json(&state.pcp_links, &state.pcp_audit, now_secs());
        let extra = pcp::writes_json(&state.pcp_writes, &state.pcp_messages);
        let work = pcp::queue_json(&state.pcp_queue, &state.pcp_agents, now_secs());
        json.insert_str(1, &format!("\"detail\":{},\"work\":{},", extra, work));
        respond(&mut stream, 200, "application/json; charset=utf-8", json.as_bytes());
    } else if method == "POST" && clean_path == "/api/pcp/links" {
        let label = json_string_field(&body_text, "label").unwrap_or_else(|| "PCP link".into());
        let ttl = json_u64(&body_text, "ttl_seconds").unwrap_or(300).clamp(30, 3600);
        let mut scopes: Vec<String> = Vec::new();
        for name in pcp::SCOPES {
            if body_text.contains(&format!("\"{name}\"")) { scopes.push(name.to_string()); }
        }
        if scopes.is_empty() { scopes.push("status".into()); }
        let now = now_secs();
        let now_ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        let id = state.id();
        let token = pcp::mint_token(id, now_ms);
        state.pcp_links.push(PcpLink { id, token_hash: pcp::token_hash(&token),
            label: label.chars().take(80).collect(), scopes: scopes.clone(),
            created_at: now, expires_at: now + ttl, revoked: false, uses: 0 });
        state.pcp_audit.push(PcpAudit { at: now, link_id: id, tool: "link.create".into(), result: "created".into() });
        state.save();
        respond(&mut stream, 200, "application/json; charset=utf-8",
            format!("{{\"ok\":true,\"id\":{},\"token\":{},\"url_path\":{},\"expires_at\":{},\"ttl_seconds\":{},\"scopes\":[{}],\"note\":\"Shown once. Scoped read/write/queue, short-lived, revocable. Only the hash is stored.\"}}",
                id, js(&token), js(&format!("/pcp/{token}")), now + ttl, ttl,
                scopes.iter().map(|x| js(x)).collect::<Vec<_>>().join(",")).as_bytes());
    } else if method == "POST" && clean_path == "/api/pcp/revoke" {
        if let Some(id) = json_u64(&body_text, "id") {
            if let Some(l) = state.pcp_links.iter_mut().find(|l| l.id == id) { l.revoked = true; }
            state.pcp_audit.push(PcpAudit { at: now_secs(), link_id: id, tool: "link.revoke".into(), result: "revoked".into() });
            state.save();
        }
        respond(&mut stream, 200, "application/json; charset=utf-8",
            pcp::links_json(&state.pcp_links, &state.pcp_audit, now_secs()).as_bytes());
    } else if method == "POST" && clean_path.starts_with("/api/pcp/queue/") {
        // Local queue management: enqueue/distribute work for many
        // agents, approve held items exactly, cancel, or roll a
        // result back to queued. Queue only; nothing external.
        pcp_requeue_expired(state);
        let action = clean_path.trim_start_matches("/api/pcp/queue/").to_string();
        let mut note = String::new();
        match action.as_str() {
            "enqueue" => {
                let title = json_string_field(&body_text, "title").unwrap_or_default();
                if title.trim().is_empty() || title.len() > 500 {
                    respond(&mut stream, 400, "application/json", b"{\"error\":\"title is required\"}");
                    return;
                }
                let role = json_string_field(&body_text, "role").unwrap_or_else(|| "any".into());
                let id = pcp_enqueue(state, experts, 0, &title, "", &role, "kernel",
                    json_u64_array(&body_text, "depends_on"));
                note = format!("enqueued item #{id}");
            }
            "distribute" => {
                // Swarm/graph units become queue items with the same
                // dependencies, so many agents each take one unit.
                let units = swarm_units(state);
                let mut ids: std::collections::HashMap<String, u64> = std::collections::HashMap::new();
                let mut made = 0usize;
                for u in &units {
                    let deps: Vec<u64> = u.deps.iter().filter_map(|d| ids.get(d).copied()).collect();
                    let title = format!("Swarm work: {} ({})", u.label, u.kind);
                    let detail = format!("graph unit {} deps [{}]", u.id, u.deps.join(","));
                    let id = pcp_enqueue(state, experts, 0, &title, &detail, "any", &u.id, deps);
                    ids.insert(u.id.clone(), id);
                    made += 1;
                }
                note = format!("distributed {made} swarm/graph units to the PCP queue");
            }
            "approve" | "cancel" | "requeue" => {
                let qid = json_u64(&body_text, "id").unwrap_or(0);
                let now = now_secs();
                let mut done = false;
                if let Some(q) = state.pcp_queue.iter_mut().find(|q| q.id == qid) {
                    match action.as_str() {
                        "approve" if q.status == "held" => { q.status = "queued".into(); done = true; }
                        "cancel" if matches!(q.status.as_str(), "queued" | "held" | "claimed") => {
                            let agent_id = q.claimed_by;
                            q.status = "cancelled".into(); q.claimed_by = 0; q.lease_expires = 0; done = true;
                            if let Some(a) = state.pcp_agents.iter_mut().find(|a| a.id == agent_id && a.current_task == qid) {
                                a.current_task = 0; a.status = "idle".into();
                            }
                        }
                        // Rollback: a done/failed result returns to queued.
                        "requeue" if matches!(q.status.as_str(), "done" | "failed" | "claimed") => {
                            let agent_id = q.claimed_by;
                            q.status = "queued".into(); q.claimed_by = 0; q.lease_expires = 0;
                            q.result.clear(); done = true;
                            if let Some(a) = state.pcp_agents.iter_mut().find(|a| a.id == agent_id && a.current_task == qid) {
                                a.current_task = 0; a.status = "idle".into();
                            }
                        }
                        _ => {}
                    }
                    if done { q.updated_at = now; }
                }
                state.pcp_audit.push(PcpAudit { at: now, link_id: 0,
                    tool: format!("queue.{action}"),
                    result: format!("item #{qid} {}", if done { "done" } else { "no-op" }) });
                note = format!("{action} item #{qid}: {}", if done { "done" } else { "no-op" });
            }
            _ => {
                respond(&mut stream, 400, "application/json", b"{\"error\":\"queue action must be enqueue|distribute|approve|cancel|requeue\"}");
                return;
            }
        }
        state.save();
        sync_graph(engine, state);
        respond(&mut stream, 200, "application/json; charset=utf-8",
            format!("{{\"ok\":true,\"note\":{},\"graph_summary\":{},\"work\":{}}}",
                js(&note), js(&engine.graph.summary()),
                pcp::queue_json(&state.pcp_queue, &state.pcp_agents, now_secs())).as_bytes());
    } else if method == "POST" && (clean_path == "/api/pcp/write/approve" || clean_path == "/api/pcp/write/rollback" || clean_path == "/api/pcp/write/reject") {
        // Exact local approval/rollback: only Ansy in the local UI,
        // each proposed edit executes once and reverses once.
        let wid = json_u64(&body_text, "id").unwrap_or(0);
        let mut done = false;
        let mut tool = "pcp.write".to_string();
        if clean_path.ends_with("approve") {
            if let Some(pos) = state.pcp_writes.iter().position(|w| w.id == wid && w.status == "pending_exact_approval") {
                let w = state.pcp_writes[pos].clone();
                tool = format!("mute.{}", w.kind);
                match w.kind.as_str() {
                    "task.create" => {
                        let tid = state.id();
                        state.tasks.push(Task { id: tid, title: w.value.clone(), project: "Personal".into(), done: false });
                        state.pcp_writes[pos].created_id = tid;
                        done = true;
                    }
                    "project.create" => {
                        if !state.projects.contains(&w.value) { state.projects.push(w.value.clone()); }
                        done = true;
                    }
                    "task.rename" => {
                        if let Ok(tid) = w.target.parse::<u64>() {
                            if let Some(t) = state.tasks.iter_mut().find(|t| t.id == tid) {
                                state.pcp_writes[pos].before = t.title.clone();
                                t.title = w.value.clone();
                                done = true;
                            }
                        }
                    }
                    "diagram.label" => {
                        state.pcp_writes[pos].before = state.diagram_patch.clone();
                        let patch = format!("{{\"layout\":2,\"nodes\":{{\"{}\":{{\"label\":{}}}}}}}", w.target, js(&w.value));
                        state.diagram_patch = patch;
                        done = true;
                    }
                    _ => {}
                }
                if done { state.pcp_writes[pos].status = "approved_executed_once".into(); }
            }
        } else if clean_path.ends_with("rollback") {
            if let Some(pos) = state.pcp_writes.iter().position(|w| w.id == wid && w.status == "approved_executed_once") {
                let w = state.pcp_writes[pos].clone();
                tool = format!("mute.{}", w.kind);
                match w.kind.as_str() {
                    "task.create" => { state.tasks.retain(|t| t.id != w.created_id); done = true; }
                    "project.create" => { state.projects.retain(|p| p != &w.value); done = true; }
                    "task.rename" => {
                        if let Ok(tid) = w.target.parse::<u64>() {
                            if let Some(t) = state.tasks.iter_mut().find(|t| t.id == tid) {
                                t.title = w.before.clone(); done = true;
                            }
                        }
                    }
                    "diagram.label" => { state.diagram_patch = w.before.clone(); done = true; }
                    _ => {}
                }
                if done { state.pcp_writes[pos].status = "rolled_back".into(); }
            }
        } else if let Some(w) = state.pcp_writes.iter_mut().find(|w| w.id == wid && w.status == "pending_exact_approval") {
            w.status = "rejected".into();
            done = true;
        }
        state.pcp_audit.push(PcpAudit { at: now_secs(), link_id: 0, tool,
            result: format!("{}: {}", clean_path, if done { "done once" } else { "nothing pending/executed" }) });
        state.save();
        sync_graph(engine, state);
        respond(&mut stream, 200, "application/json; charset=utf-8",
            format!("{{\"ok\":true,\"executed\":{},\"done\":{},\"detail\":{}}}", done, done,
                pcp::writes_json(&state.pcp_writes, &state.pcp_messages)).as_bytes());
    } else if clean_path.starts_with("/pcp/") {
        // Capability link surface (loopback). GET = allowed snapshot,
        // POST /pcp/<token>/mcp = MCP-style tools/list + tools/call.
        let rest = clean_path.trim_start_matches("/pcp/").to_string();
        let (token, is_mcp) = match rest.strip_suffix("/mcp") {
            Some(t) => (t.to_string(), true),
            None => (rest.clone(), false),
        };
        if method == "GET" && !is_mcp {
            match pcp_authorize(state, &token, "snapshot") {
                Ok(idx) => {
                    let scopes = state.pcp_links[idx].scopes.clone();
                    sync_graph(engine, state);
                    respond(&mut stream, 200, "application/json; charset=utf-8",
                        pcp_snapshot(state, engine, experts, &scopes).as_bytes());
                }
                Err(e) => respond(&mut stream, 400, "application/json",
                    format!("{{\"error\":{}}}", js(&e)).as_bytes()),
            }
        } else if method == "POST" && is_mcp {
            let rpc_method = json_string_field(&body_text, "method").unwrap_or_default();
            match pcp_authorize(state, &token, &rpc_method) {
                Ok(idx) => {
                    let scopes = state.pcp_links[idx].scopes.clone();
                    sync_graph(engine, state);
                    if rpc_method == "tools/list" {
                        respond(&mut stream, 200, "application/json; charset=utf-8",
                            format!("{{\"jsonrpc\":\"2.0\",\"result\":{}}}", pcp::tools_list_json(&scopes)).as_bytes());
                    } else if rpc_method == "tools/call" {
                        let name = json_string_field(&body_text, "name").unwrap_or_default();
                        if pcp::required_scope(&name).is_none() {
                            respond(&mut stream, 400, "application/json",
                                format!("{{\"error\":{}}}", js(&format!("tool {name} is not in the PCP allowlist"))).as_bytes());
                        } else if !scopes.iter().any(|x| x == pcp::required_scope(&name).unwrap()) {
                            let scope = pcp::required_scope(&name).unwrap();
                            state.pcp_audit.push(PcpAudit { at: now_secs(),
                                link_id: state.pcp_links[idx].id, tool: name.clone(),
                                result: format!("scope {scope} not granted") });
                            state.save();
                            respond(&mut stream, 400, "application/json",
                                format!("{{\"error\":{}}}", js(&format!("scope {scope} not granted to this PCP link"))).as_bytes());
                        } else if name == "mute.message.send" {
                            // Communication inside the PCP sandbox only:
                            // local message, Zero reads it, danger held,
                            // nothing external (no Telegram/WhatsApp).
                            let text = json_string_field(&body_text, "text").unwrap_or_default();
                            if text.trim().is_empty() || text.len() > 2000 {
                                respond(&mut stream, 400, "application/json", b"{\"error\":\"text is required (max 2000 bytes)\"}");
                            } else {
                                let decision = experts.decide(text.trim());
                                let mid = state.id();
                                let held = decision.danger;
                                if held {
                                    let aid = state.id();
                                    state.approvals.push(Approval { id: aid, text: text.trim().into(),
                                        status: "held — PCP message danger, not executed".into() });
                                }
                                state.pcp_messages.push(PcpMessage { id: mid,
                                    link_id: state.pcp_links[idx].id, text: text.trim().to_string(),
                                    status: if held { "held".into() } else { "local_only".into() },
                                    zero_route: decision.route.to_string(),
                                    zero_intent: decision.intent.to_string() });
                                state.save();
                                respond(&mut stream, 200, "application/json; charset=utf-8",
                                    format!("{{\"jsonrpc\":\"2.0\",\"result\":{{\"message_id\":{},\"status\":{},\"zero_route\":{},\"note\":\"Local PCP communication only; nothing sent externally.\"}}}}",
                                        mid, js(if held { "held" } else { "local_only" }), js(decision.route)).as_bytes());
                            }
                        } else if name == "mute.message.list" {
                            respond(&mut stream, 200, "application/json; charset=utf-8",
                                format!("{{\"jsonrpc\":\"2.0\",\"result\":{}}}", pcp::writes_json(&[], &state.pcp_messages)).as_bytes());
                        } else if name.starts_with("mute.agent.") || name.starts_with("mute.queue.") {
                            // Shared task queue for many agents: register,
                            // distribute, claim (lease), heartbeat, result.
                            // Queue scope only; one running item per agent;
                            // danger/private held by Zero at enqueue.
                            pcp_requeue_expired(state);
                            let link_id = state.pcp_links[idx].id;
                            let args = body_text.split("\"arguments\"").nth(1).unwrap_or(&body_text).to_string();
                            let now = now_secs();
                            let mut reply = String::new();
                            let mut error = String::new();
                            match name.as_str() {
                                "mute.agent.register" => {
                                    let aname = json_string_field(&args, "name").unwrap_or_default();
                                    let role = json_string_field(&args, "role").unwrap_or_else(|| "any".into());
                                    let caps = json_string_field(&args, "capabilities").unwrap_or_default();
                                    if aname.trim().is_empty() || aname.len() > 80 {
                                        error = "agent name is required (max 80 bytes)".into();
                                    } else if state.pcp_agents.iter().filter(|a| a.link_id == link_id).count() >= 64 {
                                        error = "agent limit for this link (64)".into();
                                    } else {
                                        let aid = state.id();
                                        state.pcp_agents.push(PcpAgent {
                                            id: aid, link_id,
                                            name: aname.trim().to_string(),
                                            role: if role.trim().is_empty() { "any".into() } else { role.trim().chars().take(60).collect() },
                                            capabilities: caps.trim().chars().take(300).collect(),
                                            status: "idle".into(),
                                            registered_at: now, last_heartbeat: now,
                                            ..Default::default() });
                                        state.pcp_audit.push(PcpAudit { at: now, link_id,
                                            tool: name.clone(), result: format!("agent #{aid} registered") });
                                        reply = format!("{{\"agent_id\":{},\"note\":\"Registered. Claim one item at a time; heartbeat keeps you alive.\"}}", aid);
                                    }
                                }
                                "mute.agent.heartbeat" => {
                                    let aid = json_u64(&args, "agent_id").unwrap_or(0);
                                    let st = json_string_field(&args, "status").unwrap_or_else(|| "idle".into());
                                    match state.pcp_agents.iter_mut().find(|a| a.id == aid && a.link_id == link_id) {
                                        Some(a) => {
                                            a.last_heartbeat = now;
                                            if a.current_task == 0 && matches!(st.as_str(), "idle" | "working") {
                                                a.status = st.clone();
                                            }
                                            reply = format!("{{\"agent\":{}}}", pcp::agent_json(a, now));
                                        }
                                        None => error = "agent_id not registered on this link".into(),
                                    }
                                }
                                "mute.queue.enqueue" => {
                                    let title = json_string_field(&args, "title").unwrap_or_default();
                                    if title.trim().is_empty() || title.len() > 500 {
                                        error = "title is required (max 500 bytes)".into();
                                    } else {
                                        let detail = json_string_field(&args, "detail").unwrap_or_default();
                                        let role = json_string_field(&args, "role").unwrap_or_else(|| "any".into());
                                        let node = json_string_field(&args, "graph_node").unwrap_or_else(|| "kernel".into());
                                        let qid = pcp_enqueue(state, experts, link_id, &title, &detail, &role, &node,
                                            json_u64_array(&args, "depends_on"));
                                        let q = state.pcp_queue.iter().find(|q| q.id == qid).unwrap();
                                        reply = format!("{{\"item\":{}}}", pcp::queue_item_json(q));
                                    }
                                }
                                "mute.queue.distribute" => {
                                    let titles = json_string_array(&args, "titles");
                                    let role = json_string_field(&args, "role").unwrap_or_else(|| "any".into());
                                    if titles.is_empty() || titles.len() > 50 {
                                        error = "titles array is required (1-50 items)".into();
                                    } else {
                                        let mut ids = Vec::new();
                                        for t in &titles {
                                            if !t.trim().is_empty() && t.len() <= 500 {
                                                ids.push(pcp_enqueue(state, experts, link_id, t, "", &role, "kernel", Vec::new()));
                                            }
                                        }
                                        reply = format!("{{\"distributed\":{},\"item_ids\":[{}],\"note\":\"Each item is claimable by a different agent.\"}}",
                                            ids.len(), ids.iter().map(|i| i.to_string()).collect::<Vec<_>>().join(","));
                                    }
                                }
                                "mute.queue.claim" => {
                                    let aid = json_u64(&args, "agent_id").unwrap_or(0);
                                    let lease = json_u64(&args, "lease_seconds").unwrap_or(120).clamp(1, 600);
                                    let agent = state.pcp_agents.iter().find(|a| a.id == aid && a.link_id == link_id).cloned();
                                    match agent {
                                        None => error = "agent_id not registered on this link".into(),
                                        Some(a) if a.current_task != 0 => {
                                            error = format!("agent already holds item #{}; finish or release it first", a.current_task);
                                        }
                                        Some(a) => {
                                            let done_ids: std::collections::HashSet<u64> = state.pcp_queue.iter()
                                                .filter(|q| q.status == "done").map(|q| q.id).collect();
                                            let ready = state.pcp_queue.iter().position(|q|
                                                q.status == "queued"
                                                && q.depends_on.iter().all(|d| done_ids.contains(d))
                                                && (q.role == "any" || q.role == a.role
                                                    || a.capabilities.split(|c: char| c == ',' || c.is_whitespace()).any(|c| c == q.role)));
                                            match ready {
                                                Some(pos) => {
                                                    let qid = state.pcp_queue[pos].id;
                                                    {
                                                        let q = &mut state.pcp_queue[pos];
                                                        q.status = "claimed".into();
                                                        q.claimed_by = aid;
                                                        q.lease_expires = now + lease;
                                                        q.attempts += 1;
                                                        q.updated_at = now;
                                                    }
                                                    if let Some(ag) = state.pcp_agents.iter_mut().find(|x| x.id == aid) {
                                                        ag.current_task = qid;
                                                        ag.status = "working".into();
                                                        ag.last_heartbeat = now;
                                                    }
                                                    state.pcp_audit.push(PcpAudit { at: now, link_id,
                                                        tool: name.clone(),
                                                        result: format!("agent #{aid} claimed item #{qid} (lease {lease}s)") });
                                                    let q = state.pcp_queue.iter().find(|q| q.id == qid).unwrap();
                                                    reply = format!("{{\"claimed\":true,\"item\":{},\"graph_summary\":{}}}",
                                                        pcp::queue_item_json(q), js(&engine.graph.summary()));
                                                }
                                                None => reply = "{\"claimed\":false,\"note\":\"No ready item for this agent role (dependencies or role).\"}".into(),
                                            }
                                        }
                                    }
                                }
                                "mute.queue.heartbeat" => {
                                    let aid = json_u64(&args, "agent_id").unwrap_or(0);
                                    let qid = json_u64(&args, "task_id").unwrap_or(0);
                                    let lease = json_u64(&args, "lease_seconds").unwrap_or(120).clamp(1, 600);
                                    match state.pcp_queue.iter_mut().find(|q| q.id == qid && q.status == "claimed" && q.claimed_by == aid) {
                                        Some(q) => {
                                            q.lease_expires = now + lease;
                                            q.updated_at = now;
                                            if let Some(ag) = state.pcp_agents.iter_mut().find(|x| x.id == aid && x.link_id == link_id) {
                                                ag.last_heartbeat = now;
                                            }
                                            reply = format!("{{\"ok\":true,\"task_id\":{},\"lease_expires\":{}}}", qid, now + lease);
                                        }
                                        None => error = "task_id is not claimed by this agent".into(),
                                    }
                                }
                                "mute.queue.result" => {
                                    let aid = json_u64(&args, "agent_id").unwrap_or(0);
                                    let qid = json_u64(&args, "task_id").unwrap_or(0);
                                    let result = json_string_field(&args, "result").unwrap_or_default();
                                    let status = json_string_field(&args, "status").unwrap_or_else(|| "done".into());
                                    if result.len() > 2000 || !matches!(status.as_str(), "done" | "failed") {
                                        error = "result max 2000 bytes; status must be done|failed".into();
                                    } else {
                                        let pos = state.pcp_queue.iter().position(|q|
                                            q.id == qid && q.status == "claimed" && q.claimed_by == aid);
                                        match pos {
                                            Some(pos) => {
                                                let attempts = state.pcp_queue[pos].attempts;
                                                let final_status = if status == "done" { "done" }
                                                    else if attempts >= 3 { "failed" } else { "queued" };
                                                {
                                                    let q = &mut state.pcp_queue[pos];
                                                    q.status = final_status.into();
                                                    q.result = result.trim().to_string();
                                                    q.claimed_by = 0;
                                                    q.lease_expires = 0;
                                                    q.updated_at = now;
                                                }
                                                if let Some(ag) = state.pcp_agents.iter_mut().find(|x| x.id == aid && x.link_id == link_id) {
                                                    ag.current_task = 0;
                                                    ag.status = "idle".into();
                                                    ag.last_heartbeat = now;
                                                    if final_status == "done" { ag.done_count += 1; }
                                                }
                                                state.pcp_audit.push(PcpAudit { at: now, link_id,
                                                    tool: name.clone(),
                                                    result: format!("agent #{aid} item #{qid} -> {final_status}") });
                                                let q = state.pcp_queue.iter().find(|q| q.id == qid).unwrap();
                                                reply = format!("{{\"item\":{},\"note\":\"Done unlocks dependents; failed requeues up to 3 attempts.\"}}",
                                                    pcp::queue_item_json(q));
                                            }
                                            None => error = "task_id is not claimed by this agent".into(),
                                        }
                                    }
                                }
                                "mute.queue.release" => {
                                    let aid = json_u64(&args, "agent_id").unwrap_or(0);
                                    let qid = json_u64(&args, "task_id").unwrap_or(0);
                                    match state.pcp_queue.iter_mut().find(|q| q.id == qid && q.status == "claimed" && q.claimed_by == aid) {
                                        Some(q) => {
                                            q.status = "queued".into();
                                            q.claimed_by = 0;
                                            q.lease_expires = 0;
                                            q.updated_at = now;
                                            if let Some(ag) = state.pcp_agents.iter_mut().find(|x| x.id == aid && x.link_id == link_id) {
                                                ag.current_task = 0;
                                                ag.status = "idle".into();
                                                ag.last_heartbeat = now;
                                            }
                                            state.pcp_audit.push(PcpAudit { at: now, link_id,
                                                tool: name.clone(),
                                                result: format!("agent #{aid} released item #{qid}") });
                                            reply = format!("{{\"ok\":true,\"task_id\":{},\"status\":\"queued\"}}", qid);
                                        }
                                        None => error = "task_id is not claimed by this agent".into(),
                                    }
                                }
                                _ => error = "unknown queue tool".into(),
                            }
                            state.save();
                            if error.is_empty() {
                                respond(&mut stream, 200, "application/json; charset=utf-8",
                                    format!("{{\"jsonrpc\":\"2.0\",\"result\":{}}}", reply).as_bytes());
                            } else {
                                respond(&mut stream, 400, "application/json",
                                    format!("{{\"error\":{}}}", js(&error)).as_bytes());
                            }
                        } else if name.starts_with("mute.task.") || name.starts_with("mute.project.") || name.starts_with("mute.diagram.") {
                            // Proposed limited edit via link: never free
                            // writing, never executes here. Exact local
                            // approval executes once; rollback reverses.
                            let kind = name.trim_start_matches("mute.").to_string();
                            let args = body_text.split("\"arguments\"").nth(1).unwrap_or(&body_text);
                            let value = json_string_field(args, "title")
                                .or_else(|| json_string_field(args, "name"))
                                .or_else(|| json_string_field(args, "label"))
                                .unwrap_or_default();
                            let target = json_u64(args, "id").map(|v| v.to_string())
                                .or_else(|| json_string_field(args, "node"))
                                .unwrap_or_default();
                            let valid = matches!(kind.as_str(), "task.create" | "project.create" | "task.rename" | "diagram.label")
                                && !value.trim().is_empty() && value.len() <= 500
                                && (kind == "task.create" || kind == "project.create" || !target.is_empty());
                            if !valid {
                                respond(&mut stream, 400, "application/json", b"{\"error\":\"limited PCP edit: kind/value/target invalid\"}");
                            } else {
                                let wid = state.id();
                                state.pcp_writes.push(PcpWrite { id: wid, kind: kind.clone(),
                                    target: target.clone(), value: value.trim().to_string(),
                                    status: "pending_exact_approval".into(), ..Default::default() });
                                let aid = state.id();
                                state.approvals.push(Approval { id: aid,
                                    text: format!("PCP edit #{wid}: {kind} {target} -> \"{}\"", value.trim()),
                                    status: "held — exact approval required, not executed".into() });
                                state.pcp_audit.push(PcpAudit { at: now_secs(),
                                    link_id: state.pcp_links[idx].id, tool: name.clone(),
                                    result: "edit proposed, held for exact approval".into() });
                                state.save();
                                respond(&mut stream, 200, "application/json; charset=utf-8",
                                    format!("{{\"jsonrpc\":\"2.0\",\"result\":{{\"executed\":false,\"approval_id\":{},\"note\":\"Proposed limited edit held. Exact local approval executes once; rollback reverses it.\"}}}}", wid).as_bytes());
                            }
                        } else if let Some(scope) = pcp::tool_scope(&name) {
                            if scopes.iter().any(|x| x == scope) {
                                let snap = pcp_snapshot(state, engine, experts, &[scope.to_string()]);
                                respond(&mut stream, 200, "application/json; charset=utf-8",
                                    format!("{{\"jsonrpc\":\"2.0\",\"result\":{{\"tool\":{},\"content\":{}}}}}", js(&name), snap).as_bytes());
                            } else {
                                respond(&mut stream, 400, "application/json",
                                    format!("{{\"error\":{}}}", js(&format!("scope {scope} not granted to this PCP link"))).as_bytes());
                            }
                        } else {
                            respond(&mut stream, 400, "application/json",
                                format!("{{\"error\":{}}}", js(&format!("tool {name} is not in the PCP allowlist"))).as_bytes());
                        }
                    } else {
                        respond(&mut stream, 400, "application/json", b"{\"error\":\"method must be tools/list or tools/call\"}");
                    }
                }
                Err(e) => respond(&mut stream, 400, "application/json",
                    format!("{{\"error\":{}}}", js(&e)).as_bytes()),
            }
        } else {
            respond(&mut stream, 400, "application/json", b"{\"error\":\"PCP link: GET snapshot or POST /mcp\"}");
        }
    } else if method == "POST" && clean_path == "/api/approvals/resolve" {
        // The owner's answer. Approving arms one exact action and releases it
        // once; the hash has to still match and the approval has to be unspent
        // and unexpired, or nothing runs.
        let mut note = "reviewed — not executed".to_string();
        if let Some(id) = json_u64(&body_text, "id") {
            let decision = json_string_field(&body_text, "decision").unwrap_or_else(|| "reviewed".into());
            let submitted = json_string_field(&body_text, "text");
            let now = now_secs();
            let mut reply_line: Option<String> = None;
            if let Some(h) = state.approvals_held.iter_mut().find(|h| h.id == id) {
                let action = h.action.clone();
                let channel = if h.channel.is_empty() { "local".to_string() } else { h.channel.clone() };
                let peer = if h.peer.is_empty() { "local-user".to_string() } else { h.peer.clone() };
                let hash = h.hash.clone();
                match h.resolve(&decision, now, submitted.as_deref()) {
                    engine::approval::Release::Refused(why) => note = format!("{why} — not executed"),
                    engine::approval::Release::Granted => match h.consume(now, &action) {
                        engine::approval::Release::Refused(why) => note = format!("{why} — not executed"),
                        engine::approval::Release::Granted => {
                            let msg = Incoming {
                                channel: "local",
                                sender: peer,
                                message_id: format!("approved-{id}-{now}"),
                                text: action.clone(),
                            };
                            let reply = engine.submit_released(&msg, now, &hash);
                            note = "approved — released once".to_string();
                            reply_line = Some(reply.text);
                            let _ = channel;
                        }
                    },
                }
                let line = h.status_line();
                if let Some(a) = state.approvals.iter_mut().find(|a| a.id == id) { a.status = line; }
            } else if let Some(a) = state.approvals.iter_mut().find(|a| a.id == id) {
                // Format-1 approvals carry no action record: review only, and
                // there is nothing that could be executed by mistake.
                a.status = if decision == "reject" { "rejected — not executed".into() } else { "reviewed — not executed (no action record)".into() };
                note = a.status.clone();
            }
            if let Some(t) = reply_line { state.chat.push(ChatLine { role: "Mute".into(), text: t }); }
            state.save();
        }
        respond(&mut stream, 200, "application/json",
            format!("{{\"ok\":true,\"outcome\":{}}}", js(&note)).as_bytes());
    } else {
        respond(&mut stream, 400, "application/json", b"{\"error\":\"not found\"}");
    }
}

fn open_browser(url: &str) {
    if std::env::var("MUTE_NO_OPEN").as_deref() == Ok("1") {
        return;
    }
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(url).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
}

fn main() {
    let preferred: u16 = std::env::var("MUTE_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8765);
    let mut listener = None;
    let mut port = preferred;
    for candidate in preferred..preferred.saturating_add(20) {
        match TcpListener::bind(("127.0.0.1", candidate)) {
            Ok(l) => {
                listener = Some(l);
                port = candidate;
                break;
            }
            Err(_) => continue,
        }
    }
    let Some(listener) = listener else {
        eprintln!("Mute: no free loopback port near {preferred}");
        std::process::exit(1);
    };
    let url = format!("http://127.0.0.1:{port}");
    println!("Mute local complete (stand-in model unless configured): {url}");
    println!("No real model/key/account/channel/publishing/money action is connected by default.");
    println!("Keep this window open. Press Ctrl+C to stop.");
    let state = AppState::load();
    let mut experts = Experts::train_fresh();
    if !state.corrections.is_empty() {
        experts.corrections = state.corrections.clone();
        // Retrain with persisted local traces through the same gate path:
        // replay as one batch by direct retrain via learn of last is wrong,
        // so rebuild fresh then adopt corrections and retrain internally
        // through a no-op learn cycle is avoided; status reflects traces.
        let corr = experts.corrections.clone();
        experts = Experts::train_fresh();
        for c in corr { let _ = experts.learn(c); }
    }
    eprintln!("Zero experts: held-out route {:.3} (keyword baseline {:.3}), train {:.1}ms, decide {:.1}us",
        experts.metrics.route_acc, experts.metrics.baseline_route_acc,
        experts.metrics.train_ms, experts.metrics.decide_us_avg);
    let shared = Arc::new(Mutex::new((build_engine(), state, experts)));
    let swarm_job = SwarmHandle::new();
    open_browser(&url);
    // Thread per loopback connection; engine/state stay serialized
    // behind one lock, swarm status/cancel bypass it.
    for stream in listener.incoming() {
        match stream {
            Ok(s) => {
                let shared = Arc::clone(&shared);
                let swarm_job = swarm_job.clone();
                std::thread::spawn(move || handle_conn(s, &shared, &swarm_job));
            }
            Err(_) => continue,
        }
    }
}

const HTML: &str = include_str!("ui.html");
