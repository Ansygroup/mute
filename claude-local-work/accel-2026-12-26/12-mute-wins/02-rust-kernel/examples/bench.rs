//! Synthetic load measurement for the Mute kernel. No real data.
//!
//! Workloads (all 50 slices unless noted):
//! A. cpu50   — 5 goals x 10 chained, CPU-bound work. Sequential baseline
//!              vs 1 worker vs N workers (= CPU cores). Time index + efficiency.
//! B. wait50  — 25 goals x 2 chained, wait-bound work (sleep, like waiting
//!              on a model/tool), 12 workers. Concurrency + speedup.
//! C. fair50  — 5 equal goals x 10 chained; per-goal makespan ratio.
//!              Plus skewed dispatch (goal A=20 ready, B=5, 1 worker).
//! D. context — 50 cards referencing shared evidence: card bytes vs the
//!              naive model that embeds evidence payloads in every card.
//! E. overhead— 50 empty slices: pure scheduler cost.
//!
//! Output is `key=value` lines so measure.py / REPORT.md can cite them.

use mute_kernel::*;
use std::collections::HashMap;
use std::hint::black_box;
use std::time::{Duration, Instant};

const CPU_ITERS: u64 = 1_500_000;

fn cpu_work(seed: u64) -> u64 {
    let mut x = seed ^ 0x9e37_79b9_7f4a_7c15;
    for i in 0..CPU_ITERS {
        x ^= x << 13;
        x = x.wrapping_mul(0xbf58_476d_1ce4_e5b9);
        x ^= x >> 7;
        x = x.wrapping_add(i);
    }
    black_box(x)
}

