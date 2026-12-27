//! Integration tests: contracts, deliberate failure cases, fairness,
//! cancellation. Synthetic data only.

use mute_kernel::*;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

fn card(goal: u64, slice: u64, deps: Vec<u64>) -> SliceCard {
    SliceCard::new(goal, slice, deps, vec![], format!("s{slice}"))
}

fn ok_task(goal: u64, slice: u64, deps: Vec<u64>) -> Task {
    Task::new(card(goal, slice, deps), move |_| Ok(slice))
}

// --- Context layer --------------------------------------------------------

#[test]
fn card_roundtrip_and_refs_not_payload() {
    let mut store = EvidenceStore::new();
    let big = vec![b'x'; 4096];
    let r1 = store.insert(&big);
    let r2 = store.insert(b"small evidence");
    let c = SliceCard::new(7, 42, vec![3, 1, 3], vec![r1, r2, r1], "build slice");
    assert_eq!(c.deps, vec![1, 3], "deps sorted+deduped");
    assert_eq!(c.refs.len(), 2, "refs deduped");
    let bytes = c.encode();
    assert!(
        bytes.len() < 64,
        "card with a 4096-byte evidence ref must stay tiny, got {} bytes",
        bytes.len()
    );
    assert_eq!(SliceCard::decode(&bytes).unwrap(), c);
}

#[test]
fn card_decode_rejects_corruption() {
    let c = card(1, 2, vec![]);
    let bytes = c.encode();
    assert_eq!(
        SliceCard::decode(&bytes[..bytes.len() - 1]),
        Err(CardError::Truncated)
    );
    let mut bad_version = bytes.clone();
    bad_version[0] = 99;
    assert_eq!(
        SliceCard::decode(&bad_version),
        Err(CardError::BadVersion(99))
    );
    let mut trailing = bytes.clone();
    trailing.push(0);
    assert_eq!(SliceCard::decode(&trailing), Err(CardError::TrailingBytes));
    assert_eq!(SliceCard::decode(&[]), Err(CardError::Truncated));
}

#[test]
fn evidence_store_dedups_and_verifies() {
    let mut store = EvidenceStore::new();
    let payload = vec![b'y'; 2048];
    let a = store.insert(&payload);
    let b = store.insert(&payload);
    let c = store.insert(b"other");
    assert_eq!(a, b, "same bytes -> same ref");
    assert_ne!(a.id, c.id);
    assert_eq!(store.entries(), 2);
    assert_eq!(store.stored_bytes(), 2048 + 5, "payload counted once");
    assert_eq!(store.get(&a), Some(payload.as_slice()));
    let forged = EvidenceRef {
        id: a.id,
        hash: a.hash ^ 1,
    };
    assert_eq!(store.get(&forged), None, "hash mismatch must not resolve");
}

// --- Scheduling layer -----------------------------------------------------

#[test]
fn dag_dependencies_run_in_order() {
    // Diamond: 1 -> {2,3} -> 4, plus chain 4 -> 5.
    let tasks = vec![
        ok_task(1, 1, vec![]),
        ok_task(1, 2, vec![1]),
        ok_task(1, 3, vec![1]),
        ok_task(1, 4, vec![2, 3]),
        ok_task(1, 5, vec![4]),
    ];
    let report = Kernel::new(4).run(tasks).unwrap();
    assert_eq!(report.count_done(), 5);
    let pos: HashMap<u64, usize> = report
        .started
        .iter()
        .enumerate()
        .map(|(i, s)| (*s, i))
        .collect();
    assert!(pos[&1] < pos[&2] && pos[&1] < pos[&3]);
    assert!(pos[&2] < pos[&4] && pos[&3] < pos[&4]);
    assert!(pos[&4] < pos[&5]);
}

#[test]
fn workers_are_real_parallel_threads() {
    let tasks: Vec<Task> = (0..8)
        .map(|i| {
            Task::new(card(1, i, vec![]), move |_| {
                std::thread::sleep(Duration::from_millis(60));
                Ok(i)
            })
        })
        .collect();
    let report = Kernel::new(4).run(tasks).unwrap();
    assert_eq!(report.count_done(), 8);
    assert!(
        report.max_concurrent >= 3,
        "expected real concurrency, max_concurrent={}",
        report.max_concurrent
    );
    assert!(
        report.elapsed < Duration::from_millis(8 * 60),
        "parallel run must beat sequential 480ms, took {:?}",
        report.elapsed
    );
}

