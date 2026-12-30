//! Channel adapter: WhatsApp/Telegram are the door; this is the
//! Mute engine behind them. Stand-in model, no real accounts, no sending.
//! Danger is held for approval and never executed by the kernel.

use crate::engine::cache::{fingerprint, Cache};
use crate::engine::graph::Graph;
use crate::engine::index::Index;
use crate::engine::instant::{ack_text, classify as instant_classify, route_name as instant_route_name, InstantRoute};
use crate::engine::ledger::{AppendOutcome, Ledger, LedgerError};
use crate::engine::model::{Model, StandInModel, Usage};
use crate::engine::router::{route, Route};
use crate::engine::scout::{CalibratedRoute, Calibrator, Thresholds};
use std::collections::HashSet;
use std::path::Path;

#[derive(Clone, Debug)]
pub struct Incoming {
    pub channel: &'static str, // "whatsapp" | "telegram" | "local"
    pub sender: String,
    pub message_id: String,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    Answered,
    ApprovalHold,
    Abstained,
    Duplicate,
}

#[derive(Clone, Debug)]
pub struct Reply {
    pub outcome: Outcome,
    pub route: Route,
    pub text: String,
    pub context_bytes: usize,
    pub cache_hit: bool,
    /// Calibrated P(cheap is enough), when calibration is fitted.
    pub p_cheap: Option<f64>,
    pub usage: Usage,
    /// Instant-reply ack, produced before any model work.
    pub ack: &'static str,
    pub instant_route: &'static str,
    /// Graph path explaining this route, read from the core graph.
    pub graph_explanation: String,
}

impl Incoming {
    /// Door contract for the EXISTING WhatsApp transport (not rebuilt):
    /// it hands us id/sender/text; we hand back an Outgoing or nothing.
    pub fn whatsapp(message_id: &str, sender: &str, text: &str) -> Self {
        Self {
            channel: "whatsapp",
            sender: sender.into(),
            message_id: message_id.into(),
            text: text.into(),
        }
    }
    pub fn telegram(message_id: &str, sender: &str, text: &str) -> Self {
        Self {
            channel: "telegram",
            sender: sender.into(),
            message_id: message_id.into(),
            text: text.into(),
        }
    }
}

/// What the existing transport should send. Duplicate -> None (send nothing).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outgoing {
    pub channel: &'static str,
    pub to: String,
    pub text: String,
}
impl Reply {
    pub fn outgoing(&self, msg: &Incoming) -> Option<Outgoing> {
        if self.outcome == Outcome::Duplicate || self.text.is_empty() {
            None
        } else {
            Some(Outgoing {
                channel: msg.channel,
                to: msg.sender.clone(),
                text: self.text.clone(),
            })
        }
    }
}

#[derive(Clone, Debug)]
pub struct Trace {
    pub channel: &'static str,
    pub route: Route,
    pub context_bytes: usize,
    pub cache_hit: bool,
    pub p_cheap: Option<f64>,
    pub est_tokens: usize,
}

pub struct Engine {
    pub index: Index,
    pub cache: Cache,
    seen: HashSet<String>,
    pub traces: Vec<Trace>,
    pub enabled: bool, // kill switch: false disables this engine
    ledger: Option<Ledger>,
    model: Box<dyn Model>,
    calibration: Option<(Calibrator, Thresholds)>,
    /// Context-card byte cap sent to the model. Small local models
    /// need a small card or prompt processing dominates reply time.
    pub context_cap: usize,
    /// Structured architecture/task graph the engine reads for
    /// status, route explanation and reply context. The Diagrams
    /// screen renders/edits this same graph.
    pub graph: Graph,
    /// Set by `submit_released` for the duration of one call: the hash of an
    /// action the owner has approved. It lifts exactly one hold, once.
    release: Option<String>,
}

impl Engine {
    pub fn new(index: Index) -> Self {
        Self {
            index,
            cache: Cache::new(1024 * 1024),
            seen: HashSet::new(),
            traces: Vec::new(),
            enabled: true,
            ledger: None,
            model: Box::new(StandInModel::default()),
            calibration: None,
            context_cap: 4096,
            graph: Graph::default(),
            release: None,
        }
    }

