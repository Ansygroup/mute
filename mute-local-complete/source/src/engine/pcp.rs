//! Pirate Context Protocol (PCP) — original idea inside local Mute.
//!
//! Short-lived, revocable capability links into an allowlisted slice
//! of Mute, spoken MCP-style (tools/list, tools/call JSON-RPC), so a
//! partner agent (Instinct) and many worker agents can read, write
//! (limited) and share one task queue without Telegram.
//! Sandbox/tool gate rules:
//! - read scopes: status/graph/channels/model/diagram/tasks —
//!   allowlisted slices only; no memory/files/chat/channel bodies,
//!   no secrets, no private data;
//! - write scope: proposed limited edits + local messages. Edits
//!   never run through a link: they become an exact approval record
//!   and only Ansy's local approval executes them, once, with
//!   rollback. Danger (Zero) is held, never executed;
//! - queue scope: registered agents enqueue/claim/heartbeat/result
//!   work items. One running item per agent, lease + heartbeat,
//!   expired leases requeue, dependencies unlock only on done,
//!   failed items requeue (bounded attempts). Queue writes touch
//!   only the queue — never files, accounts, money or publishing;
//! - links expire (max 1h) and revoke instantly; only a hash of
//!   the token is stored, the token is shown once. Every use,
//!   claim, result and edit is audited locally.

use crate::engine::local_free::json_escape;

pub const READ_TOOLS: &[(&str, &str, &str)] = &[
    ("mute.status", "status", "Counts and scope only; no private bodies."),
    ("mute.graph", "graph", "Core graph summary and route explanation."),
    ("mute.channels", "channels", "WhatsApp/Telegram connection status only; no messages."),
    ("mute.model", "model", "Zero model status and measured accuracy."),
    ("mute.diagram", "diagram", "Diagram counts, drift line, preset/locale."),
    ("mute.tasks", "tasks", "PCP task queue + registered agents (shared work titles/results only)."),
    ("mute.agents", "tasks", "Registered PCP agents, roles, heartbeat and current item."),
];
pub const WRITE_TOOLS: &[(&str, &str)] = &[
    ("mute.task.create", "Propose creating one task. Never runs via link; exact local approval required, rollback available."),
    ("mute.project.create", "Propose creating one project. Exact local approval required, rollback available."),
    ("mute.task.rename", "Propose renaming one task by id. Exact local approval required, rollback restores the old title."),
    ("mute.diagram.label", "Propose renaming one diagram node label. Exact local approval required, rollback restores the prior patch."),
    ("mute.message.send", "Send a local PCP message to Mute (communication inside the sandbox only; nothing external, danger held)."),
    ("mute.message.list", "List local PCP messages only; no chat/channel/memory bodies."),
];
pub const QUEUE_TOOLS: &[(&str, &str)] = &[
    ("mute.agent.register", "Register one worker agent on this link {name, role, capabilities}. Returns agent_id."),
    ("mute.agent.heartbeat", "Agent heartbeat {agent_id, status}; keeps the agent visibly alive."),
    ("mute.queue.enqueue", "Enqueue one shared work item {title, detail, role, depends_on, graph_node}. Zero reads it; danger/private held for approval."),
    ("mute.queue.distribute", "Distribute many work items at once {titles:[...], role}; each becomes one queue item for a different agent."),
    ("mute.queue.claim", "Claim the next ready item for {agent_id} (role-matched, dependencies done, one running per agent, lease)."),
    ("mute.queue.heartbeat", "Extend the lease on a claimed item {agent_id, task_id}."),
    ("mute.queue.result", "Report a result {agent_id, task_id, result, status:done|failed}; done unlocks dependents, failed requeues (bounded)."),
    ("mute.queue.release", "Release a claimed item back to the queue {agent_id, task_id}."),
];

pub const SCOPES: &[&str] = &[
    "status", "graph", "channels", "model", "diagram", "tasks", "write", "queue",
];

/// A proposed limited edit. Never free writing: allowlisted kinds,
/// exact local approval to execute once, rollback to reverse once.
#[derive(Clone, Debug, Default)]
pub struct PcpWrite {
    pub id: u64,
    pub kind: String,   // task.create|project.create|task.rename|diagram.label
    pub target: String, // task id / node id / ""
    pub value: String,  // proposed title/name/label
    pub before: String, // prior value/patch for rollback
    pub status: String, // pending_exact_approval|approved_executed_once|rolled_back|rejected
    pub created_id: u64,
}

#[derive(Clone, Debug, Default)]
pub struct PcpMessage {
    pub id: u64,
    pub link_id: u64,
    pub text: String,
    pub status: String, // local_only|held
    pub zero_route: String,
    pub zero_intent: String,
}

