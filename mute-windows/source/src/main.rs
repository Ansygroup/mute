//! Mute for Windows — local trial, standalone single executable.
//!
//! Original Rust, std only, zero dependencies, no Python, no Electron.
//! Serves the approved dark-glass design on loopback only and opens it
//! in the default browser. Scope is honest: LOCAL TRIAL, stand-in only,
//! no real model/account/channel unless Ansy explicitly opts a provider
//! in through environment key slots (same gates as the local trial).
//! Danger requests are held for approval and never executed.

mod engine;

use engine::channel::{Engine, Incoming, Outcome};
use engine::http_driver::HttpDriver;
use engine::index::{Doc, Index};
use engine::local_free::{json_escape, json_string_field, LocalFreeModel};
use engine::model::{Model, ModelReply, StandInModel};
use engine::providers::{default_catalog, ProviderRegistry};
use engine::router::Route;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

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
            source: "synthetic-trial-status".into(),
            lines: vec![
                "Local trial status: running locally with a deterministic stand-in only.".into(),
                "No real model, provider key, account, channel, publishing, or money action is connected.".into(),
            ],
        },
        Doc {
            source: "synthetic-trial-guide".into(),
            lines: vec![
                "Local trial guide: danger is held for approval and nothing is executed.".into(),
                "Known status answers come from this synthetic index without a model.".into(),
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

fn handle_message(engine: &mut Engine, body: &str) -> (u16, String) {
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
        sender: "windows-trial".into(),
        message_id: format!("win-{}-{}", now, SEQ.fetch_add(1, Ordering::Relaxed)),
        text,
    };
    let reply = engine.submit(&msg, now);
    let outcome = match reply.outcome {
        Outcome::Answered => "answered",
        Outcome::ApprovalHold => "approval_hold",
        Outcome::Abstained => "abstained",
        Outcome::Duplicate => "duplicate",
    };
    (
        200,
        format!(
            "{{\"outcome\":\"{outcome}\",\"route\":\"{}\",\"text\":\"{}\",\"context_bytes\":{},\"cache_hit\":{},\"lane\":\"{}\",\"ack\":\"{}\",\"instant_route\":\"{}\"}}",
            route_name(reply.route),
            json_escape(&reply.text),
            reply.context_bytes,
            reply.cache_hit,
            reply.usage.lane,
            json_escape(reply.ack),
            reply.instant_route,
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

fn handle_conn(mut stream: TcpStream, engine: &mut Engine) {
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

    if method == "GET" && (path == "/" || path == "/index.html") {
        respond(&mut stream, 200, "text/html; charset=utf-8", HTML.as_bytes());
    } else if method == "GET" && path == "/health" {
        respond(&mut stream, 200, "application/json", b"{\"ok\":true,\"scope\":\"local-trial-stand-in\"}");
    } else if method == "POST" && path == "/api/message" {
        let (status, json) = handle_message(engine, &String::from_utf8_lossy(&body));
        respond(&mut stream, status, "application/json; charset=utf-8", json.as_bytes());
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
    println!("Mute LOCAL TRIAL (stand-in only): {url}");
    println!("No real model/key/account/channel/publishing/money action is connected by default.");
    println!("Keep this window open. Press Ctrl+C to stop.");
    let mut engine = build_engine();
    open_browser(&url);
    // Sequential loopback server: one local user, engine stays on one
    // thread exactly like the original trial process.
    for stream in listener.incoming() {
        match stream {
            Ok(s) => handle_conn(s, &mut engine),
            Err(_) => continue,
        }
    }
}

const HTML: &str = include_str!("ui.html");
