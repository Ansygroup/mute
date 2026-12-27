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
//! Without a local model port and without the stand-in allowance this
//! process exits non-zero, so the TypeScript side falls back to the
//! existing path instead of answering with a fake model. Provider registry
//! (Cloudflare->Groq->NVIDIA NIM->OpenRouter free, one key each) is
//! wired to HttpDriver, but provider calls stay OFF unless
//! MUTE_PROVIDER_HTTP=1 and a provider has a key slot present plus an
//! explicit model config (and endpoint for Cloudflare). Default is
//! stand-in/local fallback; private/unknown/simple never leave device.

use mute_engine::channel::{Engine, Incoming, Outcome};
use mute_engine::http_driver::HttpDriver;
use mute_engine::providers::{default_catalog, ProviderRegistry};
use mute_engine::index::{Doc, Index};
use mute_engine::local_free::{json_escape, json_string_field, LocalFreeModel};
use mute_engine::model::{Model, ModelReply, StandInModel};
use mute_engine::router::Route;
use std::io::{BufRead, Write};
use std::path::PathBuf;

/// Adapter: registry as the engine Model. Strong public -> provider
/// lane (429/failure -> next -> local); private/unknown/simple local.
struct RegistryModel(ProviderRegistry<BoxModel, HttpDriver<mute_engine::http_driver::AutoTransport>>);
impl Model for RegistryModel {
    fn name(&self) -> &'static str { "provider-registry" }
    fn complete(&mut self, route: Route, prompt: &str, card: &str) -> ModelReply {
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64).unwrap_or(0);
        self.0.complete(route, prompt, card, now_ms).reply
    }
}


/// Provider config from environment NAMES only. Key values are never
/// read here (presence check only); HttpDriver reads the one key from
/// its slot at call time. A provider is enabled only when ALL hold:
/// MUTE_PROVIDER_HTTP=1, its key slot is present, an explicit valid
/// model is configured, and its endpoint is valid (Cloudflare has no
/// default endpoint, so its endpoint env is required). Anything else
/// fails closed to local fallback. Model/endpoint are non-secret
/// operator config; leaking the few config strings gives them the
/// process lifetime the catalog type expects.
fn configure_providers(
    catalog: &mut [mute_engine::providers::CatalogEntry],
    driver: &mut HttpDriver<mute_engine::http_driver::AutoTransport>,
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
            eprintln!("mute-engine: provider {} disabled: {model_var} not set", e.id);
            continue;
        };
        let model = model.trim().to_string();
        if model.is_empty()
            || model.len() > 128
            || !model.chars().all(|c| c.is_ascii_graphic() && !matches!(c, '"' | '\\'))
        {
            eprintln!("mute-engine: provider {} disabled: {model_var} invalid", e.id);
            continue;
        }
        let endpoint_var = format!("{prefix}_ENDPOINT");
        match std::env::var(&endpoint_var) {
            Ok(url) => {
                if driver.set_endpoint(e.id, url.trim()).is_err() {
                    eprintln!("mute-engine: provider {} disabled: {endpoint_var} invalid", e.id);
                    continue;
                }
            }
            Err(_) => {
                if driver.endpoint(e.id).is_none() {
                    eprintln!("mute-engine: provider {} disabled: {endpoint_var} required", e.id);
                    continue;
                }
            }
        }
        e.model = Box::leak(model.into_boxed_str());
        e.key_present = true;
        eprintln!("mute-engine: provider {} enabled (key slot present, model configured)", e.id);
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
    let mut driver = HttpDriver::new();
    configure_providers(&mut catalog, &mut driver);
    let registry = ProviderRegistry::new(BoxModel(local), driver, catalog)
        .expect("one key per provider");
    // Synthetic trial references only. These are deliberately labelled
    // and contain no user, account, channel, or provider data.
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
