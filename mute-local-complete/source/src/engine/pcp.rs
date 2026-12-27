//! Pirate Context Protocol (PCP) — original idea inside local Mute.
//!
//! Short-lived, revocable, read-only capability links into an
//! allowlisted slice of Mute state, spoken MCP-style (tools/list,
//! tools/call JSON-RPC). Sandbox/tool gate rules:
//! - only allowlisted read tools; no memory/files/chat/channel
//!   message bodies, no secrets, no private data;
//! - links expire (max 1h) and can be revoked instantly; only a
//!   hash of the token is stored, the token is shown once;
//! - writes never run through a link: a write request becomes an
//!   exact approval record, and only Ansy's local approval of that
//!   exact action can execute it, once.

use crate::engine::local_free::json_escape;

pub const READ_TOOLS: &[(&str, &str)] = &[
    ("mute.status", "Counts and scope only; no private bodies."),
    ("mute.graph", "Core graph summary and route explanation."),
    ("mute.channels", "WhatsApp/Telegram connection status only; no messages."),
    ("mute.model", "Zero model status and measured accuracy."),
    ("mute.diagram", "Diagram counts, drift line, preset/locale."),
];
pub const WRITE_TOOLS: &[(&str, &str)] = &[
    ("mute.task.create", "Propose creating one task. Never runs via link; exact local approval required, rollback available."),
    ("mute.project.create", "Propose creating one project. Exact local approval required, rollback available."),
    ("mute.task.rename", "Propose renaming one task by id. Exact local approval required, rollback restores the old title."),
    ("mute.diagram.label", "Propose renaming one diagram node label. Exact local approval required, rollback restores the prior patch."),
    ("mute.message.send", "Send a local PCP message to Mute (communication inside the sandbox only; nothing external, danger held)."),
    ("mute.message.list", "List local PCP messages only; no chat/channel/memory bodies."),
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

pub fn valid_scope(s: &str) -> Option<&'static str> {
    match s {
        "status" => Some("status"),
        "graph" => Some("graph"),
        "channels" => Some("channels"),
        "model" => Some("model"),
        "diagram" => Some("diagram"),
        _ => None,
    }
}

pub fn tool_scope(tool: &str) -> Option<&'static str> {
    match tool {
        "mute.status" => Some("status"),
        "mute.graph" => Some("graph"),
        "mute.channels" => Some("channels"),
        "mute.model" => Some("model"),
        "mute.diagram" => Some("diagram"),
        _ => None,
    }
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
    let mut tools: Vec<String> = READ_TOOLS
        .iter()
        .filter(|(name, _)| tool_scope(name).map(|s| scopes.iter().any(|x| x == s)).unwrap_or(false))
        .map(|(name, desc)| format!(
            "{{\"name\":{},\"description\":{},\"readOnly\":true,\"inputSchema\":{{\"type\":\"object\",\"properties\":{{}}}}}}",
            js(name), js(desc)))
        .collect();
    for (name, desc) in WRITE_TOOLS {
        tools.push(format!(
            "{{\"name\":{},\"description\":{},\"readOnly\":false,\"approvalRequired\":true,\"inputSchema\":{{\"type\":\"object\",\"properties\":{{\"title\":{{\"type\":\"string\"}}}},\"required\":[\"title\"]}}}}",
            js(name), js(desc)));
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
        "{{\"ok\":true,\"protocol\":\"PCP (Pirate Context Protocol), MCP-style tools over short-lived revocable read-only links\",\"rules\":[\"allowlisted read tools only\",\"no memory/files/chat/channel bodies\",\"no secrets or private data\",\"writes become exact approvals and never run via link\",\"links expire within 1 hour and revoke instantly\"],\"links\":[{}],\"audit\":[{}]}}",
        ls.join(","), au.join(","))
}
