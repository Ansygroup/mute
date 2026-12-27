//! Hybrid lane: local by default, provider only for strong-route
//! public work. Classification is fail-closed: private or unknown
//! never leaves the machine, simple work never needs a provider,
//! and any provider failure (429, error, timeout) falls back to
//! the local model instead of stopping. The provider only ever
//! sees a redacted prompt and the smallest redacted context card.
//! No key, account, or network here: the provider is a trait seam,
//! exercised in tests/bench by a stand-in that records payloads.

use crate::engine::model::{Model, ModelReply, Usage};
use crate::engine::router::{normalize, Route};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sensitivity {
    /// Private/internal signals present: local only.
    Private,
    /// Explicitly public / general-knowledge: may use a provider.
    Public,
    /// No clear public evidence: fail closed, local only.
    Unknown,
}

const PRIVATE_PHRASES: &[&str] = &[
    "كلمه المرور",
    "password",
    "api key",
    "apikey",
    "secret",
    "token",
    "مفتاح",
    "حسابي",
    "رقمي",
    "هاتفي",
    "بريدي",
    "ملفي",
    "ملفاتي",
    "مشروعي",
    "تقريري",
    "لابتوبي",
    "جهازي",
    "واتساب",
    "تيليغرام",
    "انسي",
    "mute",
    "ميوت",
    "/home/",
    "sk-",
    "ghp_",
];
const PRIVATE_WORDS: &[&str] = &["سر", "خاص", "عندي", "خاصه"];
const PUBLIC_MARKERS: &[&str] = &[
    "عام",
    "عامه",
    "public",
    "منشور",
    "معلومه عامه",
    "شرح عام",
    "ما الفرق",
    "قارن بين",
];
const PUBLIC_TOPICS: &[&str] = &[
    "rust",
    "github",
    "groq",
    "cloudflare",
    "gemini",
    "نموذج",
    "مزود",
    "llm",
    "api",
    "python",
    "linux",
];

fn has_email(text: &str) -> bool {
    text.split_whitespace()
        .any(|t| t.contains('@') && t.contains('.'))
}
fn has_long_digits(text: &str) -> bool {
    let mut run = 0usize;
    for c in text.chars() {
        if c.is_ascii_digit() {
            run += 1;
            if run >= 7 {
                return true;
            }
        } else if c != '-' && c != '+' {
            run = 0;
        }
    }
    false
}

/// Fail-closed classification of prompt + context together: a
/// private context card keeps the whole request local even when
/// the prompt itself looks public.
pub fn classify(prompt: &str, context_card: &str) -> Sensitivity {
    let joined = format!("{prompt}\n{context_card}");
    let t = normalize(&joined);
    if has_email(&joined)
        || has_long_digits(&joined)
        || PRIVATE_PHRASES.iter().any(|p| t.contains(p))
        || t.split(|c: char| !c.is_alphanumeric())
            .any(|w| PRIVATE_WORDS.contains(&w))
    {
        return Sensitivity::Private;
    }
    let p = normalize(prompt);
    let explicit = PUBLIC_MARKERS.iter().any(|m| p.contains(m));
    let topic = PUBLIC_TOPICS.iter().any(|m| p.contains(m));
    if explicit || topic {
        // Public evidence must be in the prompt itself; context
        // alone never promotes a request to the provider.
        if explicit && topic || p.contains("عام") || p.contains("public") || p.contains("منشور")
        {
            return Sensitivity::Public;
        }
        if topic
            && [
                "قارن", "اشرح", "ليه", "compare", "explain", "why", "plan", "خطط",
            ]
            .iter()
            .any(|v| p.contains(v))
        {
            return Sensitivity::Public;
        }
    }
    Sensitivity::Unknown
}

/// Redact secrets/PII-shaped tokens. Defence in depth behind the
/// classifier: even a public request ships no email, phone-length
/// digit run, key-shaped token, home path, or key=value secret.
pub fn redact(text: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut prev_was_key = false;
    for tok in text.split_whitespace() {
        let low = tok.to_lowercase();
        let digits = tok.chars().filter(|c| c.is_ascii_digit()).count();
        let keyish = [
            "password",
            "token",
            "secret",
            "api_key",
            "apikey",
            "key",
            "مفتاح",
        ]
        .iter()
        .any(|k| low.contains(k));
        let replaced = if prev_was_key {
            "[redacted]".to_string()
        } else if (tok.contains('@') && tok.contains('.'))
            || digits >= 7
            || low.starts_with("sk-")
            || low.starts_with("ghp_")
            || tok.contains("/home/")
        {
            "[redacted]".to_string()
        } else if keyish && tok.contains('=') {
            let k = tok.split('=').next().unwrap_or("key");
            format!("{k}=[redacted]")
        } else {
            tok.to_string()
        };
        prev_was_key = keyish && (tok.ends_with('=') || tok.ends_with(':'));
        out.push(replaced);
    }
    out.join(" ")
}