#[test]
fn fairness_small_goal_not_starved_by_big_goal() {
    // 1 worker on purpose: dispatch order is fully observable.
    // Goal A has 20 ready slices, goal B only 5. Without fairness B would
    // start after all 20 of A; round-robin interleaves them.
    let mut tasks = Vec::new();
    for i in 0..20 {
        tasks.push(ok_task(100, 1000 + i, vec![]));
    }
    for i in 0..5 {
        tasks.push(ok_task(200, 2000 + i, vec![]));
    }
    let report = Kernel::new(1).run(tasks).unwrap();
    assert_eq!(report.count_done(), 25);
    let b_positions: Vec<usize> = report
        .started
        .iter()
        .enumerate()
        .filter(|(_, s)| **s >= 2000)
        .map(|(i, _)| i)
        .collect();
    assert_eq!(
        b_positions.first(),
        Some(&1),
        "B dispatched second, order={:?}",
        report.started
    );
    assert!(
        *b_positions.last().unwrap() <= 10,
        "all of B dispatched within first 11 slots, positions={b_positions:?}"
    );
}

#[test]
fn fairness_equal_goals_similar_makespan() {
    // 5 goals x 6 chained slices of equal work, 5 workers.
    let mut tasks = Vec::new();
    let mut goal_of = HashMap::new();
    for goal in 0..5u64 {
        for i in 0..6u64 {
            let slice = goal * 100 + i;
            goal_of.insert(slice, goal);
            let deps = if i == 0 { vec![] } else { vec![slice - 1] };
            tasks.push(Task::new(card(goal, slice, deps), move |_| {
                std::thread::sleep(Duration::from_millis(4));
                Ok(slice)
            }));
        }
    }
    let report = Kernel::new(5).run(tasks).unwrap();
    assert_eq!(report.count_done(), 30);
    let spans = report.goal_makespans(&goal_of);
    let max = spans.values().max().unwrap();
    let min = spans.values().min().unwrap();
    let ratio = max.as_secs_f64() / min.as_secs_f64();
    assert!(
        ratio <= 2.0,
        "equal goals makespan ratio {ratio:.2} (bench measures the 1.5 bar)"
    );
}

// --- Deliberate failure cases ---------------------------------------------

#[test]
fn failure_skips_dependents_without_invoking_them() {
    let invoked = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&invoked);
    let tasks = vec![
        Task::new(card(1, 1, vec![]), |_| {
            Err(TaskError::Failed("boom".into()))
        }),
        Task::new(card(1, 2, vec![1]), move |_| {
            flag.store(true, Ordering::SeqCst);
            Ok(2)
        }),
        ok_task(1, 3, vec![2]), // transitive dependent
        ok_task(2, 4, vec![]),  // independent goal unaffected
    ];
    let report = Kernel::new(2).run(tasks).unwrap();
    assert_eq!(report.outcomes[&1], Outcome::Failed("boom".into()));
    assert_eq!(report.outcomes[&2], Outcome::Skipped);
    assert_eq!(report.outcomes[&3], Outcome::Skipped);
    assert_eq!(report.outcomes[&4], Outcome::Done(4));
    assert!(
        !invoked.load(Ordering::SeqCst),
        "skipped work must never run"
    );
}

#[test]
fn panic_is_contained_and_pool_survives() {
    let tasks = vec![
        Task::new(card(1, 1, vec![]), |_| panic!("synthetic panic")),
        ok_task(1, 2, vec![1]),
        ok_task(1, 3, vec![]),
        ok_task(1, 4, vec![]),
    ];
    let report = Kernel::new(2).run(tasks).unwrap();
    assert!(matches!(report.outcomes[&1], Outcome::Failed(_)));
    assert_eq!(report.outcomes[&2], Outcome::Skipped);
    assert_eq!(report.count_done(), 2);
}