fn median(mut v: Vec<Duration>) -> Duration {
    v.sort();
    v[v.len() / 2]
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

/// 5 goals x 10 chained CPU slices.
fn cpu50_tasks() -> Vec<Task> {
    let mut tasks = Vec::new();
    for goal in 0..5u64 {
        for i in 0..10u64 {
            let slice = goal * 100 + i;
            let deps = if i == 0 { vec![] } else { vec![slice - 1] };
            tasks.push(Task::new(
                SliceCard::new(goal, slice, deps, vec![], format!("cpu-{slice}")),
                move |_| Ok(cpu_work(slice + 1)),
            ));
        }
    }
    tasks
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("kernel-only") {
        // RSS probe: one real 50-slice CPU run, nothing else.
        let cores = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(1);
        let r = Kernel::new(cores).run(cpu50_tasks()).unwrap();
        println!(
            "kernel_only_done={} elapsed_ms={:.3}",
            r.count_done(),
            ms(r.elapsed)
        );
        if std::env::args().nth(2).as_deref() == Some("hold") {
            std::thread::sleep(Duration::from_secs(3)); // RSS sampling window
        }
        return;
    }
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    println!("cores={cores}");

    // --- A. cpu50 -----------------------------------------------------------
    let seq_runs: Vec<Duration> = (0..3)
        .map(|_| {
            let t = Instant::now();
            let mut acc = 0u64;
            for goal in 0..5u64 {
                for i in 0..10u64 {
                    acc ^= cpu_work(goal * 100 + i + 1);
                }
            }
            black_box(acc);
            t.elapsed()
        })
        .collect();
    let seq = median(seq_runs);

    let one_runs: Vec<Duration> = (0..3)
        .map(|_| Kernel::new(1).run(cpu50_tasks()).unwrap().elapsed)
        .collect();
    let one = median(one_runs);

    let mut par_report = None;
    let par_runs: Vec<Duration> = (0..5)
        .map(|_| {
            let r = Kernel::new(cores).run(cpu50_tasks()).unwrap();
            let e = r.elapsed;
            par_report = Some(r);
            e
        })
        .collect();
    let par = median(par_runs);
    let par_report = par_report.unwrap();
    println!("cpu50_done={}", par_report.count_done());
    println!("cpu50_seq_ms={:.3}", ms(seq));
    println!("cpu50_1worker_ms={:.3}", ms(one));
    println!("cpu50_workers={cores}");
    println!("cpu50_parallel_ms={:.3}", ms(par));
    println!("cpu50_time_index_vs_seq={:.1}", ms(par) / ms(seq) * 100.0);
    println!("cpu50_speedup_vs_seq={:.2}", ms(seq) / ms(par));
    println!(
        "cpu50_efficiency_pct={:.1}",
        ms(seq) / ms(par) / cores as f64 * 100.0
    );
    println!("cpu50_max_concurrent={}", par_report.max_concurrent);
    println!(
        "cpu50_scheduler_overhead_pct_vs_1worker={:.2}",
        (ms(one) / ms(seq) - 1.0) * 100.0
    );

    // --- B. wait50: 25 goals x 2, sleep 4ms, 12 workers --------------------
    let wait_tasks = || -> Vec<Task> {
        let mut tasks = Vec::new();
        for goal in 0..25u64 {
            for i in 0..2u64 {
                let slice = goal * 10 + i;
                let deps = if i == 0 { vec![] } else { vec![slice - 1] };
                tasks.push(Task::new(
                    SliceCard::new(goal, slice, deps, vec![], format!("wait-{slice}")),
                    move |_| {
                        std::thread::sleep(Duration::from_millis(4));
                        Ok(slice)
                    },
                ));
            }
        }
        tasks
    };
    let t = Instant::now();
    for _ in 0..50 {
        std::thread::sleep(Duration::from_millis(4));
    }
    let wait_seq = t.elapsed();
    let mut wait_report = None;
    let wait_runs: Vec<Duration> = (0..5)
        .map(|_| {
            let r = Kernel::new(12).run(wait_tasks()).unwrap();
            let e = r.elapsed;
            wait_report = Some(r);
            e
        })
        .collect();
    let wait_par = median(wait_runs);
    let wait_report = wait_report.unwrap();
    println!("wait50_done={}", wait_report.count_done());
    println!("wait50_seq_ms={:.3}", ms(wait_seq));
    println!("wait50_12workers_ms={:.3}", ms(wait_par));
    println!(
        "wait50_time_index_vs_seq={:.1}",
        ms(wait_par) / ms(wait_seq) * 100.0
    );
    println!("wait50_speedup_vs_seq={:.2}", ms(wait_seq) / ms(wait_par));
    println!("wait50_max_concurrent={}", wait_report.max_concurrent);
    println!(
        "wait50_parallelism_efficiency_pct={:.1}",
        ms(wait_seq) / ms(wait_par) / 12.0 * 100.0
    );

    // wait120: same shape at larger scale; wave quantization amortizes.
    let wait120_tasks = || -> Vec<Task> {
        let mut tasks = Vec::new();
        for goal in 0..60u64 {
            for i in 0..2u64 {
                let slice = goal * 10 + i;
                let deps = if i == 0 { vec![] } else { vec![slice - 1] };
                tasks.push(Task::new(
                    SliceCard::new(goal, slice, deps, vec![], format!("wait-{slice}")),
                    move |_| {
                        std::thread::sleep(Duration::from_millis(4));
                        Ok(slice)
                    },
                ));
            }
        }
        tasks
    };
    let wait120_seq_ms = 120.0 * 4.0; // nominal; measured seq rate above is ~4.08ms/slice
    let mut w120 = None;
    let w120_runs: Vec<Duration> = (0..3)
        .map(|_| {
            let r = Kernel::new(12).run(wait120_tasks()).unwrap();
            let e = r.elapsed;
            w120 = Some(r);
            e
        })
        .collect();
    let w120_par = median(w120_runs);
    println!("wait120_done={}", w120.unwrap().count_done());
    println!("wait120_12workers_ms={:.3}", ms(w120_par));
    println!(
        "wait120_speedup_vs_nominal_seq={:.2}",
        wait120_seq_ms / ms(w120_par)
    );
    println!(
        "wait120_parallelism_efficiency_pct={:.1}",
        wait120_seq_ms / ms(w120_par) / 12.0 * 100.0
    );

    // --- C. fairness ---------------------------------------------------------
    // Equal goals: 5 x 10 chained, 2ms wait each, 5 workers.
    let mut goal_of = HashMap::new();
    let mut tasks = Vec::new();
    for goal in 0..5u64 {
        for i in 0..10u64 {
            let slice = goal * 100 + i;
            goal_of.insert(slice, goal);
            let deps = if i == 0 { vec![] } else { vec![slice - 1] };
            tasks.push(Task::new(
                SliceCard::new(goal, slice, deps, vec![], format!("fair-{slice}")),
                move |_| {
                    std::thread::sleep(Duration::from_millis(2));
                    Ok(slice)
                },
            ));
        }
    }
    let fair = Kernel::new(5).run(tasks).unwrap();
    let spans = fair.goal_makespans(&goal_of);
    let mut span_ms: Vec<f64> = spans.values().map(|d| ms(*d)).collect();
    span_ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!("fair50_done={}", fair.count_done());
    println!(
        "fair50_goal_makespan_min_ms={:.3}",
        span_ms.first().unwrap()
    );
    println!("fair50_goal_makespan_max_ms={:.3}", span_ms.last().unwrap());
    println!(
        "fair50_slowest_over_fastest={:.3}",
        span_ms.last().unwrap() / span_ms.first().unwrap()
    );

    // Skewed dispatch: A=20 ready, B=5 ready, 1 worker (order observable).
    let mut tasks = Vec::new();
    for i in 0..20u64 {
        tasks.push(Task::new(
            SliceCard::new(100, 1000 + i, vec![], vec![], "big"),
            move |_| Ok(i),
        ));
    }
    for i in 0..5u64 {
        tasks.push(Task::new(
            SliceCard::new(200, 2000 + i, vec![], vec![], "small"),
            move |_| Ok(i),
        ));
    }
    let skew = Kernel::new(1).run(tasks).unwrap();
    let b_last = skew.started.iter().rposition(|s| *s >= 2000).unwrap();
    println!(
        "skew_small_goal_last_dispatch_position={} (of 25; FIFO-by-goal would be 24)",
        b_last
    );

    // --- D. context bytes ----------------------------------------------------
    let mut store = EvidenceStore::new();
    let mut refs = Vec::new();
    for e in 0..8u8 {
        // 8 unique synthetic evidence payloads, 4096 bytes each.
        let payload: Vec<u8> = (0..4096).map(|i| (i as u8) ^ e.wrapping_mul(31)).collect();
        refs.push(store.insert(&payload));
    }
    let mut card_total = 0usize;
    let mut naive_total = 0usize;
    for slice in 0..50u64 {
        let card_refs = vec![
            refs[(slice % 8) as usize],
            refs[((slice + 3) % 8) as usize],
            refs[((slice + 5) % 8) as usize],
        ];
        let deps = if slice % 10 == 0 {
            vec![]
        } else {
            vec![slice - 1]
        };
        let card = SliceCard::new(slice / 10, slice, deps, card_refs, format!("slice-{slice}"));
        let encoded = card.encoded_len();
        card_total += encoded;
        // Naive model: same card but each ref replaced by its 4096-byte
        // payload embedded inline (ref encodes to ~9 bytes: varint id + hash).
        naive_total += encoded - 3 * 9 + 3 * 4096;
    }
    println!("context_cards=50 refs_per_card=3 evidence_payload_bytes=4096 unique_evidence=8");
    println!("context_card_total_bytes={card_total}");
    println!("context_card_avg_bytes={:.1}", card_total as f64 / 50.0);
    println!("context_naive_duplicated_total_bytes={naive_total}");
    println!(
        "context_index_vs_naive={:.2}",
        card_total as f64 / naive_total as f64 * 100.0
    );
    println!(
        "context_evidence_store_unique_bytes={}",
        store.stored_bytes()
    );
    println!(
        "context_cards_plus_store_bytes={}",
        card_total + store.stored_bytes()
    );
    println!(
        "context_index_cards_plus_store_vs_naive={:.2}",
        (card_total + store.stored_bytes()) as f64 / naive_total as f64 * 100.0
    );

    // Context sensitivity (computed from measured card bytes; naive model
    // embeds payload P per ref): index falls as evidence grows.
    for payload in [4096usize, 16384, 65536, 262144] {
        let naive = card_total - 50 * 3 * 9 + 50 * 3 * payload;
        println!(
            "context_index_payload_{payload}={:.3}",
            card_total as f64 / naive as f64 * 100.0
        );
    }

    // --- E. scheduler overhead: 50 empty slices, 12 workers ------------------
    let empty: Vec<Task> = (0..50u64)
        .map(|i| {
            Task::new(
                SliceCard::new(i % 5, i, vec![], vec![], "empty"),
                move |_| Ok(i),
            )
        })
        .collect();
    let r = Kernel::new(12).run(empty).unwrap();
    println!("overhead50_empty_ms={:.3}", ms(r.elapsed));
    println!(
        "overhead_per_slice_us={:.1}",
        r.elapsed.as_secs_f64() * 1e6 / 50.0
    );
}
