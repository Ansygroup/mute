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
use engine::graph::{Graph, LocalFacts};
use engine::http_driver::HttpDriver;
use engine::index::{Doc, Index};
use engine::local_free::{json_escape, json_string_field, LocalFreeModel};
use engine::model::{Model, ModelReply, StandInModel};
use engine::providers::{default_catalog, ProviderRegistry};
use engine::router::Route;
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
    chat: Vec<ChatLine>,
    /// Diagram edit patch (JSON text): node positions/labels edited
    /// offline in the Diagrams screen. Empty = default layout.
    diagram_patch: String,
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
                    ["chat", role, text] => st.chat.push(ChatLine { role: dec(role), text: dec(text) }),
                    ["diagram", patch] => st.diagram_patch = dec(patch),
                    _ => {}
                }
            }
        }
        st
    }
    fn save(&self) {
        let mut out = format!("meta\t{}\t{}\t{}\t{}\n", self.next_id, self.onboarded as u8, self.provider_opt_in as u8, enc(&self.background_name));
        for p in &self.projects { out.push_str(&format!("project\t{}\n", enc(p))); }
        for t in &self.tasks { out.push_str(&format!("task\t{}\t{}\t{}\t{}\n", t.id, t.done as u8, enc(&t.project), enc(&t.title))); }
        for n in &self.memory { out.push_str(&format!("memory\t{}\t{}\n", n.id, enc(&n.text))); }
        for f in &self.files { out.push_str(&format!("file\t{}\t{}\t{}\n", f.id, enc(&f.name), enc(&f.content))); }
        for a in &self.approvals { out.push_str(&format!("approval\t{}\t{}\t{}\n", a.id, enc(&a.status), enc(&a.text))); }
        for c in self.chat.iter().rev().take(100).collect::<Vec<_>>().into_iter().rev() { out.push_str(&format!("chat\t{}\t{}\n", enc(&c.role), enc(&c.text))); }
        if !self.diagram_patch.is_empty() { out.push_str(&format!("diagram\t{}\n", enc(&self.diagram_patch))); }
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
        format!("{{\"ok\":true,\"scope\":\"local-complete\",\"model\":{},\"provider_http_env\":{},\"provider_opt_in\":{},\"channels\":{{\"whatsapp\":\"not connected\",\"telegram\":\"not connected\",\"browser\":\"local page only\"}},\"onboarded\":{},\"background_name\":{},\"data_path\":{},\"projects\":[{}],\"tasks\":[{}],\"memory\":[{}],\"files\":[{}],\"approvals\":[{}],\"chat\":[{}],\"diagram_patch\":{},\"graph\":{{\"summary\":{},\"nodes\":{},\"edges\":{},\"read_us_per_read\":{}}}}}",
            js(if local_model {"local model port configured"} else {"deterministic stand-in"}), provider_env, self.provider_opt_in, self.onboarded, js(&self.background_name), js(&self.path.display().to_string()), projects, tasks, memory, files, approvals, chat,
            if self.diagram_patch.trim_start().starts_with('{') { self.diagram_patch.clone() } else { "null".to_string() },
            js(&graph.summary()), graph.nodes.len(), graph.edges.len(), graph_read_us)
    }
}

