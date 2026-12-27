use mute_new::channel::{Engine, Incoming, Outcome};
use mute_new::index::{Doc, Index};

fn engine(path: &std::path::Path) -> Engine {
    Engine::new(Index::build(vec![Doc {
        source: "state.md".into(),
        lines: vec!["Mute engine state is ready.".into()],
    }]))
    .with_ledger(path)
    .unwrap()
}

#[test]
fn durable_dedupe_and_approval_survive_restart() {
    let p = std::env::temp_dir().join(format!("mute-wiring-{}.log", std::process::id()));
    let _ = std::fs::remove_file(&p);
    let msg = Incoming {
        channel: "whatsapp",
        sender: "user".into(),
        message_id: "42".into(),
        text: "ادفع الفاتورة".into(),
    };
    assert_eq!(engine(&p).submit(&msg, 1).outcome, Outcome::ApprovalHold);
    // New process/engine, same ledger: same message must not rerun.
    assert_eq!(engine(&p).submit(&msg, 2).outcome, Outcome::Duplicate);
    let raw = std::fs::read_to_string(&p).unwrap();
    assert!(raw.contains("approval.proposed"));
    assert!(raw.contains("message.outcome"));
}
