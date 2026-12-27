//! Line protocol server for the Mute engine kernel.
//! One JSON object per line in, one JSON object per line out:
//!   in:  {"channel":"whatsapp|telegram|browser","sender":"..",
//!         "message_id":"..","text":"..","now":123}
//!   out: {"outcome":"answered|approval_hold|abstained|duplicate",
//!         "route":"local|cheap|strong|approval_hold|abstain",
//!         "text":"..","context_bytes":0,"cache_hit":false,"lane":".."}
//! Environment:
//!   MUTE_ENGINE_LEDGER     durable ledger path (dedupe/approvals survive)
//!   MUTE_LOCAL_MODEL_PORT  llama.cpp port on 127.0.0.1 (Qwen3.5-0.8B);
//!                          loopback enforced by the driver
//!   MUTE_ENGINE_ALLOW_STANDIN=1  tests only: deterministic stand-in model
//!   MUTE_CLOUDFLARE_ENDPOINT     Cloudflare Workers AI URL (embeds the
//!                                operator's account id, so no default;
//!                                unset = that provider fails closed)
//!   MUTE_GROQ_ENDPOINT / MUTE_NVIDIA_NIM_ENDPOINT /
//!   MUTE_OPENROUTER_ENDPOINT     optional endpoint overrides; plain
//!                                http:// is loopback-only (driver-enforced)
//! Without a local model port and without the stand-in allowance this
//! process exits non-zero, so the TypeScript side falls back to the
//! existing path instead of answering with a fake model. Provider registry
//! (Cloudflare->Groq->NVIDIA NIM->OpenRouter free, one key each) is
//! wired behind the same flag with the real HTTP driver
//! (`http_driver`): keys are read at call time from each entry's slot
//! only, never stored or logged; no key / no endpoint / any provider
//! failure falls through to the next provider, then local, labelled.

use mute_engine::channel::{Engine, Incoming, Outcome};
use mute_engine::http_driver::{AutoTransport, HttpDriver};
use mute_engine::providers::{default_catalog, ProviderRegistry};
use mute_engine::index::Index;
use mute_engine::local_free::{json_escape, json_string_field, LocalFreeModel};
use mute_engine::model::{Model, ModelReply, StandInModel};
use mute_engine::router::Route;
use std::io::{BufRead, Write};
use std::path::PathBuf;

/// Endpoint override env var per provider id. Cloudflare has no
/// default endpoint (its URL embeds the operator's account id), so
/// it stays unconfigured - and fails closed to the next provider -
/// until the operator sets MUTE_CLOUDFLARE_ENDPOINT locally.
const ENDPOINT_ENV: [(&str, &str); 4] = [
    ("cloudflare-workers-ai", "MUTE_CLOUDFLARE_ENDPOINT"),
    ("groq", "MUTE_GROQ_ENDPOINT"),
    ("nvidia-nim", "MUTE_NVIDIA_NIM_ENDPOINT"),
    ("openrouter-free", "MUTE_OPENROUTER_ENDPOINT"),
];

/// Real HTTP driver with configured default endpoints plus any
/// operator endpoint overrides from the environment. An invalid
/// override exits non-zero (fail closed, TypeScript side falls back
/// to the existing path) instead of silently using a default the
/// operator did not intend. The override value itself is never
/// printed: a Cloudflare URL carries the account id.
fn http_driver() -> HttpDriver<AutoTransport> {
    let mut driver = HttpDriver::new();
    for (id, env_name) in ENDPOINT_ENV {
        if let Ok(url) = std::env::var(env_name) {
            if url.trim().is_empty() {
                continue;
            }
            if let Err(code) = driver.set_endpoint(id, url.trim()) {
                eprintln!("mute-engine: invalid {env_name}: {code}");
                std::process::exit(4);
            }
        }
    }
    driver
}

/// Adapter: registry as the engine Model. Strong public -> provider
/// lane (429/failure -> next -> local); private/unknown/simple local.
struct RegistryModel(ProviderRegistry<BoxModel, HttpDriver<AutoTransport>>);
impl Model for RegistryModel {
    fn name(&self) -> &'static str { "provider-registry" }
    fn complete(&mut self, route: Route, prompt: &str, card: &str) -> ModelReply {
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64).unwrap_or(0);
        self.0.complete(route, prompt, card, now_ms).reply
    }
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

fn main() {
    let port: Option<u16> = std::env::var("MUTE_LOCAL_MODEL_PORT")
        .ok()
        .and_then(|v| v.parse().ok());
    let allow_standin = std::env::var("MUTE_ENGINE_ALLOW_STANDIN").as_deref() == Ok("1");
    if port.is_none() && !allow_standin {
        eprintln!("mute-engine: no local model port; refusing to answer");
        std::process::exit(2);
    }
    let local: Box<dyn Model> = match port {
        Some(p) => Box::new(LocalFreeModel::new(p)),
        None => Box::new(StandInModel::default()),
    };
    let mut catalog = default_catalog();
    for e in &mut catalog {
        e.key_present = std::env::var_os(e.key_slot).is_some();
    }
    let registry = ProviderRegistry::new(BoxModel(local), http_driver(), catalog)
        .expect("one key per provider");
    let mut engine = Engine::new(Index::build(vec![])).with_model(Box::new(RegistryModel(registry)));
    if let Ok(path) = std::env::var("MUTE_ENGINE_LEDGER") {
        if !path.is_empty() {
            match engine.with_ledger(&PathBuf::from(&path)) {
                Ok(e) => engine = e,
                Err(err) => {
                    eprintln!("mute-engine: ledger unavailable: {err:?}");
                    std::process::exit(3);
                }
            }
        }
    }
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let channel = json_string_field(&line, "channel").unwrap_or_else(|| "local".into());
        let channel: &'static str = match channel.as_str() {
            "whatsapp" => "whatsapp",
            "telegram" => "telegram",
            "browser" => "browser",
            _ => "local",
        };
        let msg = Incoming {
            channel,
            sender: json_string_field(&line, "sender").unwrap_or_default(),
            message_id: json_string_field(&line, "message_id").unwrap_or_default(),
            text: json_string_field(&line, "text").unwrap_or_default(),
        };
        let now: u64 = json_string_field(&line, "now")
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);
        let reply = engine.submit(&msg, now);
        let outcome = match reply.outcome {
            Outcome::Answered => "answered",
            Outcome::ApprovalHold => "approval_hold",
            Outcome::Abstained => "abstained",
            Outcome::Duplicate => "duplicate",
        };
        let _ = writeln!(
            out,
            "{{\"outcome\":\"{outcome}\",\"route\":\"{}\",\"text\":\"{}\",\"context_bytes\":{},\"cache_hit\":{},\"lane\":\"{}\",\"ack\":\"{}\",\"instant_route\":\"{}\"}}",
            route_name(reply.route),
            json_escape(&reply.text),
            reply.context_bytes,
            reply.cache_hit,
            reply.usage.lane,
            json_escape(reply.ack),
            reply.instant_route,
        );
        let _ = out.flush();
    }
}

/// Shim so HybridModel can own a boxed local model.
struct BoxModel(Box<dyn Model>);
impl Model for BoxModel {
    fn name(&self) -> &'static str {
        self.0.name()
    }
    fn complete(&mut self, route: Route, prompt: &str, card: &str) -> ModelReply {
        self.0.complete(route, prompt, card)
    }
}