    /// Submit one request with a single-use approval attached. The hold is
    /// lifted for this call only if the text still hashes to `approved_hash`.
    pub fn submit_released(&mut self, msg: &Incoming, now: u64, approved_hash: &str) -> Reply {
        let saved = self.release.take();
        self.release = Some(approved_hash.to_string());
        let reply = self.submit(msg, now);
        self.release = saved;
        reply
    }

    /// Set the context-card byte cap (default 4096).
    pub fn with_context_cap(mut self, cap: usize) -> Self {
        self.context_cap = cap;
        self
    }

    /// Plug a real provider driver behind the same seam (stand-in default).
    pub fn with_model(mut self, model: Box<dyn Model>) -> Self {
        self.model = model;
        self
    }
    pub fn model_name(&self) -> &'static str {
        self.model.name()
    }

    /// Fit routing calibration on labelled (score, cheap-is-enough)
    /// samples and select thresholds under a 5% abstention budget.
    /// Danger/approval routing is never calibrated away.
    pub fn with_calibration(mut self, samples: &[(f64, bool)]) -> Self {
        let cal = Calibrator::fit(samples);
        let t = Thresholds::select(&cal, samples, 0.05);
        self.calibration = Some((cal, t));
        self
    }

    /// Feature score for calibration: lexical route prior minus length.
    fn feature_score(route: Route, text: &str) -> f64 {
        let prior = match route {
            Route::Cheap => 1.5,
            Route::Strong => -1.5,
            Route::Local => 2.0,
            _ => 0.0,
        };
        prior - text.chars().count() as f64 / 200.0
    }

    /// Attach durable ledger: dedupe and approval holds survive restart.
    /// Existing WhatsApp/Telegram transports stay untouched; this only
    /// wires the new engine behind them.
    pub fn with_ledger(mut self, path: &Path) -> Result<Self, LedgerError> {
        self.ledger = Some(Ledger::open(path)?);
        Ok(self)
    }

    pub fn submit(&mut self, msg: &Incoming, now: u64) -> Reply {
        let durable_id = format!("msg:{}:{}", msg.channel, msg.message_id);
        if let Some(ledger) = &mut self.ledger {
            match ledger.append(&durable_id, "message.received", msg.text.as_bytes()) {
                Ok(AppendOutcome::Duplicate(_)) => {
                    return Reply {
                        outcome: Outcome::Duplicate,
                        route: Route::Local,
                        text: String::new(),
                        context_bytes: 0,
                        cache_hit: false,
                        p_cheap: None,
                        usage: Usage::default(),
                        ack: ack_text(instant_classify(&msg.text)),
                        instant_route: instant_route_name(instant_classify(&msg.text)),
                        graph_explanation: self.graph.explain_route(Route::Local),
                    };
                }
                Ok(AppendOutcome::Appended(_)) => {}
                Err(_) => {
                    return Reply {
                        outcome: Outcome::Abstained,
                        route: Route::Abstain,
                        text: "Durable log unavailable. Nothing was executed.".into(),
                        context_bytes: 0,
                        cache_hit: false,
                        p_cheap: None,
                        usage: Usage::default(),
                        ack: ack_text(instant_classify(&msg.text)),
                        instant_route: instant_route_name(instant_classify(&msg.text)),
                        graph_explanation: self.graph.explain_route(Route::Local),
                    };
                }
            }
        }
        if !self
            .seen
            .insert(format!("{}:{}", msg.channel, msg.message_id))
        {
            return Reply {
                outcome: Outcome::Duplicate,
                route: Route::Local,
                text: String::new(),
                context_bytes: 0,
                cache_hit: false,
                p_cheap: None,
                usage: Usage::default(),
                ack: ack_text(instant_classify(&msg.text)),
                instant_route: instant_route_name(instant_classify(&msg.text)),
                graph_explanation: self.graph.explain_route(Route::Local),
            };
        }
        let mut decision = route(&msg.text);
        // A released approval lifts this hold for this call only, and only
        // for the exact action it was given for. Everything else stays held.
        if decision.route == Route::ApprovalHold {
            if let Some(hash) = self.release.take() {
                if hash == format!("{:016x}", fingerprint(msg.text.as_bytes())) {
                    decision.route = Route::Cheap;
                    decision.reason = "released-by-approval";
                }
            }
        }
        // Calibrated refinement for non-danger routes only. Routing
        // uncertainty escalates to Strong; it never asks the user.
        let (effective_route, p_cheap) = match (decision.route, &self.calibration) {
            (Route::Cheap | Route::Strong, Some((cal, t))) => {
                let p = cal.probability(Self::feature_score(decision.route, &msg.text));
                let r = match t.route(p) {
                    CalibratedRoute::Cheap => Route::Cheap,
                    CalibratedRoute::Strong | CalibratedRoute::Abstain => Route::Strong,
                };
                (r, Some(p))
            }
            (r, _) => (r, None),
        };
        let mut usage = Usage::default();
        let (outcome, text, context_bytes, cache_hit) = match effective_route {
            Route::ApprovalHold => (
                Outcome::ApprovalHold,
                "Held for your approval. Nothing was executed.".to_string(),
                0,
                false,
            ),
            Route::Abstain => (
                Outcome::Abstained,
                "Not sure what you mean. Say it another way?".to_string(),
                0,
                false,
            ),
            r => {
                let fp = fingerprint(msg.text.as_bytes());
                let key = format!("{}:{}:{}", msg.channel, msg.sender, msg.text);
                if let Some(hit) = self.cache.get(&key, fp, now) {
                    usage = Usage {
                        route: Some(r),
                        cache_hit: true,
                        lane: "cache",
                        ..Usage::default()
                    };
                    (Outcome::Answered, hit, 0, true)
                } else {
                    if instant_classify(&msg.text) == InstantRoute::Known {
                        // Known lane never calls a model. A deterministic
                        // index hit answers with provenance; a miss abstains
                        // instead of inventing an answer.
                        let card = self.index.context_card(&msg.text, self.context_cap);
                        if card.is_empty() {
                            (Outcome::Abstained, "Not in known memory yet.".to_string(), 0, false)
                        } else {
                            usage = Usage {
                                route: Some(r),
                                lane: "known-index",
                                ..Usage::default()
                            };
                            let bytes = card.len();
                            (Outcome::Answered, card.trim_end().to_string(), bytes, false)
                        }
                    } else {
                    let mut card = self.index.context_card(&msg.text, self.context_cap);
                    card.push_str(&self.graph.context_card(r));
                    let bytes = card.len();
                    let reply = self.model.complete(r, &msg.text, &card);
                    usage = reply.usage;
                    self.cache.put(key, reply.text.clone(), fp, now, 3600);
                    (Outcome::Answered, reply.text, bytes, false)
                    }
                }
            }
        };
        if let Some(ledger) = &mut self.ledger {
            if outcome == Outcome::ApprovalHold {
                let hash = format!("{:016x}", fingerprint(msg.text.as_bytes()));
                let _ = ledger.propose_approval(&durable_id, &hash);
            }
            let _ = ledger.append(
                &format!("out:{durable_id}"),
                "message.outcome",
                format!("{outcome:?}").as_bytes(),
            );
        }
        self.traces.push(Trace {
            channel: msg.channel,
            route: effective_route,
            context_bytes,
            cache_hit,
            p_cheap,
            est_tokens: usage.est_tokens,
        });
        Reply {
            outcome,
            route: effective_route,
            text,
            context_bytes,
            cache_hit,
            p_cheap,
            usage,
            ack: ack_text(instant_classify(&msg.text)),
            instant_route: instant_route_name(instant_classify(&msg.text)),
            graph_explanation: self.graph.explain_route(effective_route),
        }
    }
}
