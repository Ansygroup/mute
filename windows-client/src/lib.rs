//! The Windows hand's protocol: MCP over stdio, one JSON-RPC object per line.
//!
//! This module is the transport and nothing else. It answers `initialize`, `tools/list` and
//! `tools/call`, refuses every other method by name, and never touches a screen. The screen work
//! arrives in later changes behind the same six tool names, so the brain above it does not change
//! when the hand learns to see.

use serde_json::{json, Value};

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
    let request: Value = serde_json::from_str(line).ok()?;
    handle(&request).map(|reply| reply.to_string())
}

/// One request in, at most one reply out.
pub fn handle(request: &Value) -> Option<Value> {
    let id = request.get("id").cloned();
    let method = request.get("method").and_then(Value::as_str).unwrap_or("");
    let outcome = match method {
        "initialize" => Ok(json!({
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "mute-windows-hand", "version": env!("CARGO_PKG_VERSION") },
        })),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => Ok(tool_call(request)),
        other => Err(json!({
            "code": -32601,
            "message": format!("Method not found: {other}"),
        })),
    };
    let id = id?;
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
        "session_stop" => "Stop the session. Idempotent, and escalates to a kill after two seconds.",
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
        _ => json!({ "type": "object", "properties": {} }),
    }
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
