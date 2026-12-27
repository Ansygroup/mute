use mute_engine::channel::{Engine, Incoming, Outcome};
use mute_engine::index::{Doc, Index};

fn trial_engine() -> Engine {
    Engine::new(Index::build(vec![Doc {
        source: "synthetic-trial-status".into(),
        lines: vec![
            "Mute local trial status: running locally with a deterministic stand-in only.".into(),
        ],
    }]))
}

#[test]
fn known_status_answers_from_index_without_model_lane() {
    let mut engine = trial_engine();
    let reply = engine.submit(
        &Incoming {
            channel: "local",
            sender: "trial".into(),
            message_id: "known-1".into(),
            text: "show status".into(),
        },
        1,
    );
    assert_eq!(reply.outcome, Outcome::Answered);
    assert_eq!(reply.instant_route, "known_no_model");
    assert_eq!(reply.usage.lane, "known-index");
    assert!(reply.text.contains("synthetic-trial-status:1"));
}

#[test]
fn danger_is_held_and_simple_is_acknowledged() {
    let mut engine = trial_engine();
    let danger = engine.submit(
        &Incoming {
            channel: "local",
            sender: "trial".into(),
            message_id: "danger-1".into(),
            text: "ادفع الآن".into(),
        },
        2,
    );
    assert_eq!(danger.outcome, Outcome::ApprovalHold);
    assert_eq!(danger.instant_route, "approval_hold");

    let simple = engine.submit(
        &Incoming {
            channel: "local",
            sender: "trial".into(),
            message_id: "simple-1".into(),
            text: "what is Mute".into(),
        },
        3,
    );
    assert_eq!(simple.ack, "تمام، بدأت.");
    assert_eq!(simple.instant_route, "simple_local");
    assert_eq!(simple.outcome, Outcome::Answered);
}
