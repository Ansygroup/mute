use mute_new::ledger::{AppendOutcome, Ledger};
use std::io::Write;
use std::path::PathBuf;

fn tmp(name: &str) -> PathBuf {
    let p = std::env::temp_dir().join(format!("mute-ledger-{name}-{}.log", std::process::id()));
    let _ = std::fs::remove_file(&p);
    p
}

#[test]
fn append_replay_and_duplicate_idempotent() {
    let p = tmp("basic");
    {
        let mut l = Ledger::open(&p).unwrap();
        assert_eq!(
            l.append("t1", "turn.start", b"hello").unwrap(),
            AppendOutcome::Appended(1)
        );
        assert_eq!(
            l.append("t1", "turn.start", b"hello").unwrap(),
            AppendOutcome::Duplicate(1)
        );
        assert_eq!(
            l.append("t2", "turn.done", "تم".as_bytes()).unwrap(),
            AppendOutcome::Appended(2)
        );
    }
    let l = Ledger::open(&p).unwrap();
    assert_eq!(l.events().len(), 2);
    assert_eq!(l.events()[1].payload, "تم".as_bytes());
    assert_eq!(l.verify_on_disk().unwrap(), 2);
}

#[test]
fn torn_tail_recovers_but_corruption_fails_closed() {
    let p = tmp("torn");
    {
        let mut l = Ledger::open(&p).unwrap();
        l.append("a", "k", b"1").unwrap();
    }
    // Simulate crash mid-append: partial line, no newline.
    std::fs::OpenOptions::new()
        .append(true)
        .open(&p)
        .unwrap()
        .write_all(b"2|b|k|32|partial")
        .unwrap();
    let l = Ledger::open(&p).unwrap();
    assert_eq!(l.events().len(), 1);
    assert!(l.recovered_torn_bytes > 0);
    drop(l);
    // Corrupt a committed byte: must fail closed, never silently accept.
    let mut raw = std::fs::read(&p).unwrap();
    raw[4] ^= 1;
    std::fs::write(&p, raw).unwrap();
    assert!(Ledger::open(&p).is_err());
}

#[test]
fn approval_single_use_hash_bound_and_evidence_required() {
    let p = tmp("approval");
    let mut l = Ledger::open(&p).unwrap();
    l.propose_approval("pay1", "hash-A").unwrap();
    assert!(!l.consume_approval("pay1", "hash-B").unwrap()); // wrong hash
    assert!(l.consume_approval("pay1", "hash-A").unwrap());
    assert!(!l.consume_approval("pay1", "hash-A").unwrap()); // replay
    drop(l);
    // State survives restart.
    let mut l = Ledger::open(&p).unwrap();
    assert!(!l.consume_approval("pay1", "hash-A").unwrap());
    assert!(!l.complete_with_evidence("job", "  ").unwrap());
    assert!(l.complete_with_evidence("job", "report.md:12").unwrap());
}

#[test]
fn ten_thousand_events_replay_exact() {
    let p = tmp("10k");
    let t = std::time::Instant::now();
    {
        let mut l = Ledger::open(&p).unwrap();
        for i in 0..10_000 {
            l.append(
                &format!("e{i}"),
                "task.step",
                format!("payload-{i}").as_bytes(),
            )
            .unwrap();
        }
        // Retries of 1,000 of them add nothing.
        for i in 0..1_000 {
            assert!(matches!(
                l.append(&format!("e{i}"), "task.step", b"x").unwrap(),
                AppendOutcome::Duplicate(_)
            ));
        }
        println!(
            "append10k_ms={} file_bytes={}",
            t.elapsed().as_millis(),
            l.file_len()
        );
    }
    let t = std::time::Instant::now();
    let l = Ledger::open(&p).unwrap();
    println!("replay10k_ms={}", t.elapsed().as_millis());
    assert_eq!(l.events().len(), 10_000);
    assert_eq!(l.events()[9_999].payload, b"payload-9999");
}
