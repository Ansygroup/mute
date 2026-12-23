//! The rules the session manager exists for: one input owner per session, the owner's lease refusing
//! The agent's input, and a stop that is safe to retry. No screen is touched here.

use mute_windows_hand::session::{status_json, Input, Sessions, State};
use serde_json::json;

#[test]
fn a_session_starts_and_is_not_drivable_until_the_machine_is_up() {
    let mut sessions = Sessions::new();
    let started = sessions.start("s1", "book the clinic").expect("start");
    assert_eq!(started.state, State::Starting);
    assert_eq!(started.input, Input::Agent);
    assert_eq!(sessions.agent_may_act("s1"), Ok(false));
    assert!(sessions
        .refusal("s1")
        .expect("a reason")
        .contains("still starting"));
    sessions.mark_live("s1").expect("live");
    assert_eq!(sessions.agent_may_act("s1"), Ok(true));
    assert_eq!(sessions.refusal("s1"), None);
}

#[test]
fn an_id_is_never_reused_and_an_empty_one_is_refused() {
    let mut sessions = Sessions::new();
    assert!(sessions.start("", "anything").is_err());
    sessions.start("s1", "one").expect("start");
    let second = sessions.start("s1", "two");
    assert!(second.is_err(), "a reused id would let tomorrow's card act on today's task");
    assert_eq!(sessions.len(), 1);
}

#[test]
fn the_owner_lease_refuses_the_agents_input_and_gives_it_back() {
    let mut sessions = Sessions::new();
    sessions.start("s1", "one").expect("start");
    sessions.mark_live("s1").expect("live");
    sessions.lease_to_owner("s1").expect("lease");
    assert_eq!(sessions.agent_may_act("s1"), Ok(false));
    let reason = sessions.refusal("s1").expect("a reason");
    assert!(reason.contains("the owner holds the input"), "{reason}");
    sessions.release_lease("s1").expect("release");
    assert_eq!(sessions.agent_may_act("s1"), Ok(true));
}

#[test]
fn each_session_has_its_own_input_so_one_lease_does_not_stop_the_others() {
    let mut sessions = Sessions::new();
    for id in ["s1", "s2", "s3"] {
        sessions.start(id, "task").expect("start");
        sessions.mark_live(id).expect("live");
    }
    assert_eq!(sessions.agent_driven(), 3);
    sessions.lease_to_owner("s2").expect("lease");
    assert_eq!(sessions.agent_driven(), 2);
    assert_eq!(sessions.agent_may_act("s1"), Ok(true));
    assert_eq!(sessions.agent_may_act("s3"), Ok(true));
    assert_eq!(sessions.agent_may_act("s2"), Ok(false));
}

#[test]
fn a_paused_session_resumes_and_a_stopped_one_does_not() {
    let mut sessions = Sessions::new();
    sessions.start("s1", "one").expect("start");
    sessions.mark_live("s1").expect("live");
    sessions.pause("s1").expect("pause");
    assert_eq!(sessions.agent_may_act("s1"), Ok(false));
    assert!(sessions.refusal("s1").expect("a reason").contains("paused"));
    let resumed = sessions.resume("s1").expect("resume");
    assert_eq!(resumed.state, State::Live);
    sessions.stop("s1").expect("stop");
    assert!(sessions.resume("s1").is_err(), "a stopped session is started again, not resumed");
}

#[test]
fn stop_is_idempotent_because_a_retry_after_a_timeout_is_not_a_failure() {
    let mut sessions = Sessions::new();
    sessions.start("s1", "one").expect("start");
    sessions.mark_live("s1").expect("live");
    let first = sessions.stop("s1").expect("stop");
    assert_eq!(first.state, State::Stopped);
    let second = sessions.stop("s1").expect("stop again");
    assert_eq!(second.state, State::Stopped);
    assert_eq!(sessions.agent_may_act("s1"), Ok(false));
    assert!(sessions.stop("nope").is_err(), "an unknown id is still an error");
}

#[test]
fn the_status_carries_who_is_driving_and_what_the_session_is_doing() {
    let mut sessions = Sessions::new();
    sessions.start("s1", "book the clinic").expect("start");
    sessions.mark_live("s1").expect("live");
    let status = status_json(sessions.get("s1").expect("present"));
    assert_eq!(status["id"], json!("s1"));
    assert_eq!(status["task"], json!("book the clinic"));
    assert_eq!(status["state"], json!("live"));
    assert_eq!(status["input"], json!("agent"));
    assert!(status["startedAtMs"].as_u64().is_some());
}

#[test]
fn the_session_tools_answer_from_the_manager_and_the_rest_still_say_they_cannot() {
    let mut sessions = Sessions::new();
    sessions.start("s1", "one").expect("start");
    sessions.mark_live("s1").expect("live");
    let call = |name: &str, arguments: serde_json::Value| {
        json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": { "name": name, "arguments": arguments } })
    };
    let status = mute_windows_hand::tool_call_with(&mut sessions, &call("session_status", json!({ "id": "s1" })));
    assert!(status["content"][0]["text"].as_str().expect("text").contains("\"live\""));
    let stop = mute_windows_hand::tool_call_with(&mut sessions, &call("session_stop", json!({ "id": "s1" })));
    assert!(stop["content"][0]["text"].as_str().expect("text").contains("stopped"));
    let observe = mute_windows_hand::tool_call_with(&mut sessions, &call("desktop_observe", json!({})));
    assert_eq!(observe["isError"], json!(true));
    assert!(observe["content"][0]["text"]
        .as_str()
        .expect("text")
        .contains("not implemented"));
    let missing = mute_windows_hand::tool_call_with(&mut sessions, &call("session_status", json!({ "id": "nope" })));
    assert_eq!(missing["isError"], json!(true));
}