#[derive(Clone, Debug, Default)]
pub struct PcpLink {
    pub id: u64,
    pub token_hash: String,
    pub label: String,
    pub scopes: Vec<String>,
    pub created_at: u64,
    pub expires_at: u64,
    pub revoked: bool,
    pub uses: u64,
}

#[derive(Clone, Debug, Default)]
pub struct PcpAudit {
    pub at: u64,
    pub link_id: u64,
    pub tool: String,
    pub result: String,
}

/// One registered worker agent, bound to the link that created it.
/// Many agents share the queue; each holds at most one running item.
#[derive(Clone, Debug, Default)]
pub struct PcpAgent {
    pub id: u64,
    pub link_id: u64,
    pub name: String,
    pub role: String,
    pub capabilities: String,
    pub status: String, // idle|working|stale (derived on read)
    pub current_task: u64,
    pub done_count: u64,
    pub registered_at: u64,
    pub last_heartbeat: u64,
}

/// One shared work item in the PCP queue. Dependencies are queue
/// ids; graph_node ties the item to the core graph / Swarm unit.
#[derive(Clone, Debug, Default)]
pub struct PcpQueueItem {
    pub id: u64,
    pub title: String,
    pub detail: String,
    pub role: String,
    pub graph_node: String,
    pub depends_on: Vec<u64>,
    pub status: String, // queued|claimed|done|failed|held|cancelled
    pub claimed_by: u64,
    pub lease_expires: u64,
    pub attempts: u64,
    pub result: String,
    pub zero_route: String,
    pub zero_intent: String,
    pub created_by_link: u64,
    pub created_at: u64,
    pub updated_at: u64,
}

pub fn valid_scope(s: &str) -> Option<&'static str> {
    SCOPES.iter().copied().find(|x| *x == s)
}

pub fn tool_scope(tool: &str) -> Option<&'static str> {
    READ_TOOLS.iter().find(|(n, _, _)| *n == tool).map(|(_, s, _)| *s)
}

/// Scope a tool needs: read slice, "write", or "queue".
pub fn required_scope(tool: &str) -> Option<&'static str> {
    if let Some(s) = tool_scope(tool) {
        return Some(s);
    }
    if WRITE_TOOLS.iter().any(|(n, _)| *n == tool) {
        return Some("write");
    }
    if QUEUE_TOOLS.iter().any(|(n, _)| *n == tool) {
        return Some("queue");
    }
    None
}