/// Diagrams screen renders/edits the core graph (engine::graph):
/// architecture + projects/tasks/relations from local state. Edits
/// are a patch kept in local state; export is standalone offline
/// HTML. No network, no account, no external diagram tool.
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
    format!("{{\"ok\":true,\"title\":\"Mute graph (architecture, tasks, relations)\",\"graph\":{},\"patch\":{},\"read_us_per_read\":{},\"counts\":{{\"tasks\":{},\"memory\":{},\"files\":{},\"approvals\":{}}}}}",
        engine.graph.to_json(), patch, measure_graph_read_us(&engine.graph),
        state.tasks.len(), state.memory.len(), state.files.len(), state.approvals.len())
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// Standalone offline export of the same core graph: one HTML file,
/// inline SVG, Shift+E drag/label editing, patch download.
fn diagram_export_html(engine: &Engine) -> String {
    let g = &engine.graph;
    let mut edges = String::new();
    for e in &g.edges {
        let (Some(a), Some(b)) = (g.node(&e.from), g.node(&e.to)) else { continue };
        edges.push_str(&format!(
            "<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"#ffb648\" stroke-width=\"2\" stroke-dasharray=\"6 8\" opacity=\".75\"/><text x=\"{}\" y=\"{}\" fill=\"#c9beb0\" font-size=\"12\" text-anchor=\"middle\">{}</text>",
            a.x + 170, a.y + 34, b.x, b.y + 34, (a.x + 170 + b.x) / 2, (a.y + b.y) / 2 + 26, html_escape(&e.label)));
    }
    let mut nodes = String::new();
    for n in &g.nodes {
        nodes.push_str(&format!(
            "<g class=\"node\" data-id=\"{}\" transform=\"translate({},{})\"><rect width=\"170\" height=\"68\" rx=\"16\" fill=\"rgba(32,27,22,.92)\" stroke=\"rgba(255,214,170,.35)\"/><text class=\"lbl\" x=\"16\" y=\"30\" fill=\"#f5efe6\" font-size=\"17\" font-weight=\"700\">{}</text><text x=\"16\" y=\"52\" fill=\"#c9beb0\" font-size=\"12\">{}</text></g>",
            html_escape(&n.id), n.x, n.y, html_escape(&n.label), html_escape(&n.sub)));
    }
    format!("<!doctype html><html lang=\"en\" dir=\"ltr\"><head><meta charset=\"utf-8\"><title>Mute graph</title>\
<style>body{{margin:0;font-family:system-ui,sans-serif;background:#070605;color:#f5efe6;padding:24px}}h1{{font-size:1.5rem}}p{{color:#c9beb0}}svg{{width:100%;height:auto;background:radial-gradient(700px 420px at 72% 8%,rgba(255,166,66,.16),transparent 62%),#0b0908;border:1px solid rgba(255,214,170,.22);border-radius:24px}}body.edit .node{{cursor:grab}}button{{border:1px solid rgba(255,214,170,.35);background:rgba(255,182,72,.12);color:#f5efe6;border-radius:999px;padding:9px 16px;cursor:pointer}}</style></head><body>\
<h1>Mute graph — architecture, tasks, relations</h1><p>{}</p><p>Offline file exported from Mute. Press <b>Shift+E</b> to edit: drag nodes, click a node to rename it, then download the patch JSON. Nothing leaves this device.</p>\
<p><button id=\"editBtn\">Direct Edit (Shift+E)</button> <button id=\"patchBtn\">Download patch JSON</button></p>\
<svg id=\"stage\" viewBox=\"0 0 1010 920\" role=\"img\" aria-label=\"Mute graph\">{edges}{nodes}</svg>\
<script>const patch={{nodes:{{}}}};let edit=false,drag=null;\
function setEdit(v){{edit=v;document.body.classList.toggle('edit',v);document.querySelector('#editBtn').textContent=v?'Done editing':'Direct Edit (Shift+E)'}}\
document.querySelector('#editBtn').onclick=()=>setEdit(!edit);\
addEventListener('keydown',e=>{{if(e.shiftKey&&(e.key==='E'||e.key==='e'))setEdit(!edit)}});\
const svg=document.querySelector('#stage');\
function pt(e){{const r=svg.getBoundingClientRect();return{{x:(e.clientX-r.left)*1010/r.width,y:(e.clientY-r.top)*920/r.height}}}}\
svg.addEventListener('pointerdown',e=>{{if(!edit)return;const g=e.target.closest('.node');if(!g)return;const m=/translate\\((-?[\\d.]+)[ ,]+(-?[\\d.]+)\\)/.exec(g.getAttribute('transform'));drag={{g,id:g.dataset.id,dx:pt(e).x-+m[1],dy:pt(e).y-+m[2],moved:false}};g.setPointerCapture(e.pointerId)}});\
svg.addEventListener('pointermove',e=>{{if(!drag)return;const p=pt(e);const x=Math.max(0,Math.min(840,p.x-drag.dx)),y=Math.max(0,Math.min(852,p.y-drag.dy));drag.g.setAttribute('transform',`translate(${{x}},${{y}})`);drag.moved=true;(patch.nodes[drag.id]??={{}}).x=Math.round(x);patch.nodes[drag.id].y=Math.round(y)}});\
svg.addEventListener('pointerup',e=>{{if(!drag)return;if(edit&&!drag.moved){{const t=drag.g.querySelector('.lbl');const v=prompt('Node label',t.textContent);if(v){{t.textContent=v;(patch.nodes[drag.id]??={{}}).label=v}}}}drag=null}});\
document.querySelector('#patchBtn').onclick=()=>{{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(patch,null,2)],{{type:'application/json'}}));a.download='mute-diagram-patch.json';a.click()}};\
</script></body></html>", html_escape(&g.summary()))
}

fn handle_message(engine: &mut Engine, state: &mut AppState, body: &str) -> (u16, String) {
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
            "{{\"outcome\":\"{outcome}\",\"route\":\"{}\",\"text\":\"{}\",\"context_bytes\":{},\"cache_hit\":{},\"lane\":\"{}\",\"ack\":\"{}\",\"instant_route\":\"{}\",\"graph_explanation\":\"{}\",\"graph_summary\":\"{}\"}}",
            route_name(reply.route),
            json_escape(&reply.text),
            reply.context_bytes,
            reply.cache_hit,
            reply.usage.lane,
            json_escape(reply.ack),
            reply.instant_route,
            json_escape(&reply.graph_explanation),
            json_escape(&engine.graph.summary()),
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

fn handle_conn(mut stream: TcpStream, engine: &mut Engine, state: &mut AppState) {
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
                if buf.len() > 65_536 {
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
    if content_length > 65_536 {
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
    if method == "GET" && (clean_path == "/" || clean_path == "/index.html") {
        respond(&mut stream, 200, "text/html; charset=utf-8", HTML.as_bytes());
    } else if method == "GET" && clean_path == "/health" {
        respond(&mut stream, 200, "application/json", b"{\"ok\":true,\"scope\":\"local-complete\"}");
    } else if method == "GET" && clean_path == "/api/state" {
        respond(&mut stream, 200, "application/json; charset=utf-8", state.to_json().as_bytes());
    } else if method == "POST" && clean_path == "/api/message" {
        let (status, json) = handle_message(engine, state, &body_text);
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
    } else if method == "POST" && clean_path == "/api/approvals/resolve" {
        if let Some(id) = json_u64(&body_text, "id") {
            let decision = json_string_field(&body_text, "decision").unwrap_or_else(|| "reviewed".into());
            if let Some(a) = state.approvals.iter_mut().find(|a| a.id == id) {
                a.status = if decision == "reject" { "rejected — not executed".into() } else { "reviewed — still not executed by local Mute".into() };
            }
            state.save();
        }
        respond(&mut stream, 200, "application/json", state.to_json().as_bytes());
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
    let mut engine = build_engine();
    let mut state = AppState::load();
    open_browser(&url);
    // Sequential loopback server: one local user, engine stays on one
    // thread exactly like the original trial process.
    for stream in listener.incoming() {
        match stream {
            Ok(s) => handle_conn(s, &mut engine, &mut state),
            Err(_) => continue,
        }
    }
}

const HTML: &str = include_str!("ui.html");
