//! The binary's own path, not the module's.
//!
//! `main.rs` reads one line at a time and answers it through `handle_line_with` with the session
//! manager it owns. These tests go through that same entry point, so a change that disconnects the
//! binary from the manager again cannot stay green.

use serde_json::{json, Value};

use mute_windows_hand::handle_line_with;
use mute_windows_hand::session::Sessions;

fn call(sessions: &mut Sessions, name: &str, arguments: Value) -> String {
    let request = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": { "name": name, "arguments": arguments },
    });
    handle_line_with(sessions, &request.to_string()).expect("a reply")
}

fn text(reply: &str) -> String {
    let value: Value = serde_json::from_str(reply).expect("a JSON-RPC reply");
    value
        .pointer("/result/content/0/text")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

#[test]
fn the_binary_answers_the_session_tools_from_its_own_manager() {
    let mut sessions = Sessions::new();
    sessions.start("s1", "the first task").expect("a session");
    sessions.mark_live("s1").expect("a live session");

    let status = text(&call(&mut sessions, "session_status", json!({ "id": "s1" })));
    assert!(status.contains("\"s1\""), "status was {status}");
    assert!(status.contains("live"), "status was {status}");

    let stopped = text(&call(&mut sessions, "session_stop", json!({ "id": "s1" })));
    assert!(stopped.contains("stopped"), "stop was {stopped}");
}

#[test]
fn the_session_tools_are_no_longer_stubs_on_the_binary_path() {
    let mut sessions = Sessions::new();
    let listed = text(&call(&mut sessions, "session_status", json!({})));
    assert!(!listed.contains("not implemented"), "status was {listed}");
    assert!(listed.contains("0 session(s)"), "status was {listed}");
}

#[test]
fn a_tool_the_hand_does_not_have_is_still_refused() {
    let mut sessions = Sessions::new();
    let reply = text(&call(&mut sessions, "desktop_observe", json!({})));
    assert!(reply.contains("not implemented"), "reply was {reply}");
}
