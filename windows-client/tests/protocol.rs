//! The transport, proved without a screen and without a Windows machine.

use mute_windows_hand::{handle, handle_line, PROTOCOL_VERSION, TOOLS};
use serde_json::json;

fn reply(request: serde_json::Value) -> serde_json::Value {
    handle(&request).expect("a request with an id gets a reply")
}

#[test]
fn initialize_answers_with_the_protocol_version_and_its_own_name() {
    let answer = reply(json!({"jsonrpc": "2.0", "id": 1, "method": "initialize"}));
    assert_eq!(answer["jsonrpc"], "2.0");
    assert_eq!(answer["id"], 1);
    assert_eq!(answer["result"]["protocolVersion"], PROTOCOL_VERSION);
    assert_eq!(answer["result"]["serverInfo"]["name"], "mute-windows-hand");
}

#[test]
fn tools_list_returns_exactly_the_six_names_the_brain_knows() {
    let answer = reply(json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}));
    let names: Vec<String> = answer["result"]["tools"]
        .as_array()
        .expect("tools is an array")
        .iter()
        .map(|tool| tool["name"].as_str().expect("a name").to_string())
        .collect();
    assert_eq!(names, TOOLS.to_vec());
    assert_eq!(names.len(), 6);
}

#[test]
fn every_tool_carries_a_description_and_an_input_schema() {
    let answer = reply(json!({"jsonrpc": "2.0", "id": 3, "method": "tools/list"}));
    for tool in answer["result"]["tools"].as_array().expect("tools") {
        assert!(
            tool["description"].as_str().is_some_and(|text| !text.is_empty()),
            "{} has no description",
            tool["name"]
        );
        assert_eq!(tool["inputSchema"]["type"], "object");
    }
}

#[test]
fn an_unknown_method_is_refused_by_name() {
    let answer = reply(json!({"jsonrpc": "2.0", "id": 4, "method": "screen/read"}));
    assert_eq!(answer["error"]["code"], -32601);
    assert_eq!(answer["error"]["message"], "Method not found: screen/read");
}

#[test]
fn a_notification_gets_no_reply() {
    assert!(handle(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).is_none());
}

#[test]
fn a_line_that_is_not_json_gets_no_reply() {
    assert!(handle_line("not json at all").is_none());
    assert!(handle_line("").is_none());
}

#[test]
fn a_line_that_is_json_gets_one_line_back() {
    let answer = handle_line(r#"{"jsonrpc":"2.0","id":7,"method":"tools/list"}"#).expect("a reply");
    assert!(!answer.contains('\n'), "a reply is one line");
    assert!(answer.contains("desktop_observe"));
}

#[test]
fn an_unknown_tool_is_an_error_result_rather_than_a_panic() {
    let answer = reply(json!({
        "jsonrpc": "2.0",
        "id": 8,
        "method": "tools/call",
        "params": {"name": "screen_click", "arguments": {}},
    }));
    assert_eq!(answer["result"]["isError"], true);
    assert!(answer["result"]["content"][0]["text"]
        .as_str()
        .expect("text")
        .contains("Unknown tool: screen_click"));
}

#[test]
fn a_known_tool_says_plainly_that_this_build_does_not_do_it_yet() {
    let answer = reply(json!({
        "jsonrpc": "2.0",
        "id": 9,
        "method": "tools/call",
        "params": {"name": "desktop_observe", "arguments": {}},
    }));
    assert_eq!(answer["result"]["isError"], true);
    assert!(answer["result"]["content"][0]["text"]
        .as_str()
        .expect("text")
        .contains("not implemented in this build"));
}

#[test]
fn session_tools_declare_the_id_they_read() {
    let answer = reply(json!({"jsonrpc": "2.0", "id": 10, "method": "tools/list"}));
    let tools = answer["result"]["tools"].as_array().expect("tools");
    let schema = |name: &str| {
        tools
            .iter()
            .find(|tool| tool["name"] == name)
            .unwrap_or_else(|| panic!("{name} is offered"))["inputSchema"]
            .clone()
    };
    for name in ["session_status", "session_resume", "session_stop"] {
        assert_eq!(
            schema(name)["properties"]["id"]["type"], "string",
            "{name} reads arguments.id, so its schema must declare it"
        );
    }
    for name in ["session_resume", "session_stop"] {
        assert_eq!(schema(name)["required"], json!(["id"]), "{name} cannot act without an id");
    }
}

#[test]
fn a_notification_tool_call_changes_nothing() {
    use mute_windows_hand::handle_with;
    use mute_windows_hand::session::{Sessions, State};

    let mut sessions = Sessions::new();
    sessions.start("task-1", "read the screen").expect("starts");
    let reply = handle_with(
        &mut sessions,
        &json!({
            "jsonrpc": "2.0",
            "method": "tools/call",
            "params": {"name": "session_stop", "arguments": {"id": "task-1"}},
        }),
    );
    assert!(reply.is_none(), "a notification gets no reply");
    assert_eq!(
        sessions.get("task-1").expect("still there").state,
        State::Starting,
        "a notification must not stop a session silently"
    );
}
