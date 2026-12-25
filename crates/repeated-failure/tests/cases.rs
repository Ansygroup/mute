//! The shared cases, run against the Rust table.
//!
//! The same file is read by `tests/repeated-failure-cases.test.ts` for the TypeScript table, so the
//! two cannot answer differently without one of these failing. This side reads `key` and never
//! builds one: the key is the caller's rule, and the case file records what it produced.

use std::path::PathBuf;

use mute_repeated_failure::{Guard, STOP_AFTER};
use serde_json::Value;

fn case_file() -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/repeated-failure-cases.json");
    let text = std::fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("the case file is not readable at {path:?}: {error}"));
    serde_json::from_str(&text).expect("the case file is JSON")
}

#[test]
fn the_table_answers_every_case() {
    let file = case_file();
    assert_eq!(
        file["limit"].as_u64().expect("the case file states the threshold"),
        u64::from(STOP_AFTER),
        "the shared cases and the Rust table disagree about how many repeats stop a turn",
    );
    let cases = file["cases"].as_array().expect("cases");
    assert!(!cases.is_empty(), "a case file with no cases proves nothing");

    for case in cases {
        let name = case["name"].as_str().expect("a case needs a name");
        let mut guard = Guard::new();
        let events = case["events"].as_array().expect("events");
        for (at, event) in events.iter().enumerate() {
            let tool = event["tool"].as_str().expect("every event names its tool");
            match event["kind"].as_str().expect("every event has a kind") {
                "ok" => guard.succeeded(tool),
                "fail" => {
                    let key = event["key"].as_str().expect("a failure names its key");
                    let expected = event["verdict"].as_str().expect("a failure names its verdict");
                    let count = guard.failed(key, tool);
                    let verdict = if count >= STOP_AFTER { "stop" } else { "continue" };
                    assert_eq!(verdict, expected, "{name}, event {at}");
                }
                other => panic!("{name}, event {at}: unknown kind {other}"),
            }
        }
        let stops = events.iter().any(|event| event["verdict"] == "stop");
        assert_eq!(guard.stopped(), stops, "{name}: whether the turn stopped");
    }
}

#[test]
fn the_third_identical_failure_stops() {
    let mut guard = Guard::new();
    let counts: Vec<u32> = (0..STOP_AFTER)
        .map(|_| guard.failed("browser:browser_target_changed", "browser"))
        .collect();
    assert_eq!(counts, [1, 2, 3]);
    assert!(guard.stopped());
}

#[test]
fn a_success_forgets_only_that_tool() {
    let mut guard = Guard::new();
    guard.failed("browser:browser_not_open", "browser");
    guard.failed("browser:browser_not_open", "browser");
    guard.succeeded("workspace_read");
    assert_eq!(guard.failed("browser:browser_not_open", "browser"), 3);
    assert!(guard.stopped());
    guard.reset();
    assert!(!guard.stopped());
    assert_eq!(guard.count_for("browser:browser_not_open"), 0);
}
