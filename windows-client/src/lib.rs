//! The Windows hand's protocol: MCP over stdio, one JSON-RPC object per line.
//!
//! This module is the transport and nothing else. It answers `initialize`, `tools/list` and
//! `tools/call`, refuses every other method by name, and never touches a screen. The screen work
//! arrives in later changes behind the same six tool names, so the brain above it does not change
//! when the hand learns to see.

use serde_json::{json, Value};

pub mod session;

use session::Sessions;

/// The MCP protocol version this hand speaks.
pub const PROTOCOL_VERSION: &str = "2025-06-18";

/// The six tool names, which are the contract with the brain. A name that is not here is never
/// offered to the model, so inventing a seventh name would make a tool invisible rather than new.
pub const TOOLS: [&str; 6] = [
    "desktop_observe",
    "desktop_act",
    "overlay_annotate",
    "session_status",
    "session_resume",
    "session_stop",
];

/// One line in, at most one line out. A line that is not JSON, or a notification with no id, gets
/// no answer at all: a client that answers everything is a client that confuses the caller.
pub fn handle_line(line: &str) -> Option<String> {
    let mut sessions = Sessions::new();
    handle_line_with(&mut sessions, line)
}

/// One line in, one reply out, against the session manager the process owns.
///
/// The manager is not thread-safe and must be held by one owner. Today that owner is the
/// single-threaded stdin loop in `main.rs`; the first change that wants to touch it from a second
/// thread adds the lock there rather than here.
pub fn handle_line_with(sessions: &mut Sessions, line: &str) -> Option<String> {
    let request: Value = serde_json::from_str(line).ok()?;
    handle_with(sessions, &request).map(|reply| reply.to_string())
}

/// One request in, at most one reply out.
pub fn handle(request: &Value) -> Option<Value> {
    let mut sessions = Sessions::new();
    handle_with(&mut sessions, request)
}

/// One request in, one reply out, answered from the session manager the process owns.
pub fn handle_with(sessions: &mut Sessions, request: &Value) -> Option<Value> {
    let id = request.get("id").cloned();
    // A notification (no id) is never executed: it must not stop, resume or
    // otherwise change a session silently, with no reply to show for it.
    let Some(id) = id else {
        return None;
    };
    let method = request.get("method").and_then(Value::as_str).unwrap_or("");
    let outcome = match method {
        "initialize" => Ok(json!({
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "mute-windows-hand", "version": env!("CARGO_PKG_VERSION") },
        })),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => Ok(tool_call_with(sessions, request)),
        other => Err(json!({
            "code": -32601,
            "message": format!("Method not found: {other}"),
        })),
    };
    Some(match outcome {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err(error) => json!({ "jsonrpc": "2.0", "id": id, "error": error }),
    })
}

/// The tool list, in the order the brain reads it.
pub fn tools() -> Vec<Value> {
    TOOLS
        .iter()
        .map(|name| {
            json!({
                "name": name,
                "description": describe(name),
                "inputSchema": schema(name),
            })
        })
        .collect()
}

fn describe(name: &str) -> &'static str {
    match name {
        "desktop_observe" => "Take one screenshot of the screen and return it with the window title and rectangle.",
        "desktop_act" => "Click a point or a numbered box, type text, press a key combination, or scroll.",
        "overlay_annotate" => "Draw numbered boxes on the last observation so an action can name a box instead of a point.",
        "session_status" => "Say whether a session is live and what it holds.",
        "session_resume" => "Re-attach to a session after a pause.",
        "session_stop" => "Stop the session. Idempotent: stopping a stopped session is not an error.",
        _ => "",
    }
}

fn schema(name: &str) -> Value {
    match name {
        "desktop_act" => json!({
            "type": "object",
            "properties": {
                "action": { "type": "string", "enum": ["click", "type", "press", "scroll"] },
                "point": {
                    "type": "object",
                    "properties": { "x": { "type": "integer" }, "y": { "type": "integer" } },
                    "required": ["x", "y"],
                },
                "box": { "type": "integer" },
                "text": { "type": "string" },
                "key": { "type": "string" },
                "direction": { "type": "string", "enum": ["up", "down"] },
                "amount": { "type": "integer" },
            },
            "required": ["action"],
        }),
        "overlay_annotate" => json!({
            "type": "object",
            "properties": { "observation": { "type": "string" } },
            "required": ["observation"],
        }),
        // The session tools read arguments.id, so the schema must say so:
        // without it the caller cannot know to pass an id, and resume/stop
        // could only ever answer that there is no such session.
        "session_status" => json!({
            "type": "object",
            "properties": { "id": { "type": "string" } },
        }),
        "session_resume" | "session_stop" => json!({
            "type": "object",
            "properties": { "id": { "type": "string" } },
            "required": ["id"],
        }),
        _ => json!({ "type": "object", "properties": {} }),
    }
}

/// The session tools, answered from the session manager rather than from a stub. The other three
/// Still answer "not implemented", because the screen work is a later change and a tool that claims
/// To have seen a screen it never saw is worse than one that says it cannot.
pub fn tool_call_with(sessions: &mut Sessions, request: &Value) -> Value {
    let name = request
        .pointer("/params/name")
        .and_then(Value::as_str)
        .unwrap_or("");
    let arguments = request
        .pointer("/params/arguments")
        .cloned()
        .unwrap_or_else(|| json!({}));
    let id = arguments.get("id").and_then(Value::as_str).unwrap_or("");
    match name {
        "session_status" => {
            if id.is_empty() {
                let live = sessions.agent_driven();
                return text(format!(
                    "{} session(s), {live} driven by the agent",
                    sessions.len()
                ));
            }
            match sessions.get(id) {
                Some(found) => text(session::status_json(found).to_string()),
                None => failure(format!("no session {id}")),
            }
        }
        "session_resume" => match sessions.resume(id) {
            Ok(found) => text(session::status_json(found).to_string()),
            Err(reason) => failure(reason),
        },
        "session_stop" => match sessions.stop(id) {
            Ok(found) => text(session::status_json(found).to_string()),
            Err(reason) => failure(reason),
        },
        _ => tool_call(request),
    }
}

fn text(body: String) -> Value {
    json!({ "content": [{ "type": "text", "text": body }] })
}

fn failure(reason: String) -> Value {
    json!({ "content": [{ "type": "text", "text": reason }], "isError": true })
}

fn tool_call(request: &Value) -> Value {
    let name = request
        .pointer("/params/name")
        .and_then(Value::as_str)
        .unwrap_or("");
    if !TOOLS.contains(&name) {
        return json!({
            "content": [{ "type": "text", "text": format!("Unknown tool: {name}") }],
            "isError": true,
        });
    }
    json!({
        "content": [{
            "type": "text",
            "text": format!("{name} is not implemented in this build"),
        }],
        "isError": true,
    })
}