#[test]
fn invalid_dags_run_nothing() {
    let ran = Arc::new(AtomicUsize::new(0));
    let mk = |goal: u64, slice: u64, deps: Vec<u64>, ran: &Arc<AtomicUsize>| {
        let ran = Arc::clone(ran);
        Task::new(card(goal, slice, deps), move |_| {
            ran.fetch_add(1, Ordering::SeqCst);
            Ok(slice)
        })
    };
    // Cycle 1 -> 2 -> 1
    let err = Kernel::new(2)
        .run(vec![mk(1, 1, vec![2], &ran), mk(1, 2, vec![1], &ran)])
        .unwrap_err();
    assert_eq!(err, DagError::Cycle);
    // Missing dep
    let err = Kernel::new(2)
        .run(vec![mk(1, 1, vec![99], &ran)])
        .unwrap_err();
    assert_eq!(err, DagError::MissingDep { slice: 1, dep: 99 });
    // Duplicate id
    let err = Kernel::new(2)
        .run(vec![mk(1, 1, vec![], &ran), mk(1, 1, vec![], &ran)])
        .unwrap_err();
    assert_eq!(err, DagError::DuplicateSlice(1));
    // Self dep
    let err = Kernel::new(2)
        .run(vec![mk(1, 1, vec![1], &ran)])
        .unwrap_err();
    assert_eq!(err, DagError::SelfDep(1));
    assert_eq!(
        ran.load(Ordering::SeqCst),
        0,
        "invalid DAG must run nothing"
    );
}

#[test]
fn empty_dag_is_ok() {
    let report = Kernel::new(4).run(vec![]).unwrap();
    assert_eq!(report.outcomes.len(), 0);
    assert_eq!(report.max_concurrent, 0);
}

// --- Control layer: cancellation ------------------------------------------

#[test]
fn cancel_goal_before_run() {
    let kernel = Kernel::new(2);
    kernel.cancel_goal(9);
    let invoked = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&invoked);
    let tasks = vec![
        Task::new(card(9, 1, vec![]), move |_| {
            flag.store(true, Ordering::SeqCst);
            Ok(1)
        }),
        ok_task(9, 2, vec![1]),
        ok_task(10, 3, vec![]),
    ];
    let report = kernel.run(tasks).unwrap();
    assert_eq!(report.outcomes[&1], Outcome::Cancelled);
    assert_eq!(report.outcomes[&2], Outcome::Skipped);
    assert_eq!(report.outcomes[&3], Outcome::Done(3));
    assert!(!invoked.load(Ordering::SeqCst));

    // Kernel is reusable after reset.
    kernel.reset_cancels();
    let report = kernel.run(vec![ok_task(9, 1, vec![])]).unwrap();
    assert_eq!(report.count_done(), 1);
}

#[test]
fn cancel_during_run_is_cooperative() {
    let kernel = Kernel::new(2);
    let started = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&started);
    let tasks = vec![
        Task::new(card(5, 1, vec![]), move |token| {
            flag.store(true, Ordering::SeqCst);
            for _ in 0..10_000 {
                token.checkpoint()?;
                std::thread::sleep(Duration::from_millis(1));
            }
            Ok(1)
        }),
        ok_task(5, 2, vec![1]),
        ok_task(6, 3, vec![]),
    ];
    let canceller = kernel.clone();
    let handle = std::thread::spawn(move || {
        while !started.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(1));
        }
        canceller.cancel_goal(5);
    });
    let report = kernel.run(tasks).unwrap();
    handle.join().unwrap();
    assert_eq!(report.outcomes[&1], Outcome::Cancelled);
    assert_eq!(report.outcomes[&2], Outcome::Skipped);
    assert_eq!(report.outcomes[&3], Outcome::Done(3));
    assert!(
        report.elapsed < Duration::from_secs(5),
        "cancellation must stop work promptly"
    );
}

#[test]
fn cancel_all_stops_everything_pending() {
    let kernel = Kernel::new(1);
    kernel.cancel_all();
    let tasks: Vec<Task> = (0..10).map(|i| ok_task(i % 3, i, vec![])).collect();
    let report = kernel.run(tasks).unwrap();
    assert_eq!(report.count_done(), 0);
    assert_eq!(report.count(|o| *o == Outcome::Cancelled), 10);
}

// --- Scale sanity ----------------------------------------------------------

#[test]
fn fifty_slice_dag_all_done_deterministic() {
    // 5 goals x 10 chained slices, each returns its id; sum is fixed.
    let mut tasks = Vec::new();
    for goal in 0..5u64 {
        for i in 0..10u64 {
            let slice = goal * 100 + i;
            let deps = if i == 0 { vec![] } else { vec![slice - 1] };
            tasks.push(ok_task(goal, slice, deps));
        }
    }
    let report = Kernel::new(12).run(tasks).unwrap();
    assert_eq!(report.count_done(), 50);
    let sum: u64 = report
        .outcomes
        .values()
        .map(|o| match o {
            Outcome::Done(v) => *v,
            _ => 0,
        })
        .sum();
    let expected: u64 = (0..5u64)
        .flat_map(|g| (0..10u64).map(move |i| g * 100 + i))
        .sum();
    assert_eq!(sum, expected);
}