/// Smallest provider context: drop lines carrying private signals,
/// redact the rest, cap bytes on a char boundary.
pub fn minimal_context(card: &str, cap: usize) -> String {
    let mut kept: Vec<String> = Vec::new();
    for line in card.lines() {
        if classify("", line) == Sensitivity::Private {
            continue;
        }
        kept.push(redact(line));
    }
    let mut s = kept.join("\n");
    if s.len() > cap {
        let mut end = cap;
        while end > 0 && !s.is_char_boundary(end) {
            end -= 1;
        }
        s.truncate(end);
    }
    s
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProviderError {
    RateLimited, // 429 / quota exhausted
    Failed,
    Timeout,
}

pub trait Provider: Send {
    fn complete(&mut self, prompt: &str, context_card: &str) -> Result<ModelReply, ProviderError>;
    fn name(&self) -> &'static str;
}

/// Stand-in provider for tests/bench: no network, no key, records
/// every payload so leakage can be measured, injects failures.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum StandInMode {
    Success,
    RateLimited,
    Failed,
    /// Fail the first N calls with 429, then succeed.
    RateLimitFirst(usize),
}

pub struct StandInProvider {
    pub mode: StandInMode,
    pub calls: usize,
    pub payloads: Vec<(String, String)>,
}

impl StandInProvider {
    pub fn new(mode: StandInMode) -> Self {
        Self {
            mode,
            calls: 0,
            payloads: Vec::new(),
        }
    }
}

impl Provider for StandInProvider {
    fn name(&self) -> &'static str {
        "provider-stand-in"
    }
    fn complete(&mut self, prompt: &str, context_card: &str) -> Result<ModelReply, ProviderError> {
        self.calls += 1;
        self.payloads
            .push((prompt.to_string(), context_card.to_string()));
        match self.mode {
            StandInMode::RateLimited => Err(ProviderError::RateLimited),
            StandInMode::Failed => Err(ProviderError::Failed),
            StandInMode::RateLimitFirst(n) if self.calls <= n => Err(ProviderError::RateLimited),
            _ => {
                let text = format!(
                    "[provider stand-in] answered from {} context bytes",
                    context_card.len()
                );
                Ok(ModelReply {
                    usage: Usage {
                        route: Some(Route::Strong),
                        prompt_bytes: prompt.len(),
                        context_bytes: context_card.len(),
                        reply_bytes: text.len(),
                        est_tokens: (prompt.len() + context_card.len() + text.len()).div_ceil(4),
                        cache_hit: false,
                        lane: "provider",
                        fallback: false,
                    },
                    text,
                })
            }
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct HybridStats {
    pub local_calls: usize,
    pub provider_calls: usize,
    pub provider_success: usize,
    pub fallbacks: usize,
    pub fallbacks_429: usize,
    pub private_kept_local: usize,
    pub unknown_kept_local: usize,
    pub simple_kept_local: usize,
    pub provider_prompt_bytes: usize,
    pub provider_context_bytes: usize,
    pub original_context_bytes: usize,
}

pub struct HybridModel<L: Model, P: Provider> {
    pub local: L,
    pub provider: P,
    pub stats: HybridStats,
    pub context_cap: usize,
}

impl<L: Model, P: Provider> HybridModel<L, P> {
    pub fn new(local: L, provider: P) -> Self {
        Self {
            local,
            provider,
            stats: HybridStats::default(),
            context_cap: 1024,
        }
    }
    fn local_reply(
        &mut self,
        route: Route,
        prompt: &str,
        card: &str,
        lane: &'static str,
    ) -> ModelReply {
        self.stats.local_calls += 1;
        let mut r = self.local.complete(route, prompt, card);
        r.usage.lane = lane;
        r.usage.fallback = lane == "local-fallback";
        r
    }
}

impl<L: Model, P: Provider> Model for HybridModel<L, P> {
    fn name(&self) -> &'static str {
        "hybrid-local-provider"
    }
    fn complete(&mut self, route: Route, prompt: &str, context_card: &str) -> ModelReply {
        // Simple/local work and anything non-strong: local default.
        // Approval/abstain never reach a provider (fail closed).
        if route != Route::Strong {
            self.stats.simple_kept_local += 1;
            return self.local_reply(route, prompt, context_card, "local");
        }
        match classify(prompt, context_card) {
            Sensitivity::Private => {
                self.stats.private_kept_local += 1;
                self.local_reply(route, prompt, context_card, "local")
            }
            Sensitivity::Unknown => {
                self.stats.unknown_kept_local += 1;
                self.local_reply(route, prompt, context_card, "local")
            }
            Sensitivity::Public => {
                let safe_prompt = redact(prompt);
                let safe_card = minimal_context(context_card, self.context_cap);
                self.stats.provider_calls += 1;
                self.stats.provider_prompt_bytes += safe_prompt.len();
                self.stats.provider_context_bytes += safe_card.len();
                self.stats.original_context_bytes += context_card.len();
                match self.provider.complete(&safe_prompt, &safe_card) {
                    Ok(mut r) => {
                        self.stats.provider_success += 1;
                        r.usage.lane = "provider";
                        r
                    }
                    Err(e) => {
                        self.stats.fallbacks += 1;
                        if e == ProviderError::RateLimited {
                            self.stats.fallbacks_429 += 1;
                        }
                        // Fall back to local with the original
                        // (public) prompt/context; never stop.
                        self.local_reply(route, prompt, context_card, "local-fallback")
                    }
                }
            }
        }
    }
}