/// FNV-1a 64 over token + salt label. Storage hash only; the link
/// itself is a local loopback capability, short-lived and revocable.
pub fn token_hash(token: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in format!("mute-pcp-v1:{token}").bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

/// Token from time + sequence + process entropy (addresses/ASLR).
/// Shown once to Ansy; only its hash persists.
pub fn mint_token(seq: u64, now_ms: u64) -> String {
    let mut x = now_ms ^ seq.wrapping_mul(0x9e3779b97f4a7c15);
    x ^= (&x as *const u64) as u64;
    let mut out = String::from("pcp_");
    for _ in 0..4 {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        out.push_str(&format!("{x:016x}"));
    }
    out
}

fn js(s: &str) -> String {
    format!("\"{}\"", json_escape(s))
}

pub fn tools_list_json(scopes: &[String]) -> String {
    let has = |s: &str| scopes.iter().any(|x| x == s);
    let mut tools: Vec<String> = READ_TOOLS
        .iter()
        .filter(|(_, scope, _)| has(scope))
        .map(|(name, scope, desc)| format!(
            "{{\"name\":{},\"description\":{},\"scope\":{},\"readOnly\":true,\"inputSchema\":{{\"type\":\"object\",\"properties\":{{}}}}}}",
            js(name), js(desc), js(scope)))
        .collect();
    if has("write") {
        for (name, desc) in WRITE_TOOLS {
            tools.push(format!(
                "{{\"name\":{},\"description\":{},\"scope\":\"write\",\"readOnly\":false,\"approvalRequired\":true,\"inputSchema\":{{\"type\":\"object\",\"properties\":{{\"title\":{{\"type\":\"string\"}}}},\"required\":[\"title\"]}}}}",
                js(name), js(desc)));
        }
    }
    if has("queue") {
        for (name, desc) in QUEUE_TOOLS {
            tools.push(format!(
                "{{\"name\":{},\"description\":{},\"scope\":\"queue\",\"readOnly\":false,\"inputSchema\":{{\"type\":\"object\",\"properties\":{{\"agent_id\":{{\"type\":\"integer\"}},\"task_id\":{{\"type\":\"integer\"}},\"title\":{{\"type\":\"string\"}}}}}}}}",
                js(name), js(desc)));
        }
    }
    format!("{{\"tools\":[{}]}}", tools.join(","))
}

pub fn writes_json(writes: &[PcpWrite], messages: &[PcpMessage]) -> String {
    let ws: Vec<String> = writes.iter().map(|w| format!(
        "{{\"id\":{},\"kind\":{},\"target\":{},\"value\":{},\"before\":{},\"status\":{},\"created_id\":{}}}",
        w.id, js(&w.kind), js(&w.target), js(&w.value), js(&w.before), js(&w.status), w.created_id)).collect();
    let ms: Vec<String> = messages.iter().map(|m| format!(
        "{{\"id\":{},\"link_id\":{},\"text\":{},\"status\":{},\"zero_route\":{},\"zero_intent\":{}}}",
        m.id, m.link_id, js(&m.text), js(&m.status), js(&m.zero_route), js(&m.zero_intent))).collect();
    format!("{{\"writes\":[{}],\"messages\":[{}]}}", ws.join(","), ms.join(","))
}

pub fn agent_json(a: &PcpAgent, now: u64) -> String {
    let stale = now.saturating_sub(a.last_heartbeat) > 180;
    format!(
        "{{\"id\":{},\"link_id\":{},\"name\":{},\"role\":{},\"capabilities\":{},\"status\":{},\"current_task\":{},\"done_count\":{},\"registered_at\":{},\"last_heartbeat\":{},\"stale\":{}}}",
        a.id, a.link_id, js(&a.name), js(&a.role), js(&a.capabilities),
        js(if stale && a.current_task == 0 { "stale" } else { &a.status }),
        a.current_task, a.done_count, a.registered_at, a.last_heartbeat, stale)
}

pub fn queue_item_json(q: &PcpQueueItem) -> String {
    format!(
        "{{\"id\":{},\"title\":{},\"detail\":{},\"role\":{},\"graph_node\":{},\"depends_on\":[{}],\"status\":{},\"claimed_by\":{},\"lease_expires\":{},\"attempts\":{},\"result\":{},\"zero_route\":{},\"zero_intent\":{},\"created_by_link\":{},\"created_at\":{},\"updated_at\":{}}}",
        q.id, js(&q.title), js(&q.detail), js(&q.role), js(&q.graph_node),
        q.depends_on.iter().map(|d| d.to_string()).collect::<Vec<_>>().join(","),
        js(&q.status), q.claimed_by, q.lease_expires, q.attempts, js(&q.result),
        js(&q.zero_route), js(&q.zero_intent), q.created_by_link, q.created_at, q.updated_at)
}

/// Queue + agents snapshot: shared work only (titles/results agents
/// put in the queue), never memory/files/chat/channel bodies.
pub fn queue_json(items: &[PcpQueueItem], agents: &[PcpAgent], now: u64) -> String {
    let count = |s: &str| items.iter().filter(|q| q.status == s).count();
    format!(
        "{{\"queue\":[{}],\"agents\":[{}],\"counts\":{{\"queued\":{},\"claimed\":{},\"done\":{},\"failed\":{},\"held\":{},\"cancelled\":{},\"agents\":{}}}}}",
        items.iter().map(queue_item_json).collect::<Vec<_>>().join(","),
        agents.iter().map(|a| agent_json(a, now)).collect::<Vec<_>>().join(","),
        count("queued"), count("claimed"), count("done"), count("failed"),
        count("held"), count("cancelled"), agents.len())
}

pub fn links_json(links: &[PcpLink], audit: &[PcpAudit], now: u64) -> String {
    let ls: Vec<String> = links.iter().map(|l| format!(
        "{{\"id\":{},\"label\":{},\"scopes\":[{}],\"created_at\":{},\"expires_at\":{},\"expired\":{},\"revoked\":{},\"uses\":{},\"token\":\"shown once at creation; only hash stored\"}}",
        l.id, js(&l.label),
        l.scopes.iter().map(|s| js(s)).collect::<Vec<_>>().join(","),
        l.created_at, l.expires_at, now >= l.expires_at, l.revoked, l.uses)).collect();
    let au: Vec<String> = audit.iter().rev().take(50).map(|a| format!(
        "{{\"at\":{},\"link_id\":{},\"tool\":{},\"result\":{}}}",
        a.at, a.link_id, js(&a.tool), js(&a.result))).collect();
    format!(
        "{{\"ok\":true,\"protocol\":\"PCP (Pirate Context Protocol), MCP-style tools over short-lived revocable scoped links\",\"rules\":[\"read scopes are allowlisted slices only\",\"no memory/files/chat/channel bodies\",\"no secrets or private data\",\"write scope proposes limited edits; exact local approval executes once, rollback reverses\",\"queue scope: registered agents claim one item each with lease+heartbeat; danger held\",\"links expire within 1 hour and revoke instantly\"],\"links\":[{}],\"audit\":[{}]}}",
        ls.join(","), au.join(","))
}
