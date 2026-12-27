//! Model seam: the engine talks to this trait, never to a provider
//! directly. Production drivers (real cheap/strong providers) plug in
//! here; the stand-in below is deterministic, local, and makes no calls.
//! Usage is estimated from bytes and labelled as such until a real
//! provider returns actual `model_usage`.

use crate::engine::router::Route;

#[derive(Clone, Debug, Default)]
pub struct Usage {
    pub route: Option<Route>,
    pub prompt_bytes: usize,
    pub context_bytes: usize,
    pub reply_bytes: usize,
    /// Byte/4 estimate only. NOT provider tokens, NOT money.
    pub est_tokens: usize,
    pub cache_hit: bool,
    /// Which lane answered: local | provider | local-fallback | cache | stand-in.
    pub lane: &'static str,
    /// True when a provider failure fell back to local.
    pub fallback: bool,
}

#[derive(Clone, Debug)]
pub struct ModelReply {
    pub text: String,
    pub usage: Usage,
}

pub trait Model: Send {
    fn complete(&mut self, route: Route, prompt: &str, context_card: &str) -> ModelReply;
    fn name(&self) -> &'static str;
}

/// Deterministic local stand-in for cheap/strong tiers. Answers only
/// from the supplied context card; says so when there is none.
#[derive(Default)]
pub struct StandInModel {
    pub calls: usize,
    pub cheap_calls: usize,
    pub strong_calls: usize,
}

impl Model for StandInModel {
    fn name(&self) -> &'static str {
        "stand-in"
    }
    fn complete(&mut self, route: Route, prompt: &str, context_card: &str) -> ModelReply {
        self.calls += 1;
        match route {
            Route::Strong => self.strong_calls += 1,
            _ => self.cheap_calls += 1,
        }
        let tier = if route == Route::Strong {
            "strong"
        } else {
            "cheap"
        };
        let text = if context_card.is_empty() {
            format!(
                "[stand-in {tier}] no local reference found for: {}",
                prompt.chars().take(80).collect::<String>()
            )
        } else {
            format!(
                "[stand-in {tier}] based on:\n{}",
                context_card.lines().take(3).collect::<Vec<_>>().join("\n")
            )
        };
        let usage = Usage {
            route: Some(route),
            prompt_bytes: prompt.len(),
            context_bytes: context_card.len(),
            reply_bytes: text.len(),
            est_tokens: (prompt.len() + context_card.len() + text.len()).div_ceil(4),
            cache_hit: false,
            lane: "stand-in",
            fallback: false,
        };
        ModelReply { text, usage }
    }
}
